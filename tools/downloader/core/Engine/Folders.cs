namespace Downloads.Engine;

/// <summary>Checks on the download folder.</summary>
public static class Folders
{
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

    /// <summary>The user's Documents folder (home on systems without one).</summary>
    public static string Documents()
    {
        var docs = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (!OperatingSystem.IsWindows())
        {
            var unixDocs = Path.Combine(home, "Documents");
            docs = Directory.Exists(unixDocs) ? unixDocs : home;
        }
        return string.IsNullOrEmpty(docs) ? Environment.CurrentDirectory : docs;
    }

    /// <summary>Creates the folder and checks that a file can be written there. Returns the problem, or null.</summary>
    public static ErrorKind? Prepare(string folder, ILog log)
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
