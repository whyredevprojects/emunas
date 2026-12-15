using System.Diagnostics;
using Avalonia.Controls;
using Avalonia.Platform.Storage;
using Avalonia.Threading;
using Emunas.Downloader.Gui.ViewModels;

namespace Emunas.Downloader.Gui;

public sealed partial class MainWindow : Window
{
    private readonly DispatcherTimer _timer = new() { Interval = TimeSpan.FromMilliseconds(400) };

    public MainWindow()
    {
        InitializeComponent();
        _timer.Tick += (_, _) => (DataContext as MainViewModel)?.Tick();
    }

    protected override void OnDataContextChanged(EventArgs e)
    {
        base.OnDataContextChanged(e);
        if (DataContext is not MainViewModel vm) return;
        vm.PickFolder = PickFolderAsync;
        vm.ShowFolder = ShowInFileManager;
        vm.PropertyChanged += (_, a) =>
        {
            if (a.PropertyName != nameof(MainViewModel.IsDownloading)) return;
            if (vm.IsDownloading) _timer.Start();
            else _timer.Stop();
        };
    }

    protected override void OnClosing(WindowClosingEventArgs e)
    {
        if (DataContext is MainViewModel vm)
        {
            vm.SaveSettings();
            vm.Cancel(); // unfinished files stay as .part; the next run resumes them
        }
        base.OnClosing(e);
    }

    private async Task<string?> PickFolderAsync(string? current)
    {
        IStorageFolder? start = null;
        if (!string.IsNullOrWhiteSpace(current))
        {
            var existing = current;
            while (!string.IsNullOrEmpty(existing) && !Directory.Exists(existing)) existing = Path.GetDirectoryName(existing);
            if (!string.IsNullOrEmpty(existing)) start = await StorageProvider.TryGetFolderFromPathAsync(existing).ConfigureAwait(true);
        }
        var picked = await StorageProvider.OpenFolderPickerAsync(new FolderPickerOpenOptions
        {
            Title = "Where should the shiurim be saved?",
            AllowMultiple = false,
            SuggestedStartLocation = start,
        }).ConfigureAwait(true);
        return picked.Count > 0 ? picked[0].TryGetLocalPath() : null;
    }

    private static void ShowInFileManager(string folder)
    {
        try
        {
            var opener = OperatingSystem.IsWindows() ? "explorer.exe" : OperatingSystem.IsMacOS() ? "open" : "xdg-open";
            using var _ = Process.Start(new ProcessStartInfo(opener) { ArgumentList = { folder }, UseShellExecute = false });
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            // No file manager to open: nothing to do.
        }
    }
}
