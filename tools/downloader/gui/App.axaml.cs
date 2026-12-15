using Avalonia;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Markup.Xaml;
using Emunas.Downloader.Gui.ViewModels;

namespace Emunas.Downloader.Gui;

public sealed partial class App : Application
{
    /// <summary>Where the list of files comes from (<see cref="Manifest.DefaultUrl"/> unless --manifest).</summary>
    public static string ManifestSource { get; set; } = Manifest.DefaultUrl;

    public override void Initialize() => AvaloniaXamlLoader.Load(this);

    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
        {
            var vm = new MainViewModel(ManifestSource, AppSettings.Load());
            desktop.MainWindow = new MainWindow { DataContext = vm };
            _ = vm.LoadAsync();
        }
        base.OnFrameworkInitializationCompleted();
    }
}
