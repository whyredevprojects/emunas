using CommunityToolkit.Mvvm.ComponentModel;

namespace Emunas.Downloader.Gui.ViewModels;

/// <summary>A version of the recordings (Original, Improved by AI), with a tick box.</summary>
public sealed partial class VersionOption(ManifestVersion version, Action changed) : ObservableObject
{
    public string Id => version.Id;
    public string Name => version.Name;
    public string Description => version.Description;

    [ObservableProperty]
    public partial bool IsSelected { get; set; }

    /// <summary>How much the ticked recordings come to in this version.</summary>
    [ObservableProperty]
    public partial string Size { get; set; } = "";

    partial void OnIsSelectedChanged(bool value) => changed();
}

/// <summary>A file being downloaded, as the window lists it.</summary>
public sealed record ActiveFileView(string Name, double Percent, string Status);
