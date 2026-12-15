using Downloads.Engine;

namespace Emunas.Downloader;

/// <summary>
/// A folder or recording in the archive, as the download folder will hold it, without the version folder:
/// <c>Yiddish Shiurim</c> → <c>Parsha 1 - Bereishis (Yiddish)</c> → <c>01 - 01-01 Breishis.mp3</c>.
/// A recording holds one manifest file per version it exists in.
/// </summary>
public sealed class CatalogNode
{
    private readonly List<CatalogNode> _children = [];
    private readonly Dictionary<string, ManifestFile> _byVersion = new(StringComparer.Ordinal);

    internal CatalogNode(string name, string key, CatalogNode? parent)
    {
        Name = name;
        Key = key;
        Parent = parent;
    }

    /// <summary>The folder or file name.</summary>
    public string Name { get; }
    /// <summary>The path below the version folder, <c>/</c>-separated; empty for the root.</summary>
    public string Key { get; }
    public CatalogNode? Parent { get; }
    public IReadOnlyList<CatalogNode> Children => _children;
    public bool IsRecording => _byVersion.Count > 0;
    /// <summary>This recording's files by version id (empty for a folder).</summary>
    public IReadOnlyDictionary<string, ManifestFile> Files => _byVersion;

    /// <summary>This node and everything under it that is a recording.</summary>
    public IEnumerable<CatalogNode> Recordings()
    {
        if (IsRecording) yield return this;
        foreach (var c in _children)
            foreach (var r in c.Recordings())
                yield return r;
    }

    /// <summary>The manifest files of these versions under this node.</summary>
    public IEnumerable<ManifestFile> FilesOf(IReadOnlyCollection<string> versions) =>
        Recordings().SelectMany(r => versions.Select(v => r._byVersion.GetValueOrDefault(v)).OfType<ManifestFile>());

    internal CatalogNode Child(string name)
    {
        var key = Key.Length == 0 ? name : $"{Key}/{name}";
        // Folders keep the manifest's order; a lookup by name over a few hundred children is cheap enough.
        var existing = _children.Find(c => string.Equals(c.Name, name, StringComparison.OrdinalIgnoreCase));
        if (existing is not null) return existing;
        var node = new CatalogNode(name, key, this);
        _children.Add(node);
        return node;
    }

    internal void Add(ManifestFile f) => _byVersion[f.Version] = f;
}

public static class CatalogTree
{
    /// <summary>
    /// The archive as a tree of folders. Each manifest path is <c>&lt;version folder&gt;/&lt;rest&gt;</c>;
    /// the versions of a recording share the rest (packages/audio README, "Download manifest"), so they
    /// meet in one node.
    /// </summary>
    public static CatalogNode Build(Manifest m)
    {
        var root = new CatalogNode("", "", null);
        foreach (var f in m.Files)
        {
            var segments = f.Path.Split('/');
            var node = root;
            // segments[0] is the version folder.
            for (var i = 1; i < segments.Length; i++) node = node.Child(segments[i]);
            node.Add(f);
        }
        return root;
    }

    /// <summary>Files of <paramref name="versions"/> for the given recordings, in manifest order.</summary>
    public static IReadOnlyList<ManifestFile> Files(Manifest m, IEnumerable<CatalogNode> recordings, IReadOnlyCollection<string> versions)
    {
        var wanted = new HashSet<ManifestFile>(ReferenceEqualityComparer.Instance);
        foreach (var r in recordings)
            foreach (var v in versions)
                if (r.Files.TryGetValue(v, out var f)) wanted.Add(f);
        return m.Files.Where(wanted.Contains).ToList();
    }

    /// <summary>Plans these files under <paramref name="root"/>.</summary>
    public static IReadOnlyList<PlannedFile> Plan(string root, IEnumerable<ManifestFile> files) => LocalFiles.Plan(root, files);
}
