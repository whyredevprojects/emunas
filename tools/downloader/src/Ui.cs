using System.Globalization;
using Downloads.Engine;
using Spectre.Console;

namespace Emunas.Downloader;

/// <summary>Text, formatting and the console checks the screens share.</summary>
public static class Ui
{
    public static void Welcome()
    {
        AnsiConsole.WriteLine();
        AnsiConsole.Write(new Rule($"[bold]{Markup.Escape(Texts.Title)}[/]").RuleStyle("grey").Centered());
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
        if (Console.IsOutputRedirected) return Texts.Dedication;
        Func<string, string?> env = Environment.GetEnvironmentVariable;
        if (OperatingSystem.IsWindows()) return env("WT_SESSION") is not null ? Visual(Texts.Dedication) : null;
        if (OperatingSystem.IsMacOS()) return env("TERM_PROGRAM") == "Apple_Terminal" ? Texts.Dedication : null;
        if (env("VTE_VERSION") is { } vte && int.TryParse(vte, out var v) && v >= 5800) return Texts.Dedication;
        if (env("KONSOLE_VERSION") is not null) return Texts.Dedication;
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
}
