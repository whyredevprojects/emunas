using Avalonia;

namespace Emunas.Downloader.Gui;

internal static class Program
{
    /// <summary>
    /// Opens the window. <c>--manifest &lt;url or file&gt;</c> uses another list of files (testing).
    /// </summary>
    [STAThread]
    public static int Main(string[] args)
    {
        var manifest = Manifest.DefaultUrl;
        for (var i = 0; i < args.Length - 1; i++)
            if (args[i] == "--manifest") manifest = args[i + 1];
        App.ManifestSource = manifest;
        return BuildAvaloniaApp().StartWithClassicDesktopLifetime(args);
    }

    // Also used by the XAML previewer.
    public static AppBuilder BuildAvaloniaApp() => AppBuilder.Configure<App>().UsePlatformDetect().LogToTrace();
}
