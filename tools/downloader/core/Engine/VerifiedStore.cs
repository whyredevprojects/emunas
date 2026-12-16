using System.Text.Json;
using System.Text.Json.Serialization;

namespace Downloads.Engine;

/// <summary>
/// Remembers which files were checked against which MD5 (<c>download-state.json</c> in the download
/// folder), so a rerun can skip a complete file without reading it again, and the final size of files
/// whose size the catalog does not give. Losing it costs only a re-check: files whose size matches are
/// hashed once more, and files of unknown size are fetched again.
/// </summary>
/// <remarks>
/// The file is a JSON object from relative path to a value: the MD5 (32 hex digits) for a checked file,
/// or <c>size:&lt;bytes&gt;</c> for a finished file of unknown size.
/// </remarks>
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
                var read = JsonSerializer.Deserialize(File.ReadAllText(path), StateJson.Default.DictionaryStringString);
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

    /// <summary>The size a file of unknown size had when it was finished, or null.</summary>
    public long? KnownSize(string relativePath)
    {
        lock (_lock)
        {
            return _md5ByPath.TryGetValue(relativePath, out var v) && v.StartsWith(SizePrefix, StringComparison.Ordinal)
                && long.TryParse(v.AsSpan(SizePrefix.Length), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var n)
                ? n
                : null;
        }
    }

    /// <summary>Remembers that a file of unknown size was finished with <paramref name="size"/> bytes.</summary>
    public void MarkComplete(string relativePath, long size) =>
        Set(relativePath, SizePrefix + size.ToString(System.Globalization.CultureInfo.InvariantCulture));

    public void MarkVerified(string relativePath, string md5) => Set(relativePath, md5);

    private const string SizePrefix = "size:";

    private void Set(string relativePath, string value)
    {
        lock (_lock)
        {
            _md5ByPath[relativePath] = value;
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
            File.WriteAllText(tmp, JsonSerializer.Serialize(_md5ByPath, StateJson.Default.DictionaryStringString));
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

[JsonSerializable(typeof(Dictionary<string, string>))]
internal sealed partial class StateJson : JsonSerializerContext;
