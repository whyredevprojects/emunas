using System.Buffers;

namespace Emunas.Downloader;

/// <summary>
/// Joins a manifest path to the download folder, and refuses anything that could land outside it
/// (<c>..</c>, absolute paths, drive letters) or that Windows, macOS or FAT32 cannot store.
/// </summary>
public static class SafePath
{
    private static readonly SearchValues<char> Forbidden = SearchValues.Create("<>:\"\\|?*");

    /// <summary>Why a manifest path is unsafe, or null when it is fine.</summary>
    public static string? Problem(string? relative)
    {
        if (string.IsNullOrEmpty(relative)) return "empty path";
        if (relative.StartsWith('/')) return "absolute path";
        foreach (var segment in relative.Split('/'))
        {
            if (segment.Length == 0) return "empty segment";
            if (segment is "." or "..") return "relative segment";
            if (segment.AsSpan().ContainsAny(Forbidden) || segment.Any(char.IsControl)) return "forbidden character";
            if (segment.EndsWith('.') || segment.EndsWith(' ') || segment.StartsWith(' ')) return "leading or trailing dot or space";
            if (segment.Length > 255) return "segment too long";
        }
        return null;
    }

    /// <summary>The full local path of <paramref name="relative"/> inside <paramref name="root"/>. Throws when unsafe.</summary>
    public static string Join(string root, string relative)
    {
        var problem = Problem(relative);
        if (problem is not null) throw new ArgumentException($"Unsafe path ({problem}): {relative}", nameof(relative));
        var fullRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        var full = Path.GetFullPath(Path.Combine([fullRoot, .. relative.Split('/')]));
        var prefix = Path.EndsInDirectorySeparator(fullRoot) ? fullRoot : fullRoot + Path.DirectorySeparatorChar;
        if (!full.StartsWith(prefix, StringComparison.Ordinal))
            throw new ArgumentException($"Path leaves the download folder: {relative}", nameof(relative));
        return full;
    }
}
