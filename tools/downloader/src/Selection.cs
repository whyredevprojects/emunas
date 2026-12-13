namespace Emunas.Downloader;

public readonly record struct Amount(int Files, long Bytes)
{
    public static Amount operator +(Amount a, Amount b) => new(a.Files + b.Files, a.Bytes + b.Bytes);
}

/// <summary>A selected manifest file and where it goes on disk.</summary>
public sealed record PlannedFile(ManifestFile File, string FullPath)
{
    public string PartPath => FullPath + ".part";
}

/// <summary>What is already in the download folder, from file sizes only (no requests, no hashing).</summary>
public sealed record LocalCheck(Amount Total, Amount Complete, long PartialBytes)
{
    /// <summary>
    /// Bytes still to fetch, which is also the free space the download needs (an outdated file stays
    /// until its new copy is complete, so its old size does not count as free).
    /// </summary>
    public long BytesToDownload => Total.Bytes - Complete.Bytes - PartialBytes;
}

public static class Selection
{
    /// <summary>The files of the chosen collections and versions, in manifest order.</summary>
    public static IReadOnlyList<ManifestFile> Select(Manifest m, IReadOnlyCollection<string> collections, IReadOnlyCollection<string> versions) =>
        m.Files.Where(f => collections.Contains(f.Collection) && versions.Contains(f.Version)).ToList();

    public static Amount Sum(IEnumerable<ManifestFile> files) =>
        files.Aggregate(default(Amount), (a, f) => a + new Amount(1, f.Size));

    public static Amount SumOf(Manifest m, string? collection = null, string? version = null) =>
        Sum(m.Files.Where(f => (collection is null || f.Collection == collection) && (version is null || f.Version == version)));

    public static IReadOnlyList<PlannedFile> Plan(string root, IEnumerable<ManifestFile> files) =>
        files.Select(f => new PlannedFile(f, SafePath.Join(root, f.Path))).ToList();

    /// <summary>
    /// Counts what is there by size: a file whose size matches is complete (its MD5 is checked later,
    /// when the download runs); a <c>.part</c> counts as already fetched; a file of the wrong size is
    /// outdated and fetched again.
    /// </summary>
    public static LocalCheck Check(IReadOnlyList<PlannedFile> plan)
    {
        var total = default(Amount);
        var complete = default(Amount);
        long partial = 0;
        foreach (var p in plan)
        {
            total += new Amount(1, p.File.Size);
            var final = new FileInfo(p.FullPath);
            if (final.Exists && final.Length == p.File.Size)
            {
                complete += new Amount(1, p.File.Size);
                continue;
            }
            var part = new FileInfo(p.PartPath);
            if (part.Exists && part.Length <= p.File.Size) partial += part.Length;
        }
        return new LocalCheck(total, complete, partial);
    }
}
