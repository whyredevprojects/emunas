using System.Text.Json;
using System.Text.Json.Serialization;

namespace Emunas.Downloader.Gui;

/// <summary>
/// What the window remembers between runs (<c>settings.json</c> in the user's app-data folder, under
/// <c>Shiurim Downloader</c>): the folder, the versions and what was ticked. A missing or damaged file
/// means the defaults.
/// </summary>
public sealed record AppSettings
{
    public string? Folder { get; init; }
    public IReadOnlyList<string>? Versions { get; init; }
    /// <summary>Ticked folders and recordings, by <see cref="CatalogNode.Key"/>, highest level only.</summary>
    public IReadOnlyList<string>? Checked { get; init; }

    private static string FilePath =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData, Environment.SpecialFolderOption.Create), "Shiurim Downloader", "settings.json");

    public static AppSettings Load(string? path = null)
    {
        try
        {
            var p = path ?? FilePath;
            if (!File.Exists(p)) return new AppSettings();
            return JsonSerializer.Deserialize(File.ReadAllText(p), SettingsJson.Default.AppSettings) ?? new AppSettings();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException)
        {
            return new AppSettings();
        }
    }

    public void Save(string? path = null)
    {
        try
        {
            var p = path ?? FilePath;
            Directory.CreateDirectory(Path.GetDirectoryName(p)!);
            File.WriteAllText(p, JsonSerializer.Serialize(this, SettingsJson.Default.AppSettings));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Not remembering the choices is no reason to bother anyone.
        }
    }
}

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase, WriteIndented = true)]
[JsonSerializable(typeof(AppSettings))]
internal sealed partial class SettingsJson : JsonSerializerContext;
