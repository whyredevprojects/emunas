using System.Net;
using System.Net.Sockets;

namespace Emunas.Downloader;

public enum ErrorKind
{
    NoInternet,
    Network,
    Timeout,
    ServerBusy,
    NotFound,
    /// <summary>The server's file is not the one in the manifest (other size or MD5).</summary>
    Changed,
    Corrupt,
    DiskFull,
    NotWritable,
    /// <summary>Stopped by the person (Ctrl+C) or because another file hit a fatal error.</summary>
    Stopped,
    Other,
}

/// <summary>A failed download, with a kind that decides retrying and the message people see.</summary>
public sealed class DownloadException(ErrorKind kind, string detail, Exception? inner = null) : Exception(detail, inner)
{
    public ErrorKind Kind { get; } = kind;

    /// <summary>Disk full or folder not writable: stop everything, retrying won't help.</summary>
    public bool IsFatal => Kind is ErrorKind.DiskFull or ErrorKind.NotWritable;
}

public static class Errors
{
    public static bool IsRetryable(ErrorKind kind) =>
        kind is ErrorKind.NoInternet or ErrorKind.Network or ErrorKind.Timeout or ErrorKind.ServerBusy or ErrorKind.Corrupt;

    public static ErrorKind FromStatus(HttpStatusCode status) => (int)status switch
    {
        404 or 410 or 403 => ErrorKind.NotFound,
        408 => ErrorKind.Timeout,
        429 or >= 500 => ErrorKind.ServerBusy,
        _ => ErrorKind.Other,
    };

    /// <summary>The kind of a network exception (not file errors; see <see cref="ClassifyLocal"/>).</summary>
    public static ErrorKind Classify(Exception e)
    {
        switch (e)
        {
            case DownloadException d:
                return d.Kind;
            case TimeoutException or TaskCanceledException or OperationCanceledException:
                return ErrorKind.Timeout;
            case HttpRequestException h:
                if (h.HttpRequestError is HttpRequestError.NameResolutionError) return ErrorKind.NoInternet;
                if (h.InnerException is SocketException s && s.SocketErrorCode is SocketError.HostNotFound
                        or SocketError.NetworkUnreachable or SocketError.NetworkDown or SocketError.HostUnreachable
                        or SocketError.TryAgain or SocketError.NoData)
                    return ErrorKind.NoInternet;
                if (h.StatusCode is { } code) return FromStatus(code);
                return ErrorKind.Network;
            case IOException or SocketException:
                return ErrorKind.Network;
            default:
                return ErrorKind.Other;
        }
    }

    /// <summary>The kind of an error writing to the download folder.</summary>
    public static ErrorKind ClassifyLocal(Exception e)
    {
        if (e is UnauthorizedAccessException) return ErrorKind.NotWritable;
        if (e is IOException io)
        {
            var hr = io.HResult;
            var code = hr & 0xFFFF;
            // Windows ERROR_DISK_FULL (112), ERROR_HANDLE_DISK_FULL (39); Unix ENOSPC (28), EDQUOT (122 Linux, 69 macOS).
            if ((hr & unchecked((int)0xFFFF0000)) == unchecked((int)0x80070000) && code is 112 or 39) return ErrorKind.DiskFull;
            if (hr is 28 or 122 || (OperatingSystem.IsMacOS() && hr == 69)) return ErrorKind.DiskFull;
            if (io.Message.Contains("No space left", StringComparison.OrdinalIgnoreCase)
                || io.Message.Contains("not enough space", StringComparison.OrdinalIgnoreCase)
                || io.Message.Contains("disk full", StringComparison.OrdinalIgnoreCase))
                return ErrorKind.DiskFull;
            // Windows ERROR_ACCESS_DENIED (5), ERROR_WRITE_PROTECT (19); Unix EACCES (13), EROFS (30), EPERM (1).
            if ((hr & unchecked((int)0xFFFF0000)) == unchecked((int)0x80070000) && code is 5 or 19) return ErrorKind.NotWritable;
            if (hr is 13 or 30 or 1 || io.Message.Contains("Read-only file system", StringComparison.OrdinalIgnoreCase))
                return ErrorKind.NotWritable;
        }
        return ErrorKind.Other;
    }

    /// <summary>What to tell people, in plain words.</summary>
    public static string Message(ErrorKind kind) => kind switch
    {
        ErrorKind.NoInternet => "The program could not reach the internet. Please check that this computer is online, then run the program again.",
        ErrorKind.Network => "The internet connection was interrupted. Run the program again to continue.",
        ErrorKind.Timeout => "The connection is very slow or stopped responding. Run the program again to continue.",
        ErrorKind.ServerBusy => "The server is busy right now. Please wait a few minutes and run the program again.",
        ErrorKind.NotFound => "Some files are not on the server right now. Please try again another day.",
        ErrorKind.Changed => "Some files were updated on the server. Please try again later.",
        ErrorKind.Corrupt => "Some files arrived damaged. Run the program again to fetch them again.",
        ErrorKind.DiskFull => "The disk is full. Free some space (or choose another folder, for example on a USB drive), then run the program again.",
        ErrorKind.NotWritable => "The program is not allowed to save files in that folder. Please choose another folder, for example in Documents.",
        _ => "Something went wrong. Run the program again to continue.",
    };
}
