using System.Globalization;
using Downloads.Engine;

namespace Emunas.Downloader;

/// <summary>Words and numbers as people see them, shared by the console and the window.</summary>
public static class Texts
{
    public const string Title = "Shiurim of Harav Moshe Wolfson zt\"l";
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

    /// <summary>Hours and minutes, or minutes and seconds under an hour.</summary>
    public static string Duration(TimeSpan t) => t.TotalHours >= 1
        ? string.Create(CultureInfo.InvariantCulture, $"{(int)t.TotalHours} h {t.Minutes:00} min")
        : string.Create(CultureInfo.InvariantCulture, $"{t.Minutes} min {t.Seconds:00} s");

    /// <summary><c>Documents/Shiurim - Harav Moshe Wolfson</c>.</summary>
    public static string DefaultFolder() => Path.Combine(Folders.Documents(), "Shiurim - Harav Moshe Wolfson");

    /// <summary>What to tell people, in plain words.</summary>
    public static string ErrorMessage(ErrorKind kind) => kind switch
    {
        ErrorKind.NoInternet => "The program could not reach the internet. Please check that this computer is online, then try again.",
        ErrorKind.Network => "The internet connection was interrupted. Start the download again to continue.",
        ErrorKind.Timeout => "The connection is very slow or stopped responding. Start the download again to continue.",
        ErrorKind.ServerBusy => "The server is busy right now. Please wait a few minutes and try again.",
        ErrorKind.NotFound => "Some files are not on the server right now. Please try again another day.",
        ErrorKind.Changed => "Some files were updated on the server. Please try again later.",
        ErrorKind.Corrupt => "Some files arrived damaged. Start the download again to fetch them again.",
        ErrorKind.DiskFull => "The disk is full. Free some space (or choose another folder, for example on a USB drive), then try again.",
        ErrorKind.NotWritable => "The program is not allowed to save files in that folder. Please choose another folder, for example in Documents.",
        _ => "Something went wrong. Start the download again to continue.",
    };
}
