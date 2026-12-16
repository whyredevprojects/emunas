using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;

namespace Downloads.Engine;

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
    /// <summary>The file's full size, once known: at once when the catalog gives it, else from the server's reply.</summary>
    void Length(long totalBytes)
    {
    }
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
    /// <summary>
    /// At most this many files fetched from one host at the same time (null: no cap besides the run's
    /// parallelism). A file waiting for its host keeps its place in the run, so with a cap, mix hosts
    /// in the plan rather than grouping them.
    /// </summary>
    public int? MaxPerHost { get; init; }
}

/// <summary>
/// Fetches one file into <c>&lt;name&gt;.part</c>, resuming with an HTTP Range request, checks its size
/// and MD5, then renames it. A complete file is never touched; only <c>.part</c> files are ever partial.
/// </summary>
public sealed class FileDownloader(HttpClient http, VerifiedStore verified, ILog log, DownloadSettings? settings = null)
{
    private const int BufferSize = 1 << 16;
    private readonly DownloadSettings _s = settings ?? new DownloadSettings();
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, SemaphoreSlim> _hosts = new(StringComparer.OrdinalIgnoreCase);

    private SemaphoreSlim? HostGate(string url) =>
        _s.MaxPerHost is { } max && Uri.TryCreate(url, UriKind.Absolute, out var u)
            ? _hosts.GetOrAdd(u.Host, _ => new SemaphoreSlim(Math.Max(1, max)))
            : null;

    public async Task<FileOutcome> RunAsync(PlannedFile p, IFileProgress progress, CancellationToken ct)
    {
        if (await IsCompleteAsync(p, progress, ct).ConfigureAwait(false)) return FileOutcome.AlreadyComplete;
        var gate = HostGate(p.File.Url);
        if (gate is null) return await FetchWithRetriesAsync(p, progress, ct).ConfigureAwait(false);
        if (gate.CurrentCount == 0) progress.Status("waiting for the server");
        await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            return await FetchWithRetriesAsync(p, progress, ct).ConfigureAwait(false);
        }
        finally
        {
            gate.Release();
        }
    }

    private async Task<FileOutcome> FetchWithRetriesAsync(PlannedFile p, IFileProgress progress, CancellationToken ct)
    {
        var f = p.File;
        var failures = 0;
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            long before = PartLength(p);
            try
            {
                var lengthKnown = await FetchAsync(p, progress, ct).ConfigureAwait(false);
                await VerifyAndFinishAsync(p, lengthKnown, progress, ct).ConfigureAwait(false);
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
        var size = f.Size ?? verified.KnownSize(f.Path);
        if (!fi.Exists) return false;
        if (size is null ? f.Md5 is null : fi.Length != size) return false;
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

    /// <summary>Fetches into the .part file. Returns whether the file's length was known (catalog or server); false means only a normal end of the body vouches for it.</summary>
    private async Task<bool> FetchAsync(PlannedFile p, IFileProgress progress, CancellationToken ct)
    {
        var f = p.File;
        long have = PartLength(p);
        if (have > f.Size)
        {
            Local(() => File.Delete(p.PartPath));
            have = 0;
        }
        progress.Start(have);
        if (f.Size is { } known)
        {
            progress.Length(known);
            if (have == known) return true;
        }

        Local(() => Directory.CreateDirectory(Path.GetDirectoryName(p.FullPath)!));
        progress.Status(have > 0 ? "resuming" : "downloading");
        if (have > 0) log.Write($"{f.Path}: resuming at {have}{(f.Size is { } sz ? $" of {sz}" : "")} bytes");

        using var req = new HttpRequestMessage(HttpMethod.Get, f.Url);
        if (have > 0)
        {
            req.Headers.Range = new RangeHeaderValue(have, null);
            // If-Range: if the server's file changed since the .part was started, it answers 200 with the whole
            // new file instead of appending new bytes to the old start.
            if (ReadValidator(p) is { } validator) req.Headers.IfRange = validator;
        }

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

        // The size the finished file must have: the catalog's, else what the server says (null: until the body ends).
        long? expected = f.Size;
        using (res)
        {
            long start;
            if (res.StatusCode == HttpStatusCode.PartialContent && have > 0)
            {
                var range = res.Content.Headers.ContentRange;
                if (range?.From != have) throw new DownloadException(ErrorKind.Network, $"server resumed at {range?.From}, wanted {have}");
                if (range.Length is { } len)
                {
                    if (expected is not null && len != expected)
                        throw new DownloadException(ErrorKind.Changed, $"server has {len} bytes, the list says {expected}");
                    expected = len;
                }
                start = have;
            }
            else if (res.StatusCode == HttpStatusCode.OK)
            {
                if (res.Content.Headers.ContentLength is { } len)
                {
                    if (expected is not null && len != expected)
                        throw new DownloadException(ErrorKind.Changed, $"server has {len} bytes, the list says {expected}");
                    expected = len;
                }
                start = 0;
                WriteValidator(p, res);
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
            if (f.Size is null && expected is { } learnt) progress.Length(learnt);
            await CopyAsync(res, p, start, expected, progress, ct).ConfigureAwait(false);
        }

        var got = PartLength(p);
        if (expected is null) return false; // no length anywhere: the body ended normally, which is all we can go by
        if (got < expected) throw new DownloadException(ErrorKind.Network, $"connection ended at {got} of {expected} bytes");
        if (got > expected)
        {
            Local(() => File.Delete(p.PartPath));
            throw new DownloadException(ErrorKind.Changed, $"got {got} bytes, expected {expected}");
        }
        return true;
    }

    private async Task CopyAsync(HttpResponseMessage res, PlannedFile p, long start, long? expected, IFileProgress progress, CancellationToken ct)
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
                var remaining = expected - start ?? long.MaxValue;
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

    private async Task VerifyAndFinishAsync(PlannedFile p, bool lengthKnown, IFileProgress progress, CancellationToken ct)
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
        var length = PartLength(p);
        Local(() => File.Move(p.PartPath, p.FullPath, overwrite: true));
        DeleteValidator(p);
        if (f.Md5 is not null) verified.MarkVerified(f.Path, f.Md5);
        else if (f.Size is null && lengthKnown) verified.MarkComplete(f.Path, length);
        // With no length and no MD5, a connection closed early looks like a normal end: keep the file but don't
        // remember it as complete, so the next run fetches it again.
        else if (f.Size is null) log.Write($"{f.Path}: no length from the server and no MD5; kept, but it will be fetched again next time");
    }

    /// <summary>Next to <c>&lt;name&gt;.part</c>: the ETag (strong only) or Last-Modified of the response it came from.</summary>
    private static string ValidatorPath(PlannedFile p) => p.PartPath + ".validator";

    private void WriteValidator(PlannedFile p, HttpResponseMessage res)
    {
        string? value = res.Headers.ETag is { IsWeak: false } etag ? etag.Tag
            : res.Content.Headers.LastModified is { } lm ? lm.ToString("R", System.Globalization.CultureInfo.InvariantCulture)
            : null;
        try
        {
            if (value is null) File.Delete(ValidatorPath(p));
            else File.WriteAllText(ValidatorPath(p), value);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Without it a resume is unconditional, as before; the size and MD5 checks still apply.
            log.Write($"{p.File.Path}: could not save the resume validator: {e.Message}");
        }
    }

    private static RangeConditionHeaderValue? ReadValidator(PlannedFile p)
    {
        try
        {
            var path = ValidatorPath(p);
            if (!File.Exists(path)) return null;
            var v = File.ReadAllText(path).Trim();
            if (v.StartsWith('"') && EntityTagHeaderValue.TryParse(v, out var tag)) return new RangeConditionHeaderValue(tag);
            if (DateTimeOffset.TryParseExact(v, "R", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var date))
                return new RangeConditionHeaderValue(date);
            return null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private static void DeleteValidator(PlannedFile p)
    {
        try
        {
            File.Delete(ValidatorPath(p));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
        }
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
