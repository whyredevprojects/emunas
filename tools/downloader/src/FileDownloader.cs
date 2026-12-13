using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;

namespace Emunas.Downloader;

/// <summary>What happened to one file.</summary>
public enum FileOutcome
{
    /// <summary>Already complete on disk; nothing fetched.</summary>
    AlreadyComplete,
    Downloaded,
}

/// <summary>Progress of one file.</summary>
public interface IFileProgress
{
    /// <summary>The file has this many bytes on disk before fetching (a resumed .part, or 0).</summary>
    void Start(long bytesOnDisk);
    /// <summary>Bytes received from the network.</summary>
    void Advance(long bytes);
    void Status(string text);
}

public sealed class DownloadSettings
{
    /// <summary>Attempts per file without progress before giving up on it for this run.</summary>
    public int Attempts { get; init; } = 6;
    /// <summary>A read that brings nothing for this long counts as a timeout.</summary>
    public TimeSpan ReadTimeout { get; init; } = TimeSpan.FromSeconds(60);
    /// <summary>Waiting before attempt n+1 (1-based n).</summary>
    public Func<int, TimeSpan> Backoff { get; init; } = n => TimeSpan.FromSeconds(Math.Min(60, 2 * Math.Pow(2, n - 1)) + Random.Shared.NextDouble());
    public Func<TimeSpan, CancellationToken, Task> Delay { get; init; } = Task.Delay;
    /// <summary>An attempt that brought at least this much resets the attempt count (a flaky but working line).</summary>
    public long ProgressResetBytes { get; init; } = 1 << 20;
}

/// <summary>
/// Fetches one file into <c>&lt;name&gt;.part</c>, resuming with an HTTP Range request, checks its size
/// and MD5, then renames it. A complete file is never touched; only <c>.part</c> files are ever partial.
/// </summary>
public sealed class FileDownloader(HttpClient http, VerifiedStore verified, ILog log, DownloadSettings? settings = null)
{
    private const int BufferSize = 1 << 16;
    private readonly DownloadSettings _s = settings ?? new DownloadSettings();

    public async Task<FileOutcome> RunAsync(PlannedFile p, IFileProgress progress, CancellationToken ct)
    {
        var f = p.File;
        if (await IsCompleteAsync(p, progress, ct).ConfigureAwait(false)) return FileOutcome.AlreadyComplete;

        var failures = 0;
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            long before = PartLength(p);
            try
            {
                await FetchAsync(p, progress, ct).ConfigureAwait(false);
                await VerifyAndFinishAsync(p, progress, ct).ConfigureAwait(false);
                return FileOutcome.Downloaded;
            }
            catch (Exception e) when (!ct.IsCancellationRequested && e is not DownloadException { IsFatal: true })
            {
                var kind = Errors.Classify(e);
                log.Write($"{f.Path}: {kind}: {e.GetType().Name}: {e.Message}");
                if (!Errors.IsRetryable(kind)) throw e as DownloadException ?? new DownloadException(kind, e.Message, e);
                if (PartLength(p) - before >= _s.ProgressResetBytes) failures = 0;
                if (++failures >= _s.Attempts) throw new DownloadException(kind, $"gave up after {failures} attempts: {e.Message}", e);
                var wait = e is DownloadException { Kind: ErrorKind.ServerBusy } busy && busy.Data["RetryAfter"] is TimeSpan ra
                    ? TimeSpan.FromSeconds(Math.Min(120, ra.TotalSeconds))
                    : _s.Backoff(failures);
                progress.Status($"waiting to try again ({failures}/{_s.Attempts - 1})");
                await _s.Delay(wait, ct).ConfigureAwait(false);
            }
        }
    }

    private static long PartLength(PlannedFile p)
    {
        var fi = new FileInfo(p.PartPath);
        return fi.Exists ? fi.Length : 0;
    }

    /// <summary>The final file is there, of the right size, and its MD5 matches (checked now unless remembered).</summary>
    private async Task<bool> IsCompleteAsync(PlannedFile p, IFileProgress progress, CancellationToken ct)
    {
        var f = p.File;
        var fi = new FileInfo(p.FullPath);
        if (!fi.Exists || fi.Length != f.Size) return false;
        if (f.Md5 is null || verified.IsVerified(f.Path, f.Md5)) return true;
        progress.Status("checking");
        var md5 = await Md5Async(p.FullPath, ct).ConfigureAwait(false);
        if (md5 == f.Md5)
        {
            verified.MarkVerified(f.Path, f.Md5);
            return true;
        }
        log.Write($"{f.Path}: on disk with the right size but another MD5 ({md5}); fetching it again");
        return false;
    }

    private async Task FetchAsync(PlannedFile p, IFileProgress progress, CancellationToken ct)
    {
        var f = p.File;
        long have = PartLength(p);
        if (have > f.Size)
        {
            Local(() => File.Delete(p.PartPath));
            have = 0;
        }
        progress.Start(have);
        if (have == f.Size) return;

        Local(() => Directory.CreateDirectory(Path.GetDirectoryName(p.FullPath)!));
        progress.Status(have > 0 ? "resuming" : "downloading");
        if (have > 0) log.Write($"{f.Path}: resuming at {have} of {f.Size} bytes");

        using var req = new HttpRequestMessage(HttpMethod.Get, f.Url);
        if (have > 0) req.Headers.Range = new RangeHeaderValue(have, null);

        using var headersCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        headersCts.CancelAfter(_s.ReadTimeout);
        HttpResponseMessage res;
        try
        {
            res = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, headersCts.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new DownloadException(ErrorKind.Timeout, "no response");
        }

        using (res)
        {
            long start;
            if (res.StatusCode == HttpStatusCode.PartialContent && have > 0)
            {
                var range = res.Content.Headers.ContentRange;
                if (range?.From != have) throw new DownloadException(ErrorKind.Network, $"server resumed at {range?.From}, wanted {have}");
                if (range.Length is { } len && len != f.Size)
                    throw new DownloadException(ErrorKind.Changed, $"server has {len} bytes, the list says {f.Size}");
                start = have;
            }
            else if (res.StatusCode == HttpStatusCode.OK)
            {
                if (res.Content.Headers.ContentLength is { } len && len != f.Size)
                    throw new DownloadException(ErrorKind.Changed, $"server has {len} bytes, the list says {f.Size}");
                start = 0;
            }
            else if (res.StatusCode == HttpStatusCode.RequestedRangeNotSatisfiable)
            {
                Local(() => File.Delete(p.PartPath));
                throw new DownloadException(ErrorKind.Network, "range not satisfiable; starting over");
            }
            else
            {
                var kind = Errors.FromStatus(res.StatusCode);
                var ex = new DownloadException(kind, $"HTTP {(int)res.StatusCode}");
                if (res.Headers.RetryAfter?.Delta is { } delta) ex.Data["RetryAfter"] = delta;
                throw ex;
            }

            if (start == 0 && have > 0) progress.Start(0);
            await CopyAsync(res, p, start, progress, ct).ConfigureAwait(false);
        }

        var got = PartLength(p);
        if (got < f.Size) throw new DownloadException(ErrorKind.Network, $"connection ended at {got} of {f.Size} bytes");
        if (got > f.Size)
        {
            Local(() => File.Delete(p.PartPath));
            throw new DownloadException(ErrorKind.Changed, $"got {got} bytes, the list says {f.Size}");
        }
    }

    private async Task CopyAsync(HttpResponseMessage res, PlannedFile p, long start, IFileProgress progress, CancellationToken ct)
    {
        var file = Local(() =>
        {
            var fs = new FileStream(p.PartPath, FileMode.OpenOrCreate, FileAccess.Write, FileShare.Read, BufferSize, useAsync: true);
            fs.SetLength(start);
            fs.Position = start;
            return fs;
        });
        await using (file.ConfigureAwait(false))
        {
            var body = await res.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
            await using (body.ConfigureAwait(false))
            {
                var buffer = new byte[BufferSize];
                var remaining = p.File.Size - start;
                using var readCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                while (remaining > 0)
                {
                    readCts.CancelAfter(_s.ReadTimeout);
                    int n;
                    try
                    {
                        n = await body.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, remaining)), readCts.Token).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                    {
                        throw new DownloadException(ErrorKind.Timeout, "no data for a while");
                    }
                    if (n == 0) break;
                    try
                    {
                        await file.WriteAsync(buffer.AsMemory(0, n), ct).ConfigureAwait(false);
                    }
                    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
                    {
                        throw LocalError(e);
                    }
                    remaining -= n;
                    progress.Advance(n);
                }
                try
                {
                    await file.FlushAsync(ct).ConfigureAwait(false);
                }
                catch (IOException e)
                {
                    throw LocalError(e);
                }
            }
        }
    }

    private async Task VerifyAndFinishAsync(PlannedFile p, IFileProgress progress, CancellationToken ct)
    {
        var f = p.File;
        if (f.Md5 is not null)
        {
            progress.Status("checking");
            var md5 = await Md5Async(p.PartPath, ct).ConfigureAwait(false);
            if (md5 != f.Md5)
            {
                Local(() => File.Delete(p.PartPath));
                throw new DownloadException(ErrorKind.Corrupt, $"MD5 {md5}, the list says {f.Md5}");
            }
        }
        Local(() => File.Move(p.PartPath, p.FullPath, overwrite: true));
        if (f.Md5 is not null) verified.MarkVerified(f.Path, f.Md5);
    }

    public static async Task<string> Md5Async(string path, CancellationToken ct)
    {
        var fs = Local(() => new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, BufferSize, useAsync: true));
        await using (fs.ConfigureAwait(false))
        {
#pragma warning disable CA5351 // MD5 is what R2 reports as the ETag; it checks for damage, not tampering.
            var hash = await MD5.HashDataAsync(fs, ct).ConfigureAwait(false);
#pragma warning restore CA5351
            return Convert.ToHexString(hash).ToLowerInvariant();
        }
    }

    private static DownloadException LocalError(Exception e)
    {
        // Disk full and no permission stop the whole run; anything else (a file open in another program) fails this file only.
        return new DownloadException(Errors.ClassifyLocal(e), $"{e.GetType().Name}: {e.Message}", e);
    }

    private static void Local(Action a) => Local(() => { a(); return 0; });

    /// <summary>Runs a file operation; disk full or access errors become fatal download errors.</summary>
    private static T Local<T>(Func<T> f)
    {
        try
        {
            return f();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            throw LocalError(e);
        }
    }
}
