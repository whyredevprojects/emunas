using System.Text.Json;

namespace Emunas.Downloader;

/// <summary>
/// Remembers which files were checked against which MD5 (<c>download-state.json</c> in the download
/// folder), so a rerun can skip a complete file without reading it again. Losing it costs only a
/// re-check: files whose size matches are then hashed once more.
/// </summary>
public sealed class VerifiedStore
{
    public const string FileName = "download-state.json";

    private readonly string? _path;
    private readonly Dictionary<string, string> _md5ByPath;
    private readonly object _lock = new();
    private DateTime _lastSave = DateTime.MinValue;
    private bool _dirty;

    private VerifiedStore(string? path, Dictionary<string, string> entries)
    {
        _path = path;
        _md5ByPath = entries;
    }

    /// <summary>In memory only (tests).</summary>
    public static VerifiedStore InMemory() => new(null, new Dictionary<string, string>(StringComparer.Ordinal));

    public static VerifiedStore Load(string root)
    {
        var path = Path.Combine(root, FileName);
        var entries = new Dictionary<string, string>(StringComparer.Ordinal);
        try
        {
            if (File.Exists(path))
            {
                var read = JsonSerializer.Deserialize(File.ReadAllText(path), ManifestJson.Default.DictionaryStringString);
                if (read is not null) entries = new Dictionary<string, string>(read, StringComparer.Ordinal);
            }
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException)
        {
            // A damaged state file only means files get checked again.
        }
        return new VerifiedStore(path, entries);
    }

    public bool IsVerified(string relativePath, string md5)
    {
        lock (_lock) return _md5ByPath.TryGetValue(relativePath, out var known) && known == md5;
    }

    public void MarkVerified(string relativePath, string md5)
    {
        lock (_lock)
        {
            _md5ByPath[relativePath] = md5;
            _dirty = true;
            if (DateTime.UtcNow - _lastSave > TimeSpan.FromSeconds(5)) SaveLocked();
        }
    }

    public void Save()
    {
        lock (_lock) SaveLocked();
    }

    private void SaveLocked()
    {
        if (_path is null || !_dirty) return;
        try
        {
            var tmp = _path + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(_md5ByPath, ManifestJson.Default.DictionaryStringString));
            File.Move(tmp, _path, overwrite: true);
            _dirty = false;
            _lastSave = DateTime.UtcNow;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Not worth stopping a download for; the next save tries again.
        }
    }
}
