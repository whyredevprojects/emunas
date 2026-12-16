using Downloads.Engine;
namespace Emunas.Downloader;

/// <summary>Command-line options. With none at all the program runs its step-by-step wizard.</summary>
public sealed record Options
{
    public string Manifest { get; init; } = Emunas.Downloader.Manifest.DefaultUrl;
    /// <summary>Collection ids, or null to ask (or, with --yes, all).</summary>
    public IReadOnlyList<string>? Collections { get; init; }
    /// <summary>Version ids, or null to ask (or, with --yes, the first: Original).</summary>
    public IReadOnlyList<string>? Versions { get; init; }
    public string? Dest { get; init; }
    public bool Yes { get; init; }
    public int Parallel { get; init; } = DefaultParallel;
    public bool Help { get; init; }

    public const int DefaultParallel = 6;
    public const int MaxParallel = 16;

    public const string Usage = """
        Downloads the shiurim of Harav Moshe Wolfson zt"l.

        Run it with no options for step-by-step questions. Options:
          --collections <ids>   Comma-separated collection ids (as in the list), or "all".
          --version <v>         original, improved, or both (or comma-separated version ids).
          --dest <folder>       Where to save the files.
          --yes                 Don't ask anything; start right away (defaults: all collections, original).
          --parallel <n>        Files to download at the same time (1-16, default 6).
          --manifest <url|file> Use another list of files.
          --help                Show this text.
        """;

    /// <summary>Parses arguments. Throws <see cref="ArgumentException"/> with a plain message on bad input.</summary>
    public static Options Parse(IReadOnlyList<string> args)
    {
        var o = new Options();
        for (var i = 0; i < args.Count; i++)
        {
            var arg = args[i];
            string? inline = null;
            var eq = arg.IndexOf('=', StringComparison.Ordinal);
            if (arg.StartsWith("--", StringComparison.Ordinal) && eq > 0)
            {
                inline = arg[(eq + 1)..];
                arg = arg[..eq];
            }
            string Value()
            {
                if (inline is not null) return inline;
                if (i + 1 >= args.Count) throw new ArgumentException($"{arg} needs a value.");
                return args[++i];
            }
            switch (arg)
            {
                case "--collections" or "--collection":
                    o = o with { Collections = List(Value()) };
                    break;
                case "--version" or "--versions":
                    var v = Value().Trim().ToLowerInvariant();
                    o = o with { Versions = v is "both" or "all" ? [] : List(v) };
                    break;
                case "--dest" or "--folder":
                    o = o with { Dest = Value() };
                    break;
                case "--yes" or "-y":
                    o = o with { Yes = true };
                    break;
                case "--parallel":
                    if (!int.TryParse(Value(), out var n) || n < 1 || n > MaxParallel)
                        throw new ArgumentException($"--parallel must be a number from 1 to {MaxParallel}.");
                    o = o with { Parallel = n };
                    break;
                case "--manifest":
                    o = o with { Manifest = Value() };
                    break;
                case "--help" or "-h" or "/?":
                    o = o with { Help = true };
                    break;
                default:
                    throw new ArgumentException($"Unknown option: {args[i]}");
            }
        }
        return o;
    }

    /// <summary>Comma-separated ids; "all" → empty list, which means every one.</summary>
    private static List<string> List(string s)
    {
        var items = s.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(x => x.ToLowerInvariant()).ToList();
        if (items.Count == 0) throw new ArgumentException("An empty list was given.");
        return items.Contains("all") ? [] : items;
    }

    /// <summary>The ids to use from <paramref name="known"/>: empty request → all. Throws on an unknown id.</summary>
    public static IReadOnlyList<string> Resolve(IReadOnlyList<string> requested, IEnumerable<string> known, string what)
    {
        var all = known.ToList();
        if (requested.Count == 0) return all;
        var unknown = requested.Where(r => !all.Contains(r, StringComparer.OrdinalIgnoreCase)).ToList();
        if (unknown.Count > 0)
            throw new ArgumentException($"Unknown {what}: {string.Join(", ", unknown)}. Choose from: {string.Join(", ", all)}.");
        return all.Where(k => requested.Contains(k, StringComparer.OrdinalIgnoreCase)).ToList();
    }
}
