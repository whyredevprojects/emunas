using Xunit;

namespace Emunas.Downloader.Tests;

/// <summary>Engine features the Emunas manifest does not use but other catalogs do: unknown sizes, a per-host cap, counters.</summary>
public sealed class EngineTests
{
    private static DownloadSettings Fast(int? maxPerHost = null) => new()
    {
        Attempts = 4,
        Backoff = _ => TimeSpan.Zero,
        Delay = (_, _) => Task.CompletedTask,
        ReadTimeout = TimeSpan.FromSeconds(5),
        MaxPerHost = maxPerHost,
    };

    private static PlannedFile Item(TempDir dir, FakeServer server, byte[] content, string name, long? size = null, string? md5 = null) =>
        LocalFiles.Plan(dir.Path, [new DownloadItem(server.Add(name, content), size, md5, name)])[0];

    [Fact]
    public async Task Unknown_size_uses_the_servers_length_and_remembers_it()
    {
        using var dir = new TempDir();
        var server = new FakeServer();
        using var http = new HttpClient(server);
        var verified = VerifiedStore.InMemory();
        var d = new FileDownloader(http, verified, NullLog.Instance, Fast());
        var content = FakeServer.Bytes(120_000, seed: 21);
        var p = Item(dir, server, content, "a/b.mp3");
        server.CutAfter.Enqueue(50_000);
        var progress = new LengthProgress();

        Assert.Equal(FileOutcome.Downloaded, await d.RunAsync(p, progress, default));
        Assert.Equal(content, File.ReadAllBytes(p.FullPath));
        Assert.Equal(120_000, progress.Total);
        Assert.Equal(120_000L, verified.KnownSize("a/b.mp3"));
        Assert.Equal([null, 50_000L], server.Requests.Select(r => r.RangeFrom));

        // Next run: complete by the remembered size, no request.
        Assert.Equal(FileOutcome.AlreadyComplete, await d.RunAsync(p, new RecordingProgress(), default));
        Assert.Equal(2, server.Requests.Count);
        var check = LocalFiles.Check([p], verified);
        Assert.Equal(new Amount(1, 120_000), check.Complete);
        Assert.Equal(0, check.UnknownSize);
    }

    [Fact]
    public async Task Unknown_size_without_any_length_ends_with_the_body()
    {
        using var dir = new TempDir();
        var server = new FakeServer { NoLength = true };
        using var http = new HttpClient(server);
        var verified = VerifiedStore.InMemory();
        var d = new FileDownloader(http, verified, NullLog.Instance, Fast());
        var content = FakeServer.Bytes(70_000, seed: 22);
        var p = Item(dir, server, content, "c.mp3");

        Assert.Equal(0, LocalFiles.Check([p], verified).Total.Bytes);
        Assert.Equal(1, LocalFiles.Check([p], verified).UnknownSize);
        Assert.Equal(FileOutcome.Downloaded, await d.RunAsync(p, new RecordingProgress(), default));
        Assert.Equal(content, File.ReadAllBytes(p.FullPath));
        // Nothing vouches for its length, so it is not remembered as complete: the next run fetches it again.
        Assert.Null(verified.KnownSize("c.mp3"));
        Assert.Equal(FileOutcome.Downloaded, await d.RunAsync(p, new RecordingProgress(), default));
        Assert.Equal(2, server.Requests.Count);
    }

    [Fact]
    public async Task Unknown_size_with_md5_is_checked_by_hash()
    {
        using var dir = new TempDir();
        var server = new FakeServer();
        using var http = new HttpClient(server);
        var verified = VerifiedStore.InMemory();
        var d = new FileDownloader(http, verified, NullLog.Instance, Fast());
        var content = FakeServer.Bytes(9_000, seed: 23);
        var p = Item(dir, server, content, "d.mp3", md5: FakeServer.Md5(content));

        await d.RunAsync(p, new RecordingProgress(), default);
        Assert.Equal(FileOutcome.AlreadyComplete, await d.RunAsync(p, new RecordingProgress(), default));
        Assert.Single(server.Requests);
    }

    [Fact]
    public async Task A_file_that_changed_on_the_server_is_fetched_whole_not_appended()
    {
        using var dir = new TempDir();
        var server = new FakeServer();
        using var http = new HttpClient(server);
        var verified = VerifiedStore.InMemory();
        var old = FakeServer.Bytes(80_000, seed: 24);
        var p = Item(dir, server, old, "e.mp3");
        server.CutAfter.Enqueue(30_000);
        var once = new FileDownloader(http, verified, NullLog.Instance, new DownloadSettings { Attempts = 1 });
        await Assert.ThrowsAsync<DownloadException>(() => once.RunAsync(p, new RecordingProgress(), default));
        Assert.Equal(30_000, new FileInfo(p.PartPath).Length);

        var replaced = FakeServer.Bytes(80_000, seed: 25); // same URL and size, other bytes
        server.Add("e.mp3", replaced);
        await new FileDownloader(http, verified, NullLog.Instance, Fast()).RunAsync(p, new RecordingProgress(), default);
        Assert.Equal(replaced, File.ReadAllBytes(p.FullPath));
        Assert.Equal($"\"{FakeServer.Md5(old)}\"", server.IfRanges[^1]);
        Assert.False(File.Exists(p.PartPath + ".validator"));
    }

    [Fact]
    public async Task An_unchanged_file_resumes_with_if_range()
    {
        using var dir = new TempDir();
        var server = new FakeServer();
        using var http = new HttpClient(server);
        var content = FakeServer.Bytes(60_000, seed: 26);
        var p = Item(dir, server, content, "f.mp3");
        server.CutAfter.Enqueue(20_000);

        await new FileDownloader(http, VerifiedStore.InMemory(), NullLog.Instance, Fast()).RunAsync(p, new RecordingProgress(), default);
        Assert.Equal(content, File.ReadAllBytes(p.FullPath));
        Assert.Equal([null, 20_000L], server.Requests.Select(r => r.RangeFrom));
        Assert.Equal([null, $"\"{FakeServer.Md5(content)}\""], server.IfRanges);
    }

    [Fact]
    public void Remembered_sizes_survive_a_reload_next_to_md5s()
    {
        using var dir = new TempDir();
        var a = VerifiedStore.Load(dir.Path);
        a.MarkComplete("x.mp3", 1234);
        a.MarkVerified("y.mp3", "0123456789abcdef0123456789abcdef");
        a.Save();
        var b = VerifiedStore.Load(dir.Path);
        Assert.Equal(1234L, b.KnownSize("x.mp3"));
        Assert.Null(b.KnownSize("y.mp3"));
        Assert.True(b.IsVerified("y.mp3", "0123456789abcdef0123456789abcdef"));
    }

    [Fact]
    public async Task Per_host_cap_limits_files_fetched_at_once()
    {
        using var dir = new TempDir();
        var server = new FakeServer { Latency = TimeSpan.FromMilliseconds(30) };
        using var http = new HttpClient(server);
        var d = new FileDownloader(http, VerifiedStore.InMemory(), NullLog.Instance, Fast(maxPerHost: 2));
        var plan = Enumerable.Range(0, 8).Select(i => Item(dir, server, FakeServer.Bytes(2000, seed: 30 + i), $"f{i}.mp3", 2000)).ToList();

        var r = await new DownloadRunner(d, NullLog.Instance).RunAsync(plan, 6, new RunCounters(), default);
        Assert.Equal(8, r.Downloaded);
        Assert.InRange(server.MaxOpen, 1, 2);
    }

    [Fact]
    public async Task Counters_add_up_a_run()
    {
        using var dir = new TempDir();
        var server = new FakeServer();
        using var http = new HttpClient(server);
        var d = new FileDownloader(http, VerifiedStore.InMemory(), NullLog.Instance, Fast());
        var plan = Enumerable.Range(0, 5).Select(i => Item(dir, server, FakeServer.Bytes(3000, seed: 40 + i), $"g{i}.mp3", 3000)).ToList();
        var missing = new PlannedFile(new DownloadItem("https://media.test/none.mp3", 10, null, "none.mp3"), Path.Combine(dir.Path, "none.mp3"));
        var counters = new RunCounters();

        await new DownloadRunner(d, NullLog.Instance).RunAsync([.. plan, missing], 3, counters, default);
        var s = counters.Snapshot();
        Assert.Equal(15_000, s.BytesReceived);
        Assert.Equal(6, s.FilesFinished);
        Assert.Equal(1, s.FilesFailed);
        Assert.Empty(s.Active);
    }

    private sealed class LengthProgress : IFileProgress
    {
        public long Total { get; private set; }

        public void Start(long bytesOnDisk)
        {
        }

        public void Length(long totalBytes) => Total = totalBytes;

        public void Advance(long bytes)
        {
        }

        public void Status(string text)
        {
        }
    }
}
