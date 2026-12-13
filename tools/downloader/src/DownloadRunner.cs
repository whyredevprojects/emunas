namespace Emunas.Downloader;

/// <summary>Progress of a whole run: one handle per file being worked on.</summary>
public interface IRunProgress
{
    IFileProgress Begin(PlannedFile file);
    /// <summary><paramref name="failure"/> is null when the file is complete.</summary>
    void Finish(PlannedFile file, IFileProgress handle, ErrorKind? failure);
}

public sealed record RunResult(int Downloaded, int AlreadyComplete, IReadOnlyList<(PlannedFile File, ErrorKind Kind)> Failed, DownloadException? Fatal, bool Cancelled)
{
    public bool AllDone => Failed.Count == 0 && Fatal is null && !Cancelled;
}

/// <summary>Runs <see cref="FileDownloader"/> over the selection, several files at a time.</summary>
public sealed class DownloadRunner(FileDownloader downloader, ILog log)
{
    public async Task<RunResult> RunAsync(IReadOnlyList<PlannedFile> plan, int parallel, IRunProgress progress, CancellationToken ct)
    {
        int downloaded = 0, complete = 0;
        var failed = new List<(PlannedFile, ErrorKind)>();
        DownloadException? fatal = null;
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(ct);

        try
        {
            await Parallel.ForEachAsync(
                plan,
                new ParallelOptions { MaxDegreeOfParallelism = Math.Max(1, parallel), CancellationToken = stop.Token },
                async (p, token) =>
                {
                    var handle = progress.Begin(p);
                    try
                    {
                        var outcome = await downloader.RunAsync(p, handle, token).ConfigureAwait(false);
                        if (outcome == FileOutcome.Downloaded)
                        {
                            Interlocked.Increment(ref downloaded);
                            log.Write($"done: {p.File.Path}");
                        }
                        else
                        {
                            Interlocked.Increment(ref complete);
                        }
                        progress.Finish(p, handle, null);
                    }
                    catch (DownloadException e) when (e.IsFatal)
                    {
                        log.Write($"STOP: {p.File.Path}: {e.Kind}: {e.Message}");
                        Interlocked.CompareExchange(ref fatal, e, null);
                        progress.Finish(p, handle, e.Kind);
                        await stop.CancelAsync().ConfigureAwait(false);
                    }
                    catch (DownloadException e)
                    {
                        log.Write($"FAILED: {p.File.Path} ({p.File.Url}): {e.Kind}: {e.Message}");
                        lock (failed) failed.Add((p, e.Kind));
                        progress.Finish(p, handle, e.Kind);
                    }
                    catch (OperationCanceledException)
                    {
                        progress.Finish(p, handle, ErrorKind.Stopped);
                        throw;
                    }
                }).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested)
        {
            // Stopped by the person (Ctrl+C) or by a fatal error; partial files stay as .part.
        }

        var cancelled = ct.IsCancellationRequested;
        log.Write($"run ended: {downloaded} downloaded, {complete} already complete, {failed.Count} failed{(fatal is null ? "" : $", stopped: {fatal.Kind}")}{(cancelled ? ", cancelled" : "")}");
        return new RunResult(downloaded, complete, failed, fatal, cancelled);
    }
}
