using System.Net;
using Xunit;

namespace Emunas.Downloader.Tests;

public sealed class ManifestTests
{
    private const string Valid = """
        {
          "schemaVersion": 1,
          "generatedAt": "2026-12-13T00:00:00.000Z",
          "tagPlanVersion": 2,
          "collections": [
            { "id": "yiddish", "name": "Yiddish Shiurim", "language": "yi" },
            { "id": "english", "name": "English Shiurim", "language": "en" }
          ],
          "versions": [
            { "id": "original", "name": "Original", "description": "The recording as it was made." },
            { "id": "improved", "name": "Improved by AI", "description": "Improved." }
          ],
          "files": [
            { "url": "https://media.test/a%20b.mp3", "size": 100, "md5": "0123456789abcdef0123456789abcdef", "collection": "yiddish", "version": "original", "path": "Original/Yiddish Shiurim/Album/01 - A.mp3" },
            { "url": "https://media.test/fixed/a%20b.mp3", "size": 300, "md5": null, "collection": "yiddish", "version": "improved", "path": "Improved by AI/Yiddish Shiurim/Album/01 - A.mp3" },
            { "url": "https://media.test/e.mp3", "size": 50, "md5": null, "collection": "english", "version": "original", "path": "Original/English Shiurim/Album/01 - E.mp3" }
          ]
        }
        """;

    [Fact]
    public void Parses_a_valid_manifest()
    {
        var m = ManifestParser.Parse(Valid);
        Assert.Equal(1, m.SchemaVersion);
        Assert.Equal(["yiddish", "english"], m.Collections.Select(c => c.Id));
        Assert.Equal("Improved by AI", m.Versions[1].Name);
        Assert.Equal(3, m.Files.Count);
        Assert.Equal("0123456789abcdef0123456789abcdef", m.Files[0].Md5);
        Assert.Null(m.Files[1].Md5);
        Assert.Equal(300, m.Files[1].Size);
    }

    [Fact]
    public void Ignores_unknown_fields()
    {
        var m = ManifestParser.Parse(Valid.Replace("\"tagPlanVersion\": 2,", "\"tagPlanVersion\": 2, \"future\": {\"x\": 1},", StringComparison.Ordinal));
        Assert.Equal(3, m.Files.Count);
    }

    [Fact]
    public void A_newer_schema_asks_for_a_newer_program()
    {
        var e = Assert.Throws<ManifestException>(() => ManifestParser.Parse(Valid.Replace("\"schemaVersion\": 1", "\"schemaVersion\": 2", StringComparison.Ordinal)));
        Assert.Contains("newest version of the program", e.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("not json")]
    [InlineData("null")]
    [InlineData("{\"schemaVersion\": 1}")]
    public void Rejects_unreadable_manifests(string json) =>
        Assert.Throws<ManifestException>(() => ManifestParser.Parse(json));

    [Theory]
    [InlineData("\"size\": 100", "\"size\": 0")]
    [InlineData("\"md5\": \"0123456789abcdef0123456789abcdef\"", "\"md5\": \"xyz\"")]
    [InlineData("\"collection\": \"english\"", "\"collection\": \"french\"")]
    [InlineData("\"version\": \"improved\"", "\"version\": \"other\"")]
    [InlineData("Original/English Shiurim/Album/01 - E.mp3", "../../etc/passwd")]
    [InlineData("Original/English Shiurim/Album/01 - E.mp3", "Original/Yiddish Shiurim/Album/01 - A.mp3")]
    [InlineData("https://media.test/e.mp3", "ftp://media.test/e.mp3")]
    public void Rejects_bad_files(string from, string to) =>
        Assert.Throws<ManifestException>(() => ManifestParser.Parse(Valid.Replace(from, to, StringComparison.Ordinal)));

    [Fact]
    public async Task Loads_from_a_local_file()
    {
        using var dir = new TempDir();
        var path = Path.Combine(dir.Path, "manifest.json");
        await File.WriteAllTextAsync(path, Valid);
        using var http = new HttpClient(new FakeServer());
        var m = await ManifestParser.LoadAsync(path, http, (_, _) => Task.CompletedTask, default);
        Assert.Equal(3, m.Files.Count);
    }

    [Fact]
    public async Task Server_busy_gives_a_plain_message()
    {
        var server = new FakeServer();
        for (var i = 0; i < 4; i++) server.Statuses.Enqueue(HttpStatusCode.ServiceUnavailable);
        using var http = new HttpClient(server);
        var e = await Assert.ThrowsAsync<ManifestException>(() =>
            ManifestParser.LoadAsync("https://media.test/manifest.json", http, (_, _) => Task.CompletedTask, default));
        Assert.Contains("busy", e.Message, StringComparison.Ordinal);
        Assert.Equal(4, server.Requests.Count);
    }

    [Fact]
    public void Selection_and_sizes()
    {
        var m = ManifestParser.Parse(Valid);
        var originals = Selection.Select(m, ["yiddish", "english"], ["original"]);
        Assert.Equal(2, originals.Count);
        Assert.Equal(new Amount(2, 150), Selection.Sum(originals));
        Assert.Equal(new Amount(2, 400), Selection.Sum(Selection.Select(m, ["yiddish"], ["original", "improved"])));
        Assert.Equal(new Amount(1, 50), Selection.SumOf(m, "english", "original"));
        Assert.Equal(new Amount(3, 450), Selection.SumOf(m));
        Assert.Empty(Selection.Select(m, [], ["original"]));
    }

    [Fact]
    public void Local_check_counts_complete_partial_and_outdated_files()
    {
        var m = ManifestParser.Parse(Valid);
        using var dir = new TempDir();
        var plan = LocalFiles.Plan(dir.Path, m.Files);
        Directory.CreateDirectory(Path.GetDirectoryName(plan[0].FullPath)!);
        File.WriteAllBytes(plan[0].FullPath, new byte[100]); // complete (right size)
        Directory.CreateDirectory(Path.GetDirectoryName(plan[1].FullPath)!);
        File.WriteAllBytes(plan[1].PartPath, new byte[120]); // partial
        Directory.CreateDirectory(Path.GetDirectoryName(plan[2].FullPath)!);
        File.WriteAllBytes(plan[2].FullPath, new byte[10]); // outdated: wrong size

        var check = LocalFiles.Check(plan);
        Assert.Equal(new Amount(3, 450), check.Total);
        Assert.Equal(new Amount(1, 100), check.Complete);
        Assert.Equal(120, check.PartialBytes);
        Assert.Equal(450 - 100 - 120, check.BytesToDownload);
    }
}

public sealed class OptionsTests
{
    [Fact]
    public void Parses_power_user_flags()
    {
        var o = Options.Parse(["--collections", "yiddish,English", "--version=improved", "--dest", "/tmp/x", "--yes", "--parallel", "3", "--manifest", "m.json"]);
        Assert.Equal(["yiddish", "english"], o.Collections);
        Assert.Equal(["improved"], o.Versions);
        Assert.Equal("/tmp/x", o.Dest);
        Assert.True(o.Yes);
        Assert.Equal(3, o.Parallel);
        Assert.Equal("m.json", o.Manifest);
    }

    [Fact]
    public void Defaults_and_all()
    {
        var o = Options.Parse([]);
        Assert.Null(o.Collections);
        Assert.Equal(6, o.Parallel);
        Assert.Equal(Manifest.DefaultUrl, o.Manifest);
        Assert.Empty(Options.Parse(["--version", "both"]).Versions!);
        Assert.Empty(Options.Parse(["--collections", "all"]).Collections!);
        Assert.Equal(["a", "b"], Options.Resolve([], ["a", "b"], "x"));
        Assert.Equal(["b"], Options.Resolve(["B"], ["a", "b"], "x"));
    }

    [Theory]
    [InlineData("--parallel", "0")]
    [InlineData("--parallel", "17")]
    [InlineData("--bogus", "1")]
    public void Rejects_bad_flags(string a, string b) => Assert.Throws<ArgumentException>(() => Options.Parse([a, b]));

    [Fact]
    public void Rejects_unknown_ids() =>
        Assert.Throws<ArgumentException>(() => Options.Resolve(["french"], ["yiddish"], "collection"));
}

public sealed class SafePathTests
{
    [Fact]
    public void Joins_inside_the_destination()
    {
        using var dir = new TempDir();
        var full = SafePath.Join(dir.Path, "Original/Yiddish Shiurim/Album #1/01 - Rosh Hashana מלכיות.mp3");
        Assert.StartsWith(dir.Path + Path.DirectorySeparatorChar, full, StringComparison.Ordinal);
        Assert.EndsWith(Path.Combine("Album #1", "01 - Rosh Hashana מלכיות.mp3"), full, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("../outside.mp3")]
    [InlineData("a/../../outside.mp3")]
    [InlineData("a/./b.mp3")]
    [InlineData("/etc/passwd")]
    [InlineData("C:/Windows/x.mp3")]
    [InlineData("a\\..\\b.mp3")]
    [InlineData("a//b.mp3")]
    [InlineData("")]
    [InlineData("a/b?.mp3")]
    [InlineData("a/name.")]
    [InlineData("a/ name")]
    [InlineData("a/b\u0001.mp3")]
    public void Rejects_paths_that_could_leave_it(string relative)
    {
        Assert.NotNull(SafePath.Problem(relative));
        Assert.Throws<ArgumentException>(() => SafePath.Join("/tmp/dest", relative));
    }

    [Fact]
    public void Works_with_a_drive_root() =>
        Assert.Equal(Path.GetFullPath(Path.Combine(Path.GetPathRoot(Path.GetTempPath())!, "a", "b.mp3")),
            SafePath.Join(Path.GetPathRoot(Path.GetTempPath())!, "a/b.mp3"));
}

public sealed class FileDownloaderTests
{
    private static readonly DownloadSettings Fast = new()
    {
        Attempts = 4,
        Backoff = _ => TimeSpan.Zero,
        Delay = (_, _) => Task.CompletedTask,
        ReadTimeout = TimeSpan.FromSeconds(5),
    };

    private sealed class Setup : IDisposable
    {
        public TempDir Dir { get; } = new();
        public FakeServer Server { get; } = new();
        public HttpClient Http { get; }
        public VerifiedStore Verified { get; } = VerifiedStore.InMemory();
        public FileDownloader Downloader { get; }

        public Setup(DownloadSettings? settings = null)
        {
            Http = new HttpClient(Server);
            Downloader = new FileDownloader(Http, Verified, NullLog.Instance, settings ?? Fast);
        }

        public PlannedFile File(byte[] content, bool withMd5 = true, string name = "Original/Coll/Album/01 - A.mp3", long? size = null)
        {
            var url = Server.Add(name, content);
            var f = new ManifestFile(url, size ?? content.Length, withMd5 ? FakeServer.Md5(content) : null, "c", "original", name);
            return LocalFiles.Plan(Dir.Path, [f])[0];
        }

        public void Dispose()
        {
            Http.Dispose();
            Dir.Dispose();
        }
    }

    [Fact]
    public async Task Downloads_a_file_and_renames_it_after_checking()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(200_000);
        var p = s.File(content);
        var progress = new RecordingProgress();

        Assert.Equal(FileOutcome.Downloaded, await s.Downloader.RunAsync(p, progress, default));
        Assert.Equal(content, File.ReadAllBytes(p.FullPath));
        Assert.False(File.Exists(p.PartPath));
        Assert.Equal(200_000, progress.Received);
        Assert.True(s.Verified.IsVerified(p.File.Path, p.File.Md5!));
    }

    [Fact]
    public async Task Resumes_after_a_dropped_connection_with_a_range_request()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(300_000, seed: 2);
        var p = s.File(content);
        s.Server.CutAfter.Enqueue(100_000);
        s.Server.CutAfter.Enqueue(50_000);

        Assert.Equal(FileOutcome.Downloaded, await s.Downloader.RunAsync(p, new RecordingProgress(), default));
        Assert.Equal(content, File.ReadAllBytes(p.FullPath));
        Assert.Equal([null, 100_000L, 150_000L], s.Server.Requests.Select(r => r.RangeFrom));
    }

    [Fact]
    public async Task Resumes_a_part_file_left_by_an_earlier_run()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(100_000, seed: 3);
        var p = s.File(content);
        Directory.CreateDirectory(Path.GetDirectoryName(p.FullPath)!);
        File.WriteAllBytes(p.PartPath, content[..40_000]);
        var progress = new RecordingProgress();

        await s.Downloader.RunAsync(p, progress, default);
        Assert.Equal(content, File.ReadAllBytes(p.FullPath));
        Assert.Equal(40_000L, Assert.Single(s.Server.Requests).RangeFrom);
        Assert.Equal(40_000, progress.OnDisk);
        Assert.Equal(60_000, progress.Received);
    }

    [Fact]
    public async Task Starts_over_when_the_server_ignores_the_range()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(50_000, seed: 4);
        var p = s.File(content);
        Directory.CreateDirectory(Path.GetDirectoryName(p.FullPath)!);
        File.WriteAllBytes(p.PartPath, new byte[20_000]);
        s.Server.IgnoreRange = true;

        await s.Downloader.RunAsync(p, new RecordingProgress(), default);
        Assert.Equal(content, File.ReadAllBytes(p.FullPath));
    }

    [Fact]
    public async Task A_part_file_that_is_too_big_is_thrown_away()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(1000, seed: 5);
        var p = s.File(content);
        Directory.CreateDirectory(Path.GetDirectoryName(p.FullPath)!);
        File.WriteAllBytes(p.PartPath, new byte[5000]);

        await s.Downloader.RunAsync(p, new RecordingProgress(), default);
        Assert.Equal(content, File.ReadAllBytes(p.FullPath));
        Assert.Null(Assert.Single(s.Server.Requests).RangeFrom);
    }

    [Fact]
    public async Task Skips_a_complete_file_without_any_request()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(10_000, seed: 6);
        var p = s.File(content);
        Directory.CreateDirectory(Path.GetDirectoryName(p.FullPath)!);
        File.WriteAllBytes(p.FullPath, content);

        Assert.Equal(FileOutcome.AlreadyComplete, await s.Downloader.RunAsync(p, new RecordingProgress(), default));
        Assert.Empty(s.Server.Requests);
        Assert.True(s.Verified.IsVerified(p.File.Path, p.File.Md5!)); // checked once, remembered
    }

    [Fact]
    public async Task Skips_a_complete_file_without_md5_by_size()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(10_000, seed: 7);
        var p = s.File(content, withMd5: false);
        Directory.CreateDirectory(Path.GetDirectoryName(p.FullPath)!);
        File.WriteAllBytes(p.FullPath, content);

        Assert.Equal(FileOutcome.AlreadyComplete, await s.Downloader.RunAsync(p, new RecordingProgress(), default));
        Assert.Empty(s.Server.Requests);
    }

    [Fact]
    public async Task Replaces_a_file_of_the_right_size_but_wrong_md5()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(10_000, seed: 8);
        var p = s.File(content);
        Directory.CreateDirectory(Path.GetDirectoryName(p.FullPath)!);
        File.WriteAllBytes(p.FullPath, new byte[10_000]); // old tags, same size

        Assert.Equal(FileOutcome.Downloaded, await s.Downloader.RunAsync(p, new RecordingProgress(), default));
        Assert.Equal(content, File.ReadAllBytes(p.FullPath));
    }

    [Fact]
    public async Task Replaces_an_outdated_file_of_another_size()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(10_000, seed: 9);
        var p = s.File(content, withMd5: false);
        Directory.CreateDirectory(Path.GetDirectoryName(p.FullPath)!);
        File.WriteAllBytes(p.FullPath, new byte[9_000]);

        Assert.Equal(FileOutcome.Downloaded, await s.Downloader.RunAsync(p, new RecordingProgress(), default));
        Assert.Equal(content, File.ReadAllBytes(p.FullPath));
    }

    [Fact]
    public async Task A_damaged_download_is_fetched_again_and_never_kept()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(10_000, seed: 10);
        var p = s.File(content);
        // The manifest's MD5 is of other bytes: every attempt is damaged.
        var wrong = p with { File = p.File with { Md5 = FakeServer.Md5(new byte[10_000]) } };

        var e = await Assert.ThrowsAsync<DownloadException>(() => s.Downloader.RunAsync(wrong, new RecordingProgress(), default));
        Assert.Equal(ErrorKind.Corrupt, e.Kind);
        Assert.False(File.Exists(p.FullPath));
        Assert.False(File.Exists(p.PartPath));
        Assert.Equal(4, s.Server.Requests.Count);
    }

    [Fact]
    public async Task Retries_when_the_server_is_busy()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(1000, seed: 11);
        var p = s.File(content);
        s.Server.Statuses.Enqueue(HttpStatusCode.ServiceUnavailable);
        s.Server.Statuses.Enqueue(HttpStatusCode.TooManyRequests);

        Assert.Equal(FileOutcome.Downloaded, await s.Downloader.RunAsync(p, new RecordingProgress(), default));
        Assert.Equal(3, s.Server.Requests.Count);
    }

    [Fact]
    public async Task Does_not_retry_a_missing_file()
    {
        using var s = new Setup();
        var p = s.File(FakeServer.Bytes(1000));
        s.Server.Statuses.Enqueue(HttpStatusCode.NotFound);

        var e = await Assert.ThrowsAsync<DownloadException>(() => s.Downloader.RunAsync(p, new RecordingProgress(), default));
        Assert.Equal(ErrorKind.NotFound, e.Kind);
        Assert.Single(s.Server.Requests);
    }

    [Fact]
    public async Task A_size_that_differs_from_the_list_is_not_saved()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(1000, seed: 12);
        var p = s.File(content, withMd5: false, size: 999);

        var e = await Assert.ThrowsAsync<DownloadException>(() => s.Downloader.RunAsync(p, new RecordingProgress(), default));
        Assert.Equal(ErrorKind.Changed, e.Kind);
        Assert.False(File.Exists(p.FullPath));
    }

    [Fact]
    public async Task Gives_up_after_the_attempts_without_progress_and_keeps_the_part()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(100_000, seed: 13);
        var p = s.File(content);
        s.Server.CutAfter.Enqueue(10);
        for (var i = 0; i < 10; i++) s.Server.CutAfter.Enqueue(0);

        var e = await Assert.ThrowsAsync<DownloadException>(() => s.Downloader.RunAsync(p, new RecordingProgress(), default));
        Assert.Equal(ErrorKind.Network, e.Kind);
        Assert.False(File.Exists(p.FullPath));
        Assert.Equal(10, new FileInfo(p.PartPath).Length);
        Assert.Equal(4, s.Server.Requests.Count);
    }

    [Fact]
    public async Task Cancelling_leaves_only_a_part_file()
    {
        using var s = new Setup();
        var content = FakeServer.Bytes(100_000, seed: 14);
        var p = s.File(content);
        s.Server.CutAfter.Enqueue(30_000);
        using var cts = new CancellationTokenSource();
        var settings = new DownloadSettings
        {
            Attempts = 4,
            Backoff = _ => TimeSpan.Zero,
            Delay = (_, ct) =>
            {
                cts.Cancel(); // Ctrl+C while waiting to retry
                return Task.FromCanceled(ct);
            },
        };
        var d = new FileDownloader(s.Http, s.Verified, NullLog.Instance, settings);

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => d.RunAsync(p, new RecordingProgress(), cts.Token));
        Assert.False(File.Exists(p.FullPath));
        Assert.Equal(30_000, new FileInfo(p.PartPath).Length);

        // The next run continues from there.
        await s.Downloader.RunAsync(p, new RecordingProgress(), default);
        Assert.Equal(content, File.ReadAllBytes(p.FullPath));
        Assert.Equal(30_000L, s.Server.Requests[^1].RangeFrom);
    }

    [Fact]
    public async Task Runner_downloads_in_parallel_and_reports_failures()
    {
        using var s = new Setup();
        var files = Enumerable.Range(0, 10).Select(i => s.File(FakeServer.Bytes(5000, seed: 100 + i), name: $"Original/C/A/{i:00} - x.mp3")).ToList();
        var missing = new PlannedFile(files[0].File with { Url = "https://media.test/missing.mp3", Path = "Original/C/A/missing.mp3" },
            Path.Combine(s.Dir.Path, "Original", "C", "A", "missing.mp3"));
        var plan = files.Append(missing).ToList();
        var progress = new CountingRunProgress();

        var r = await new DownloadRunner(s.Downloader, NullLog.Instance).RunAsync(plan, 6, progress, default);
        Assert.Equal(10, r.Downloaded);
        Assert.Equal(ErrorKind.NotFound, Assert.Single(r.Failed).Kind);
        Assert.False(r.AllDone);
        Assert.Equal(11, progress.Finished);

        var again = await new DownloadRunner(s.Downloader, NullLog.Instance).RunAsync(files, 6, new CountingRunProgress(), default);
        Assert.Equal(10, again.AlreadyComplete);
        Assert.True(again.AllDone);
    }

    private sealed class CountingRunProgress : IRunProgress
    {
        private int _finished;
        public int Finished => _finished;

        public IFileProgress Begin(PlannedFile file) => new RecordingProgress();

        public void Finish(PlannedFile file, IFileProgress handle, ErrorKind? failure) => Interlocked.Increment(ref _finished);
    }
}

public sealed class VerifiedStoreTests
{
    [Fact]
    public void Remembers_checked_files_across_runs()
    {
        using var dir = new TempDir();
        var a = VerifiedStore.Load(dir.Path);
        a.MarkVerified("x/y.mp3", "0123456789abcdef0123456789abcdef");
        a.Save();
        var b = VerifiedStore.Load(dir.Path);
        Assert.True(b.IsVerified("x/y.mp3", "0123456789abcdef0123456789abcdef"));
        Assert.False(b.IsVerified("x/y.mp3", "ffffffffffffffffffffffffffffffff"));
    }

    [Fact]
    public void A_damaged_state_file_is_ignored()
    {
        using var dir = new TempDir();
        File.WriteAllText(Path.Combine(dir.Path, VerifiedStore.FileName), "{ broken");
        Assert.False(VerifiedStore.Load(dir.Path).IsVerified("a", "b"));
    }
}

public sealed class UiTests
{
    [Fact]
    public void Sizes_read_plainly()
    {
        Assert.Equal("15.4 GB", Texts.Size(15_400_000_000));
        Assert.Equal("76 MB", Texts.Size(76_440_547));
        Assert.Equal("1,142 files", Texts.Count(1142, "file", "files"));
        Assert.Equal("1 file", Texts.Count(1, "file", "files"));
    }

    [Fact]
    public void Visual_order_reverses_the_letters() => Assert.Equal("לארשי ןב רשא", Ui.Visual("אשר בן ישראל"));

    [Fact]
    public void Disk_full_and_read_only_are_recognised()
    {
        Assert.Equal(ErrorKind.DiskFull, Errors.ClassifyLocal(new IOException("No space left on device", 28)));
        Assert.Equal(ErrorKind.DiskFull, Errors.ClassifyLocal(new IOException("x", unchecked((int)0x80070070))));
        Assert.Equal(ErrorKind.NotWritable, Errors.ClassifyLocal(new UnauthorizedAccessException()));
        Assert.Equal(ErrorKind.NotWritable, Errors.ClassifyLocal(new IOException("Read-only file system", 30)));
        Assert.Equal(ErrorKind.Other, Errors.ClassifyLocal(new IOException("in use", unchecked((int)0x80070020))));
    }

    [Fact]
    public void Default_folder_is_in_documents() =>
        Assert.EndsWith("Shiurim - Harav Moshe Wolfson", Texts.DefaultFolder(), StringComparison.Ordinal);
}
