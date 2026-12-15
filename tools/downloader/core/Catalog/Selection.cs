using Downloads.Engine;

namespace Emunas.Downloader;

public static class Selection
{
    /// <summary>The files of the chosen collections and versions, in manifest order.</summary>
    public static IReadOnlyList<ManifestFile> Select(Manifest m, IReadOnlyCollection<string> collections, IReadOnlyCollection<string> versions) =>
        m.Files.Where(f => collections.Contains(f.Collection) && versions.Contains(f.Version)).ToList();

    public static Amount Sum(IEnumerable<DownloadItem> files) =>
        files.Aggregate(default(Amount), (a, f) => a + new Amount(1, f.Size ?? 0));

    public static Amount SumOf(Manifest m, string? collection = null, string? version = null) =>
        Sum(m.Files.Where(f => (collection is null || f.Collection == collection) && (version is null || f.Version == version)));
}
