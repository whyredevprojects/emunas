using Emunas.Downloader.Gui;
using Emunas.Downloader.Gui.ViewModels;
using Xunit;

namespace Emunas.Downloader.Tests;

/// <summary>The window's logic, without a window: ticking, searching, remembering, downloading.</summary>
public sealed class GuiTests : IDisposable
{
    private readonly TempDir _dir = new();
    private readonly FakeServer _server = new();
    private readonly HttpClient _http;
    private readonly Manifest _manifest;
    private string SettingsPath => Path.Combine(_dir.Path, "settings.json");
    private string Dest => Path.Combine(_dir.Path, "dest");

    public GuiTests()
    {
        _http = new HttpClient(_server);
        var files = new List<ManifestFile>();
        var seed = 0;
        foreach (var (coll, folder, albums) in new[]
        {
            ("yiddish", "Yiddish Shiurim", new[] { "Bereishis", "Shemos" }),
            ("english", "English Shiurim", new[] { "Tefillah" }),
        })
        {
            foreach (var album in albums)
            {
                for (var t = 1; t <= 3; t++)
                {
                    foreach (var (version, vfolder) in new[] { ("original", "Original"), ("improved", "Improved by AI") })
                    {
                        var path = $"{vfolder}/{folder}/{album}/{t:00} - Shiur.mp3";
                        var content = FakeServer.Bytes(1000 + seed, seed: ++seed);
                        files.Add(new ManifestFile(_server.Add(path, content), content.Length, FakeServer.Md5(content), coll, version, path));
                    }
                }
            }
        }
        _manifest = new Manifest(1, null,
            [new ManifestCollection("yiddish", "Yiddish Shiurim", "yi"), new ManifestCollection("english", "English Shiurim", "en")],
            [new ManifestVersion("original", "Original", ""), new ManifestVersion("improved", "Improved by AI", "")],
            files);
    }

    private MainViewModel Open(AppSettings? settings = null)
    {
        var vm = new MainViewModel("unused", settings ?? new AppSettings { Folder = Dest }, _http, SettingsPath);
        vm.Show(_manifest);
        return vm;
    }

    private static NodeViewModel Find(MainViewModel vm, string key) =>
        vm.Roots[0].Parent!.Descendants().Single(n => n.Node.Key == key); // the whole tree, whatever the search shows

    [Fact]
    public void First_run_ticks_everything_in_the_original_version()
    {
        using var vm = Open();
        Assert.All(vm.Roots, r => Assert.True(r.IsChecked));
        Assert.Equal(["Original"], vm.Versions.Where(v => v.IsSelected).Select(v => v.Name));
        Assert.StartsWith("9 files chosen", vm.SelectedText, StringComparison.Ordinal);
        Assert.True(vm.DownloadCommand.CanExecute(null));
    }

    [Fact]
    public void Ticks_follow_the_tree()
    {
        using var vm = Open();
        var yiddish = Find(vm, "Yiddish Shiurim");
        var bereishis = Find(vm, "Yiddish Shiurim/Bereishis");
        Find(vm, "Yiddish Shiurim/Bereishis/01 - Shiur.mp3").IsChecked = false;
        Assert.Null(bereishis.IsChecked);
        Assert.Null(yiddish.IsChecked);

        yiddish.IsChecked = false; // a click on a partly ticked folder ticks all of it
        Assert.True(yiddish.IsChecked);
        Assert.True(bereishis.IsChecked);

        yiddish.IsChecked = false;
        Assert.All(yiddish.Descendants(), n => Assert.False(n.IsChecked));
        Assert.StartsWith("3 files chosen", vm.SelectedText, StringComparison.Ordinal);
    }

    [Fact]
    public void Both_versions_double_the_files()
    {
        using var vm = Open();
        vm.Versions[1].IsSelected = true;
        Assert.StartsWith("18 files chosen", vm.SelectedText, StringComparison.Ordinal);
        vm.Versions[0].IsSelected = false;
        vm.Versions[1].IsSelected = false;
        Assert.Equal("Choose at least one version.", vm.SelectedText);
        Assert.False(vm.DownloadCommand.CanExecute(null));
    }

    [Fact]
    public void Remembers_the_choices_by_their_highest_folder()
    {
        using (var vm = Open())
        {
            Find(vm, "English Shiurim").IsChecked = false;
            Find(vm, "Yiddish Shiurim/Shemos/02 - Shiur.mp3").IsChecked = false;
            vm.Versions[1].IsSelected = true;
        }
        var saved = AppSettings.Load(SettingsPath);
        Assert.Equal(["Yiddish Shiurim/Bereishis", "Yiddish Shiurim/Shemos/01 - Shiur.mp3", "Yiddish Shiurim/Shemos/03 - Shiur.mp3"], saved.Checked);
        Assert.Equal(["original", "improved"], saved.Versions);

        using var again = Open(saved);
        Assert.False(Find(again, "English Shiurim").IsChecked);
        Assert.Null(Find(again, "Yiddish Shiurim/Shemos").IsChecked);
        Assert.True(Find(again, "Yiddish Shiurim/Bereishis").IsChecked);
        Assert.True(again.Versions[1].IsSelected);
    }

    [Fact]
    public void Search_matches_words_anywhere_in_the_path()
    {
        using var vm = Open();
        vm.Search = "yiddish shemos";
        var yiddish = Find(vm, "Yiddish Shiurim");
        Assert.Equal(["Shemos"], yiddish.Children.Select(c => c.Name));
        Assert.True(yiddish.IsExpanded);
        Assert.Equal(["Yiddish Shiurim"], vm.Roots.Select(r => r.Name)); // non-matching collections are hidden

        vm.Search = "";
        Assert.Equal(2, yiddish.Children.Count);
        Assert.Equal(["Yiddish Shiurim", "English Shiurim"], vm.Roots.Select(r => r.Name));
    }

    [Fact]
    public async Task Downloads_the_ticked_files_and_marks_them_here()
    {
        using var vm = Open();
        Find(vm, "English Shiurim").IsChecked = false;
        await vm.DownloadCommand.ExecuteAsync(null);

        Assert.False(vm.ResultIsProblem, vm.ResultText);
        Assert.StartsWith("All done! 6 files are in", vm.ResultText, StringComparison.Ordinal);
        Assert.True(File.Exists(Path.Combine(Dest, "Original", "Yiddish Shiurim", "Shemos", "03 - Shiur.mp3")));
        Assert.False(Directory.Exists(Path.Combine(Dest, "Original", "English Shiurim")));
        Assert.Equal("✓ all here", Find(vm, "Yiddish Shiurim").Here);
        Assert.Equal("Everything chosen is already here.", vm.ToDownloadText);
        Assert.Equal(6, _server.Requests.Count);

        // "What is already in the folder" ticks exactly those, in any version.
        vm.SelectAllCommand.Execute(null);
        vm.SelectWhatIsHereCommand.Execute(null);
        Assert.True(Find(vm, "Yiddish Shiurim").IsChecked);
        Assert.False(Find(vm, "English Shiurim").IsChecked);
    }

    [Fact]
    public async Task A_list_that_never_arrives_ends_in_a_problem_with_try_again()
    {
        var hang = new HangingHandler();
        using var http = new HttpClient(hang);
        using var vm = new MainViewModel("https://media.test/manifest.json", new AppSettings(), http, SettingsPath, TimeSpan.FromMilliseconds(200));
        await vm.LoadAsync();
        Assert.False(vm.IsLoading);
        Assert.Equal(Texts.ErrorMessage(ErrorKind.Timeout), vm.LoadError);
    }

    private sealed class HangingHandler : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            await Task.Delay(Timeout.Infinite, cancellationToken);
            throw new InvalidOperationException("unreachable");
        }
    }

    [Fact]
    public async Task A_folder_that_cannot_be_written_is_a_plain_problem()
    {
        var file = Path.Combine(_dir.Path, "a-file");
        await File.WriteAllTextAsync(file, "x");
        using var vm = Open(new AppSettings { Folder = Path.Combine(file, "sub") });
        await vm.DownloadCommand.ExecuteAsync(null);
        Assert.True(vm.ResultIsProblem);
        Assert.Contains("not allowed to save files", vm.ResultText, StringComparison.Ordinal);
    }

    public void Dispose()
    {
        _http.Dispose();
        _dir.Dispose();
    }
}

public sealed class CatalogTreeTests
{
    [Fact]
    public void Versions_of_a_recording_meet_in_one_node()
    {
        var m = new Manifest(1, null, [new ManifestCollection("y", "Y", "yi")], [new ManifestVersion("o", "Original", ""), new ManifestVersion("i", "Improved by AI", "")],
        [
            new ManifestFile("https://x/1", 1, null, "y", "o", "Original/Y/A/01.mp3"),
            new ManifestFile("https://x/2", 2, null, "y", "i", "Improved by AI/Y/A/01.mp3"),
            new ManifestFile("https://x/3", 3, null, "y", "o", "Original/Y/B/01.mp3"),
        ]);
        var root = CatalogTree.Build(m);
        var y = Assert.Single(root.Children);
        Assert.Equal(["A", "B"], y.Children.Select(c => c.Name));
        var a1 = Assert.Single(y.Children[0].Children);
        Assert.Equal("Y/A/01.mp3", a1.Key);
        Assert.Equal(["o", "i"], a1.Files.Keys);
        Assert.Equal(3, root.Recordings().Count() + 1);
        Assert.Equal(["https://x/1", "https://x/3"], CatalogTree.Files(m, root.Recordings(), ["o"]).Select(f => f.Url));
    }
}
