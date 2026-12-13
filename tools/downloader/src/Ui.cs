using System.Globalization;
using Spectre.Console;

namespace Emunas.Downloader;

/// <summary>Text, formatting and the console checks the screens share.</summary>
public static class Ui
{
    public const string Dedication = "לעילוי נשמת אשר בן ישראל";

    public static string Size(long bytes) => bytes switch
    {
        >= 1_000_000_000 => string.Create(CultureInfo.InvariantCulture, $"{bytes / 1e9:0.0} GB"),
        >= 1_000_000 => string.Create(CultureInfo.InvariantCulture, $"{bytes / 1e6:0} MB"),
        >= 1_000 => string.Create(CultureInfo.InvariantCulture, $"{bytes / 1e3:0} KB"),
        _ => $"{bytes} bytes",
    };

    public static string Count(int n, string one, string many) =>
        string.Create(CultureInfo.InvariantCulture, $"{n:#,0} {(n == 1 ? one : many)}");

    public static void Welcome()
    {
        AnsiConsole.WriteLine();
        AnsiConsole.Write(new Rule("[bold]Shiurim of Harav Moshe Wolfson zt\"l[/]").RuleStyle("grey").Centered());
        AnsiConsole.WriteLine();
        AnsiConsole.MarkupLine("This program saves the recorded shiurim of the Mashgiach,");
        AnsiConsole.MarkupLine("Harav Moshe Wolfson zt\"l, to your computer as MP3 files.");
        AnsiConsole.WriteLine();
        AnsiConsole.MarkupLine("[bold]How it works:[/] choose what you want and where to save it,");
        AnsiConsole.MarkupLine("and the program downloads it for you.");
        AnsiConsole.WriteLine();
        AnsiConsole.MarkupLine("It is safe to close it at any time. Run it again later and it");
        AnsiConsole.MarkupLine("continues where it stopped, and fetches anything new.");
        var line = DedicationForThisConsole();
        if (line is not null)
        {
            AnsiConsole.WriteLine();
            AnsiConsole.Write(new Markup($"[grey]{Markup.Escape(line)}[/]").Centered());
            AnsiConsole.WriteLine();
        }
        AnsiConsole.WriteLine();
    }

    /// <summary>
    /// The dedication as this console will show it correctly, or null to leave it out. Hebrew needs a
    /// UTF-8 console and a font with Hebrew; it reads right to left only where the terminal reorders it
    /// (macOS Terminal, GNOME Terminal, Konsole). Windows Terminal does not reorder but shows the letters,
    /// so it gets them in visual order; the old Windows console window may lack the glyphs and is skipped.
    /// </summary>
    public static string? DedicationForThisConsole()
    {
        if (!AnsiConsole.Profile.Capabilities.Unicode || Console.OutputEncoding.CodePage != 65001) return null;
        if (Console.IsOutputRedirected) return Dedication;
        Func<string, string?> env = Environment.GetEnvironmentVariable;
        if (OperatingSystem.IsWindows()) return env("WT_SESSION") is not null ? Visual(Dedication) : null;
        if (OperatingSystem.IsMacOS()) return env("TERM_PROGRAM") == "Apple_Terminal" ? Dedication : null;
        if (env("VTE_VERSION") is { } vte && int.TryParse(vte, out var v) && v >= 5800) return Dedication;
        if (env("KONSOLE_VERSION") is not null) return Dedication;
        return null;
    }

    /// <summary>Right-to-left text in left-to-right order, for terminals that do not reorder it (letters and spaces only).</summary>
    public static string Visual(string rtl)
    {
        var chars = rtl.ToCharArray();
        Array.Reverse(chars);
        return new string(chars);
    }

    public static void Problem(string message) =>
        AnsiConsole.Write(new Panel(new Markup($"[bold]{Markup.Escape(message)}[/]")).BorderColor(Color.Red).Header("[red]Problem[/]"));

    /// <summary>The free bytes of the drive holding <paramref name="folder"/>, or null when unknown.</summary>
    public static long? FreeSpace(string folder)
    {
        try
        {
            var full = Path.GetFullPath(folder);
            var cmp = OperatingSystem.IsLinux() ? StringComparison.Ordinal : StringComparison.OrdinalIgnoreCase;
            DriveInfo? best = null;
            foreach (var d in DriveInfo.GetDrives())
            {
                try
                {
                    var root = d.RootDirectory.FullName;
                    if (!d.IsReady || !full.StartsWith(root, cmp)) continue;
                    if (root.Length > 1 && full.Length > root.Length && !Path.EndsInDirectorySeparator(root) && full[root.Length] != Path.DirectorySeparatorChar) continue;
                    if (best is null || root.Length > best.RootDirectory.FullName.Length) best = d;
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException)
                {
                }
            }
            return best?.AvailableFreeSpace;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException)
        {
            return null;
        }
    }

    public static string DefaultFolder()
    {
        var docs = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (!OperatingSystem.IsWindows())
        {
            var unixDocs = Path.Combine(home, "Documents");
            docs = Directory.Exists(unixDocs) ? unixDocs : home;
        }
        if (string.IsNullOrEmpty(docs)) docs = Environment.CurrentDirectory;
        return Path.Combine(docs, "Shiurim - Harav Moshe Wolfson");
    }

    /// <summary>A typed or dragged-in folder: quotes, <c>~</c> and escaped spaces handled; made absolute.</summary>
    public static string CleanFolder(string typed)
    {
        var s = typed.Trim();
        if (s.Length >= 2 && (s[0] == '"' || s[0] == '\'') && s[^1] == s[0]) s = s[1..^1];
        if (!OperatingSystem.IsWindows()) s = s.Replace("\\ ", " ", StringComparison.Ordinal);
        if (s == "~" || s.StartsWith("~/", StringComparison.Ordinal))
            s = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), s.Length > 2 ? s[2..] : "");
        return Path.GetFullPath(s.TrimEnd());
    }

    /// <summary>Creates the folder and checks that a file can be written there. Returns the problem, or null.</summary>
    public static ErrorKind? PrepareFolder(string folder, ILog log)
    {
        try
        {
            Directory.CreateDirectory(folder);
            var probe = Path.Combine(folder, $".write-test-{Environment.ProcessId}");
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            return null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            log.Write($"folder {folder}: {e.GetType().Name}: {e.Message}");
            var kind = Errors.ClassifyLocal(e);
            return kind == ErrorKind.DiskFull ? kind : ErrorKind.NotWritable;
        }
    }
}
