using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Downloads.Engine;

namespace Emunas.Downloader;

/// <summary>
/// One downloadable file (packages/audio/src/download-manifest.ts, ManifestFile). The manifest always
/// gives the size; it is nullable only because <see cref="DownloadItem"/> allows catalogs without one.
/// <see cref="DownloadItem.Path"/> starts with the version's folder: <c>Original/Yiddish Shiurim/Album/01 - A.mp3</c>.
/// </summary>
public sealed record ManifestFile(string Url, long? Size, string? Md5, string Collection, string Version, string Path)
    : DownloadItem(Url, Size, Md5, Path);

public sealed record ManifestCollection(string Id, string Name, string Language);

public sealed record ManifestVersion(string Id, string Name, string Description);

/// <summary>The archive's list of files, as published at <see cref="Manifest.DefaultUrl"/>.</summary>
public sealed record Manifest(
    int SchemaVersion,
    string? GeneratedAt,
    IReadOnlyList<ManifestCollection> Collections,
    IReadOnlyList<ManifestVersion> Versions,
    IReadOnlyList<ManifestFile> Files)
{
    /// <summary>The only address built into the program; everything else comes from the manifest.</summary>
    public const string DefaultUrl = "https://media.emunas.com/downloads/manifest.json";

    /// <summary>The manifest format this program reads.</summary>
    public const int SupportedSchemaVersion = 1;
}

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, ReadCommentHandling = JsonCommentHandling.Skip)]
[JsonSerializable(typeof(Manifest))]
internal sealed partial class ManifestJson : JsonSerializerContext;

/// <summary>A manifest that cannot be used. <see cref="Exception.Message"/> is for people; Detail is for the log.</summary>
public sealed class ManifestException(string message, string detail, Exception? inner = null) : Exception(message, inner)
{
    public string Detail { get; } = detail;
}

public static partial class ManifestParser
{
    private const string Unreadable = "The list of shiurim could not be read. Please try again later.";

    [GeneratedRegex("^[0-9a-f]{32}$")]
    private static partial Regex Md5Pattern();

    /// <summary>Parses and checks a manifest. Throws <see cref="ManifestException"/> on anything unusable.</summary>
    public static Manifest Parse(string json)
    {
        Manifest? m;
        try
        {
            m = JsonSerializer.Deserialize(json, ManifestJson.Default.Manifest);
        }
        catch (JsonException e)
        {
            throw new ManifestException(Unreadable, $"manifest is not valid JSON: {e.Message}", e);
        }
        if (m is null) throw new ManifestException(Unreadable, "manifest is empty");
        if (m.SchemaVersion > Manifest.SupportedSchemaVersion)
        {
            throw new ManifestException(
                "This copy of the program is too old for the current archive. Please download the newest version of the program and run that instead.",
                $"manifest schemaVersion {m.SchemaVersion}, this program reads {Manifest.SupportedSchemaVersion}");
        }
        if (m.SchemaVersion != Manifest.SupportedSchemaVersion)
            throw new ManifestException(Unreadable, $"manifest schemaVersion {m.SchemaVersion} is not supported");
        if (m.Collections is null || m.Versions is null || m.Files is null)
            throw new ManifestException(Unreadable, "manifest lacks collections, versions or files");

        var collections = new HashSet<string>(StringComparer.Ordinal);
        foreach (var c in m.Collections)
        {
            if (c is null || string.IsNullOrWhiteSpace(c.Id) || string.IsNullOrWhiteSpace(c.Name) || !collections.Add(c.Id))
                throw new ManifestException(Unreadable, "manifest has a bad or repeated collection");
        }
        var versions = new HashSet<string>(StringComparer.Ordinal);
        foreach (var v in m.Versions)
        {
            if (v is null || string.IsNullOrWhiteSpace(v.Id) || string.IsNullOrWhiteSpace(v.Name) || !versions.Add(v.Id))
                throw new ManifestException(Unreadable, "manifest has a bad or repeated version");
        }

        var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < m.Files.Count; i++)
        {
            var f = m.Files[i];
            var problem = f is null ? "missing" : FileProblem(f, collections, versions);
            if (problem is null && !paths.Add(f!.Path)) problem = "repeated path";
            if (problem is not null) throw new ManifestException(Unreadable, $"manifest file #{i} ({f?.Path}): {problem}");
        }
        return m with { Versions = m.Versions.Select(v => v with { Description = v.Description ?? "" }).ToList() };
    }

    private static string? FileProblem(ManifestFile f, HashSet<string> collections, HashSet<string> versions)
    {
        if (!Uri.TryCreate(f.Url, UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
            return "bad url";
        if (f.Size is not > 0) return "bad size";
        if (f.Md5 is not null && !Md5Pattern().IsMatch(f.Md5)) return "bad md5";
        if (f.Collection is null || !collections.Contains(f.Collection)) return "unknown collection";
        if (f.Version is null || !versions.Contains(f.Version)) return "unknown version";
        return SafePath.Problem(f.Path);
    }

    /// <summary>Reads the manifest from a local file or downloads it, retrying a few times.</summary>
    public static async Task<Manifest> LoadAsync(string source, HttpClient http, Func<TimeSpan, CancellationToken, Task> delay, CancellationToken ct)
    {
        if (!Uri.TryCreate(source, UriKind.Absolute, out var uri) || uri.IsFile)
        {
            var path = uri?.IsFile == true ? uri.LocalPath : source;
            try
            {
                return Parse(await File.ReadAllTextAsync(path, ct).ConfigureAwait(false));
            }
            catch (IOException e)
            {
                throw new ManifestException($"The list of shiurim could not be opened: {path}", e.Message, e);
            }
        }

        for (var attempt = 1; ; attempt++)
        {
            try
            {
                using var res = await http.GetAsync(uri, ct).ConfigureAwait(false);
                if (res.IsSuccessStatusCode) return Parse(await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false));
                var kind = Errors.FromStatus(res.StatusCode);
                if (!Errors.IsRetryable(kind) || attempt >= 4)
                    throw new ManifestException(Texts.ErrorMessage(kind), $"GET {uri} → HTTP {(int)res.StatusCode}");
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                if (attempt >= 4)
                {
                    // Not even the small list came through: for people, that is "no internet".
                    var kind = Errors.Classify(e) is ErrorKind.Network ? ErrorKind.NoInternet : Errors.Classify(e);
                    throw new ManifestException(Texts.ErrorMessage(kind), $"GET {uri}: {e.GetType().Name}: {e.Message}", e);
                }
            }
            await delay(TimeSpan.FromSeconds(2 * attempt), ct).ConfigureAwait(false);
        }
    }
}
