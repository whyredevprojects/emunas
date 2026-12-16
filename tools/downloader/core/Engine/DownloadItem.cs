namespace Downloads.Engine;

/// <summary>
/// One file to download. <see cref="Path"/> is relative to the download folder and <c>/</c>-separated
/// (checked by <see cref="SafePath"/>). <see cref="Size"/> null means the catalog does not know it: the
/// server's Content-Length (or a 206's Content-Range total) decides, and the size of the finished file
/// is remembered in <see cref="VerifiedStore"/>. <see cref="Md5"/> null means the size alone is checked.
/// </summary>
public record DownloadItem(string Url, long? Size, string? Md5, string Path);

public readonly record struct Amount(int Files, long Bytes)
{
    public static Amount operator +(Amount a, Amount b) => new(a.Files + b.Files, a.Bytes + b.Bytes);
}

/// <summary>A file to download and where it goes on disk.</summary>
public sealed record PlannedFile(DownloadItem File, string FullPath)
{
    public string PartPath => FullPath + ".part";
}

/// <summary>What is already in the download folder, from file sizes only (no requests, no hashing).</summary>
/// <param name="Total">All files; bytes counts only files whose size is known (catalog or remembered).</param>
/// <param name="UnknownSize">Files whose size nobody knows yet (not in the catalog, never finished here).</param>
public sealed record LocalCheck(Amount Total, Amount Complete, long PartialBytes, int UnknownSize)
{
    /// <summary>
    /// Bytes still to fetch, which is also the free space the download needs (an outdated file stays
    /// until its new copy is complete, so its old size does not count as free). Leaves out files of
    /// unknown size.
    /// </summary>
    public long BytesToDownload => Total.Bytes - Complete.Bytes - PartialBytes;
}

public static class LocalFiles
{
    /// <summary>Where each item goes inside <paramref name="root"/>. Throws <see cref="ArgumentException"/> on an unsafe path.</summary>
    public static IReadOnlyList<PlannedFile> Plan(string root, IEnumerable<DownloadItem> items) =>
        items.Select(f => new PlannedFile(f, SafePath.Join(root, f.Path))).ToList();

    /// <summary>
    /// Counts what is there by size: a file whose size matches is complete (its MD5 is checked later,
    /// when the download runs); a <c>.part</c> counts as already fetched; a file of the wrong size is
    /// outdated and fetched again. For an item of unknown size, the size remembered in
    /// <paramref name="verified"/> when it was finished is used.
    /// </summary>
    public static LocalCheck Check(IReadOnlyList<PlannedFile> plan, VerifiedStore? verified = null)
    {
        var total = default(Amount);
        var complete = default(Amount);
        long partial = 0;
        var unknown = 0;
        foreach (var p in plan)
        {
            var size = p.File.Size ?? verified?.KnownSize(p.File.Path);
            var final = new FileInfo(p.FullPath);
            if (size is null)
            {
                total += new Amount(1, 0);
                unknown++;
                continue;
            }
            total += new Amount(1, size.Value);
            if (final.Exists && final.Length == size)
            {
                complete += new Amount(1, size.Value);
                continue;
            }
            var part = new FileInfo(p.PartPath);
            if (part.Exists && part.Length <= size) partial += part.Length;
        }
        return new LocalCheck(total, complete, partial, unknown);
    }
}
