using System.Collections.ObjectModel;
using System.Globalization;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;
using Downloads.Engine;

namespace Emunas.Downloader.Gui.ViewModels;

/// <summary>
/// The window: get the list of shiurim, tick what to download, choose versions and a folder, download
/// with progress, and say how it went. Knows nothing of Avalonia, so it can be tested without a window;
/// the window calls <see cref="Tick"/> on a timer while downloading and supplies <see cref="PickFolder"/>.
/// </summary>
public sealed partial class MainViewModel : ObservableObject, IDisposable
{
    public const int Parallel = 6;
    private const long SpaceMargin = 200_000_000;
    private readonly TimeSpan _manifestTimeout;

    private readonly string _manifestSource;
    private readonly string? _settingsPath;
    private AppSettings _settings;
    private readonly HttpClient _http;
    private Manifest? _manifest;
    private NodeViewModel? _root;
    private bool _bulk;

    // What the last look at the folder found: files complete by size, and recordings with any file there.
    private HashSet<ManifestFile> _complete = new(ReferenceEqualityComparer.Instance);
    private HashSet<CatalogNode> _present = [];
    private long? _free;
    private int _scanGeneration;

    private CancellationTokenSource? _cts;
    private RunCounters? _counters;
    private long _toDownload;
    private int _planCount;

    public MainViewModel(string manifestSource, AppSettings settings, HttpClient? http = null, string? settingsPath = null, TimeSpan? manifestTimeout = null)
    {
        _manifestTimeout = manifestTimeout ?? TimeSpan.FromSeconds(90);
        _manifestSource = manifestSource;
        _settings = settings;
        _settingsPath = settingsPath;
        _http = http ?? HttpClients.Create(Parallel, $"ShiurimDownloader/{typeof(MainViewModel).Assembly.GetName().Version?.ToString(3) ?? "1"}");
        Folder = settings.Folder ?? Texts.DefaultFolder();
    }


    /// <summary>The top folders the search shows (the root's filtered children).</summary>
    public ObservableCollection<NodeViewModel> Roots => _root?.Children ?? [];
    public ObservableCollection<VersionOption> Versions { get; } = [];
    public ObservableCollection<ActiveFileView> ActiveFiles { get; } = [];

    /// <summary>Asks for a folder (the window's folder picker); null when cancelled.</summary>
    public Func<string?, Task<string?>>? PickFolder { get; set; }
    /// <summary>Shows a folder in the file manager.</summary>
    public Action<string>? ShowFolder { get; set; }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsReady))]
    public partial bool IsLoading { get; set; } = true;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsReady))]
    public partial string? LoadError { get; set; }

    public bool IsReady => !IsLoading && LoadError is null;

    [ObservableProperty]
    public partial string Folder { get; set; }

    [ObservableProperty]
    public partial string Search { get; set; } = "";

    [ObservableProperty]
    public partial string SelectedText { get; set; } = "";

    [ObservableProperty]
    public partial string HereText { get; set; } = "";

    [ObservableProperty]
    public partial string ToDownloadText { get; set; } = "";

    [ObservableProperty]
    public partial string FreeText { get; set; } = "";

    [ObservableProperty]
    public partial string? SpaceWarning { get; set; }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsIdle))]
    [NotifyCanExecuteChangedFor(nameof(DownloadCommand), nameof(StopCommand))]
    public partial bool IsDownloading { get; set; }

    public bool IsIdle => !IsDownloading;

    [ObservableProperty]
    [NotifyCanExecuteChangedFor(nameof(DownloadCommand))]
    public partial bool HasSomethingToDownload { get; set; }

    [ObservableProperty]
    public partial double ProgressValue { get; set; }

    [ObservableProperty]
    public partial string ProgressText { get; set; } = "";

    [ObservableProperty]
    public partial string FilesText { get; set; } = "";

    /// <summary>How the last download went, or a problem before it could start.</summary>
    [ObservableProperty]
    public partial string? ResultText { get; set; }

    [ObservableProperty]
    public partial bool ResultIsProblem { get; set; }

    // ------------------------------------------------------------------ loading

    [RelayCommand]
    public async Task LoadAsync()
    {
        IsLoading = true;
        LoadError = null;
        try
        {
            // The download client has no overall timeout (big files take hours); the list must not hang.
            using var timeout = new CancellationTokenSource(_manifestTimeout);
            var m = await ManifestParser.LoadAsync(_manifestSource, _http, Task.Delay, timeout.Token).ConfigureAwait(true);
            Show(m);
        }
        catch (OperationCanceledException)
        {
            LoadError = Texts.ErrorMessage(ErrorKind.Timeout);
        }
        catch (ManifestException e)
        {
            LoadError = e.Message;
        }
        finally
        {
            IsLoading = false;
        }
    }

    /// <summary>Builds the tree and the version choices from the manifest and applies the remembered choices.</summary>
    public void Show(Manifest m)
    {
        _bulk = true; // no summaries (or saved settings) until everything is in place
        _manifest = m;
        _root = new NodeViewModel(CatalogTree.Build(m), null, OnNodeChanged);
        OnPropertyChanged(nameof(Roots));

        Versions.Clear();
        var wanted = _settings.Versions?.Where(id => m.Versions.Any(v => v.Id == id)).ToList();
        if (wanted is null or { Count: 0 }) wanted = [m.Versions[0].Id];
        foreach (var v in m.Versions) Versions.Add(new VersionOption(v, OnVersionsChanged) { IsSelected = wanted.Contains(v.Id) });

        if (_settings.Checked is { } keys)
        {
            var byKey = _root.Descendants().ToDictionary(n => n.Node.Key, StringComparer.Ordinal);
            foreach (var k in keys)
                if (byKey.TryGetValue(k, out var n)) n.SetDown(true);
        }
        else
        {
            _root.SetDown(true); // first run: the whole archive, as the console program does
        }
        _root.RecomputeDown();
        _bulk = false;

        UpdateDetails();
        _ = ScanAsync();
    }

    // ------------------------------------------------------------------ choosing

    private IReadOnlyList<string> SelectedVersions => Versions.Where(v => v.IsSelected).Select(v => v.Id).ToList();

    private IEnumerable<CatalogNode> TickedRecordings =>
        _root?.Descendants().Where(n => n.IsRecording && n.IsChecked == true).Select(n => n.Node) ?? [];

    private void OnNodeChanged(NodeViewModel _)
    {
        if (!_bulk) UpdateSummary();
    }

    private void OnVersionsChanged()
    {
        if (_bulk || _root is null) return;
        UpdateDetails();
    }

    partial void OnSearchChanged(string value)
    {
        if (_root is null) return;
        var words = value.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        _root.Filter(words);
        if (words.Length == 0)
            foreach (var n in _root.Descendants()) n.IsExpanded = false;
    }

    partial void OnFolderChanged(string value)
    {
        if (_manifest is not null) _ = ScanAsync();
    }

    [RelayCommand]
    private void SelectAll() => Bulk(r => r.SetDown(true));

    [RelayCommand]
    private void SelectNone() => Bulk(r => r.SetDown(false));

    /// <summary>Ticks exactly the recordings that have a file in the folder, so a download brings them up to date.</summary>
    [RelayCommand]
    private void SelectWhatIsHere() => Bulk(r =>
    {
        foreach (var n in r.Descendants().Where(n => n.IsRecording)) n.SetDown(_present.Contains(n.Node));
    });

    private void Bulk(Action<NodeViewModel> change)
    {
        if (_root is null) return;
        _bulk = true;
        change(_root);
        _root.RecomputeDown();
        _bulk = false;
        UpdateSummary();
    }

    [RelayCommand]
    private async Task BrowseAsync()
    {
        if (PickFolder is null) return;
        var picked = await PickFolder(Folder).ConfigureAwait(true);
        if (!string.IsNullOrWhiteSpace(picked)) Folder = picked;
    }

    [RelayCommand]
    private void OpenFolder()
    {
        var folder = CleanFolder();
        if (folder is not null && Directory.Exists(folder)) ShowFolder?.Invoke(folder);
    }

    private string? CleanFolder()
    {
        if (string.IsNullOrWhiteSpace(Folder)) return null;
        try
        {
            return Folders.CleanFolder(Folder);
        }
        catch (Exception e) when (e is ArgumentException or NotSupportedException or IOException)
        {
            return null;
        }
    }

    // ------------------------------------------------------------------ what is there

    /// <summary>Looks at the download folder (sizes only) and updates the tree's "here" marks and the summary.</summary>
    public async Task ScanAsync()
    {
        var m = _manifest;
        var root = _root?.Node;
        if (m is null || root is null) return;
        var generation = ++_scanGeneration;
        var folder = CleanFolder();
        var (complete, present, free) = await Task.Run(() => Scan(m, root, folder)).ConfigureAwait(true);
        if (generation != _scanGeneration) return; // the folder changed again meanwhile
        _complete = complete;
        _present = present;
        _free = free;
        UpdateDetails();
    }

    private static (HashSet<ManifestFile>, HashSet<CatalogNode>, long?) Scan(Manifest m, CatalogNode root, string? folder)
    {
        var complete = new HashSet<ManifestFile>(ReferenceEqualityComparer.Instance);
        var present = new HashSet<CatalogNode>();
        if (folder is null || !Directory.Exists(folder)) return (complete, present, folder is null ? null : Folders.FreeSpace(folder));
        foreach (var r in root.Recordings())
        {
            foreach (var f in r.Files.Values)
            {
                FileInfo fi;
                try
                {
                    fi = new FileInfo(SafePath.Join(folder, f.Path));
                }
                catch (ArgumentException)
                {
                    continue;
                }
                if (!fi.Exists) continue;
                present.Add(r);
                if (fi.Length == f.Size) complete.Add(f);
            }
        }
        return (complete, present, Folders.FreeSpace(folder));
    }

    // ------------------------------------------------------------------ texts

    /// <summary>Per-node sizes and "here" marks for the chosen versions, then the summary.</summary>
    private void UpdateDetails()
    {
        if (_root is null) return;
        var versions = SelectedVersions;
        Measure(_root, versions);
        UpdateSummary();
    }

    private (int Recordings, long Bytes, int Here) Measure(NodeViewModel n, IReadOnlyList<string> versions)
    {
        if (n.IsRecording)
        {
            var files = versions.Select(v => n.Node.Files.GetValueOrDefault(v)).OfType<ManifestFile>().ToList();
            var bytes = files.Sum(f => f.Size ?? 0);
            n.IsHere = files.Count > 0 && files.All(_complete.Contains);
            n.Detail = files.Count == 0 ? "not in this version" : Texts.Size(bytes);
            n.Here = n.IsHere ? "✓ here" : "";
            return (files.Count > 0 ? 1 : 0, bytes, n.IsHere ? 1 : 0);
        }
        int count = 0, here = 0;
        long total = 0;
        foreach (var c in n.All)
        {
            var (r, b, h) = Measure(c, versions);
            count += r;
            total += b;
            here += h;
        }
        n.Detail = $"{Texts.Count(count, "recording", "recordings")}, {Texts.Size(total)}";
        n.Here = here == 0 ? "" : here == count ? "✓ all here" : string.Create(CultureInfo.InvariantCulture, $"{here:#,0} of {count:#,0} here");
        return (count, total, here);
    }

    private void UpdateSummary()
    {
        if (_manifest is null) return;
        var versions = SelectedVersions;
        var ticked = TickedRecordings.ToList();
        foreach (var v in Versions) v.Size = Texts.Size(ticked.Sum(r => r.Files.GetValueOrDefault(v.Id)?.Size ?? 0));
        var files = ticked.SelectMany(r => versions.Select(v => r.Files.GetValueOrDefault(v))).OfType<ManifestFile>().ToList();
        var total = Selection.Sum(files);
        var here = Selection.Sum(files.Where(_complete.Contains));
        var need = total.Bytes - here.Bytes;
        SelectedText = versions.Count == 0
            ? "Choose at least one version."
            : $"{Texts.Count(total.Files, "file", "files")} chosen, {Texts.Size(total.Bytes)}";
        HereText = here.Files == 0 ? "None of them are in the folder yet." : $"{Texts.Count(here.Files, "file is", "files are")} already in the folder.";
        ToDownloadText = total.Files == 0 ? "" : need == 0 ? "Everything chosen is already here." : $"To download: {Texts.Size(need)}";
        FreeText = _free is { } f ? $"Free space on that drive: {Texts.Size(f)}" : "";
        SpaceWarning = _free is { } free && free < need + SpaceMargin
            ? $"There is not enough free space on that drive: it needs about {Texts.Size(need + SpaceMargin - free)} more. Choose less, or another folder (for example on a USB drive)."
            : null;
        HasSomethingToDownload = total.Files > 0;
        SaveSettings();
    }

    // ------------------------------------------------------------------ downloading

    private bool CanDownload() => HasSomethingToDownload && !IsDownloading;

    [RelayCommand(CanExecute = nameof(CanDownload))]
    private async Task DownloadAsync()
    {
        if (_manifest is null) return;
        ResultText = null;
        var folder = CleanFolder();
        if (folder is null)
        {
            Problem("Please choose a folder to save the shiurim in.");
            return;
        }
        Folder = folder;
        using var log = new FileLog();
        log.Write($"start: ShiurimDownloader {typeof(MainViewModel).Assembly.GetName().Version} on {Environment.OSVersion}");
        if (Folders.Prepare(folder, log) is { } problem)
        {
            Problem(Texts.ErrorMessage(problem) + $"\n\nFolder: {folder}");
            return;
        }
        log.Open(folder);
        log.Write($"folder: {folder}; manifest {_manifestSource}, generated {_manifest.GeneratedAt}");

        var versions = SelectedVersions;
        var files = CatalogTree.Files(_manifest, TickedRecordings, versions);
        IReadOnlyList<PlannedFile> plan;
        try
        {
            plan = LocalFiles.Plan(folder, files);
        }
        catch (ArgumentException e)
        {
            log.Write($"unsafe path in manifest: {e.Message}");
            Problem("The list of shiurim could not be read. Please try again later.");
            return;
        }
        var verified = VerifiedStore.Load(folder);
        var check = LocalFiles.Check(plan, verified);
        var free = Folders.FreeSpace(folder);
        log.Write($"selected {plan.Count} files in versions {string.Join(",", versions)}; total {check.Total.Bytes}, complete {check.Complete.Bytes}, partial {check.PartialBytes}, free {free}");
        if (free is { } f && f < check.BytesToDownload + SpaceMargin)
        {
            Problem($"There is not enough free space on this drive. It needs about {Texts.Size(check.BytesToDownload + SpaceMargin - f)} more.\n" +
                "Free some space, choose less, or choose another folder (for example on a USB drive).");
            return;
        }

        SaveSettings();
        _counters = new RunCounters();
        _toDownload = check.BytesToDownload;
        _planCount = plan.Count;
        _cts = new CancellationTokenSource();
        IsDownloading = true;
        Tick();
        RunResult result;
        try
        {
            var runner = new DownloadRunner(new FileDownloader(_http, verified, log), log);
            var counters = _counters;
            var token = _cts.Token;
            result = await Task.Run(() => runner.RunAsync(plan, Parallel, counters, token)).ConfigureAwait(true);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.Write($"UNEXPECTED: {e}");
            Problem("Something went wrong. Please press Download again." + (log.Path is null ? "" : $"\nDetails for whoever helps you are in {log.Path}"));
            return;
        }
        finally
        {
            verified.Save();
            Tick();
            IsDownloading = false;
            ActiveFiles.Clear();
            _cts.Dispose();
            _cts = null;
        }
        Summarize(result, folder, log.Path);
        await ScanAsync().ConfigureAwait(true);
    }

    [RelayCommand(CanExecute = nameof(IsDownloading))]
    private void Stop() => _cts?.Cancel();

    /// <summary>Stops a running download (the window is closing). Unfinished files stay as .part.</summary>
    public void Cancel() => _cts?.Cancel();

    /// <summary>Refreshes the progress from the download's counters (the window calls this a few times a second).</summary>
    public void Tick()
    {
        if (_counters is null) return;
        var s = _counters.Snapshot();
        ProgressValue = _toDownload > 0 ? Math.Min(100, 100.0 * s.BytesReceived / _toDownload) : _planCount == 0 ? 100 : 100.0 * s.FilesFinished / _planCount;
        var parts = new List<string> { $"{Texts.Size(s.BytesReceived)} of {Texts.Size(_toDownload)}" };
        if (s.BytesPerSecond > 1000) parts.Add($"{Texts.Size((long)s.BytesPerSecond)}/s");
        var left = _toDownload - s.BytesReceived;
        if (s.BytesPerSecond > 1000 && left > 0) parts.Add($"about {Texts.Duration(TimeSpan.FromSeconds(left / s.BytesPerSecond))} left");
        ProgressText = string.Join("  ·  ", parts);
        FilesText = string.Create(CultureInfo.InvariantCulture, $"{s.FilesFinished:#,0} of {_planCount:#,0} files checked or downloaded")
            + (s.FilesFailed > 0 ? $", {Texts.Count(s.FilesFailed, "problem", "problems")}" : "");
        var active = s.Active.Take(Parallel)
            .Select(a => new ActiveFileView(
                Path.GetFileNameWithoutExtension(a.File.FullPath),
                a.Length is > 0 and var len ? 100.0 * a.BytesOnDisk / len : 0,
                a.Status is "downloading" or "" ? "" : a.Status))
            .ToList();
        ActiveFiles.Clear();
        foreach (var a in active) ActiveFiles.Add(a);
    }

    private void Summarize(RunResult r, string folder, string? logPath)
    {
        var have = r.Downloaded + r.AlreadyComplete;
        if (r.AllDone)
        {
            ResultIsProblem = false;
            ResultText = $"All done! {Texts.Count(have, "file is", "files are")} in {folder}.\nTo get new shiurim later, open this program again and press Download.";
            return;
        }
        if (r.Cancelled)
        {
            ResultIsProblem = false;
            ResultText = $"Stopped. {Texts.Count(have, "file is", "files are")} complete; nothing was lost. Press Download to continue where it stopped.";
            return;
        }
        var lines = new List<string> { $"{Texts.Count(have, "file is", "files are")} complete." };
        if (r.Fatal is not null) lines.Add($"The download stopped. {Texts.ErrorMessage(r.Fatal.Kind)}");
        if (r.Failed.Count > 0)
        {
            lines.Add($"{Texts.Count(r.Failed.Count, "file", "files")} could not be downloaded this time.");
            foreach (var kind in r.Failed.Select(x => x.Kind).Distinct()) lines.Add(Texts.ErrorMessage(kind));
        }
        lines.Add("Everything already downloaded is kept. Press Download to finish.");
        if (logPath is not null) lines.Add($"Details are in {logPath}");
        Problem(string.Join("\n", lines));
    }

    private void Problem(string text)
    {
        ResultIsProblem = true;
        ResultText = text;
    }

    // ------------------------------------------------------------------ remembering

    public void SaveSettings()
    {
        if (_root is null) return;
        var keys = new List<string>();
        Collect(_root, keys);
        var next = new AppSettings { Folder = Folder, Versions = SelectedVersions, Checked = keys };
        if (next.Folder == _settings.Folder && Same(next.Versions, _settings.Versions) && Same(next.Checked, _settings.Checked)) return;
        _settings = next;
        _settings.Save(_settingsPath);
    }

    private static bool Same(IReadOnlyList<string>? a, IReadOnlyList<string>? b) => a is not null && b is not null && a.SequenceEqual(b);

    /// <summary>The highest ticked nodes: a fully ticked folder stands for everything in it.</summary>
    private static void Collect(NodeViewModel n, List<string> keys)
    {
        foreach (var c in n.All)
        {
            if (c.IsChecked == true) keys.Add(c.Node.Key);
            else if (c.IsChecked is null) Collect(c, keys);
        }
    }

    public void Dispose()
    {
        _cts?.Dispose();
        _http.Dispose();
    }
}
