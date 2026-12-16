using System.Collections.ObjectModel;
using CommunityToolkit.Mvvm.ComponentModel;

namespace Emunas.Downloader.Gui.ViewModels;

/// <summary>
/// A folder or recording in the tree, with a tick box. Ticking a folder ticks everything in it; a
/// folder with some of its contents ticked shows a partial tick.
/// </summary>
public sealed partial class NodeViewModel : ObservableObject
{
    private readonly Action<NodeViewModel> _changed;
    private bool? _isChecked = false;

    public NodeViewModel(CatalogNode node, NodeViewModel? parent, Action<NodeViewModel> changed)
    {
        Node = node;
        Parent = parent;
        _changed = changed;
        All = node.Children.Select(c => new NodeViewModel(c, this, changed)).ToList();
        Children = new ObservableCollection<NodeViewModel>(All);
    }

    public CatalogNode Node { get; }
    public NodeViewModel? Parent { get; }
    public string Name => Node.Name;
    public bool IsRecording => Node.IsRecording;
    /// <summary>All children, whatever the search shows.</summary>
    public IReadOnlyList<NodeViewModel> All { get; }
    /// <summary>The children the search shows.</summary>
    public ObservableCollection<NodeViewModel> Children { get; }

    [ObservableProperty]
    public partial bool IsExpanded { get; set; }

    /// <summary>How many recordings and how much they come to, in the chosen versions.</summary>
    [ObservableProperty]
    public partial string Detail { get; set; } = "";

    /// <summary>How much of it is already in the download folder ("all here", "3 of 10 here").</summary>
    [ObservableProperty]
    public partial string Here { get; set; } = "";

    /// <summary>For a recording: every chosen version is complete in the download folder.</summary>
    public bool IsHere { get; set; }

    /// <summary>
    /// Ticked, not ticked, or (folders only) partly ticked. Clicking a partly ticked folder ticks all of it.
    /// </summary>
    public bool? IsChecked
    {
        get => _isChecked;
        set
        {
            var target = value ?? false;
            if (value is false && _isChecked is null) target = true;
            if (_isChecked == target && All.All(c => c.IsChecked == target)) return;
            SetDown(target);
            Parent?.RecomputeUp();
            _changed(this);
        }
    }

    /// <summary>Ticks or clears this node and everything under it, without telling the window (for bulk changes).</summary>
    public void SetDown(bool value)
    {
        foreach (var c in All) c.SetDown(value);
        Set(value);
    }

    /// <summary>Works out a folder's tick from its children, then its parent's.</summary>
    public void RecomputeUp()
    {
        Set(FromChildren());
        Parent?.RecomputeUp();
    }

    /// <summary>Works out every folder's tick from the recordings under it (after bulk changes).</summary>
    public void RecomputeDown()
    {
        if (All.Count == 0) return;
        foreach (var c in All) c.RecomputeDown();
        Set(FromChildren());
    }

    private bool? FromChildren()
    {
        if (All.Count == 0) return _isChecked;
        var on = All.Count(c => c.IsChecked == true);
        return on == All.Count ? true : on == 0 && All.All(c => c.IsChecked == false) ? false : null;
    }

    private void Set(bool? value)
    {
        if (_isChecked == value) return;
        _isChecked = value;
        OnPropertyChanged(nameof(IsChecked));
    }

    /// <summary>This node and everything under it.</summary>
    public IEnumerable<NodeViewModel> Descendants()
    {
        yield return this;
        foreach (var c in All)
            foreach (var d in c.Descendants())
                yield return d;
    }

    /// <summary>
    /// Shows only what matches <paramref name="words"/>: every word somewhere in the path (so
    /// "yiddish bereishis" finds the Bereishis folder of the Yiddish shiurim). Folders with a match
    /// inside open. Returns whether this node is shown.
    /// </summary>
    public bool Filter(IReadOnlyList<string> words)
    {
        var self = words.All(w => Node.Key.Contains(w, StringComparison.OrdinalIgnoreCase));
        var shown = All.Where(c => c.Filter(words)).ToList();
        if (!shown.SequenceEqual(Children))
        {
            Children.Clear();
            foreach (var c in shown) Children.Add(c);
        }
        if (words.Count > 0) IsExpanded = !self && shown.Count > 0;
        return self || shown.Count > 0;
    }
}
