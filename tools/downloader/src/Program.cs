using System.Net;
using System.Text;
using Spectre.Console;

namespace Emunas.Downloader;

public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        if (OperatingSystem.IsWindows())
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            Console.InputEncoding = new UTF8Encoding(false);
        }

        // Redirected output (a log, a pipe) has no window width; Spectre would squeeze everything into nothing.
        if (Console.IsOutputRedirected) AnsiConsole.Profile.Width = 100;

        Options options;
        try
        {
            options = Options.Parse(args);
        }
        catch (ArgumentException e)
        {
            Console.Error.WriteLine(e.Message);
            Console.Error.WriteLine();
            Console.Error.WriteLine(Options.Usage);
            return 2;
        }
        if (options.Help)
        {
            Console.WriteLine(Options.Usage);
            return 0;
        }

        // Questions unless --yes; and a pause at the end so a double-clicked window stays open.
        var ask = !options.Yes && !Console.IsInputRedirected;
        using var log = new FileLog();
        using var cancel = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) =>
        {
            if (cancel.IsCancellationRequested) return; // a second Ctrl+C ends the program at once
            e.Cancel = true;
            cancel.Cancel();
        };

        int code;
        try
        {
            code = await new App(options, ask, log).RunAsync(cancel.Token);
        }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested)
        {
            AnsiConsole.MarkupLine("[yellow]Stopped.[/] Nothing was lost. Run the program again to continue.");
            code = 130;
        }
        catch (Exception e)
        {
            log.Write($"UNEXPECTED: {e}");
            AnsiConsole.WriteLine();
            Ui.Problem("Something went wrong. Please run the program again." +
                (log.Path is null ? "" : $"\nDetails for whoever helps you are in {log.Path}"));
            code = 1;
        }

        if (ask)
        {
            AnsiConsole.WriteLine();
            AnsiConsole.Markup("[grey]Press Enter to close.[/]");
            try
            {
                Console.ReadLine();
            }
            catch (IOException)
            {
            }
        }
        return code;
    }
}

/// <summary>The steps: welcome, what, which version, where, confirm, download, summary.</summary>
internal sealed class App(Options options, bool ask, FileLog log)
{
    private const long SpaceMargin = 200_000_000;

    public async Task<int> RunAsync(CancellationToken ct)
    {
        log.Write($"start: EmunasDownloader {typeof(App).Assembly.GetName().Version} on {Environment.OSVersion}, args: {string.Join(' ', Environment.GetCommandLineArgs().Skip(1))}");
        if (ask) Ui.Welcome();
        else AnsiConsole.MarkupLine("[bold]Shiurim of Harav Moshe Wolfson zt\"l[/]: downloader");

        using var http = CreateHttpClient(options.Parallel);

        Manifest manifest;
        try
        {
            manifest = await AnsiConsole.Status().StartAsync("Getting the list of shiurim…",
                _ => ManifestParser.LoadAsync(options.Manifest, http, Task.Delay, ct));
        }
        catch (ManifestException e)
        {
            log.Write($"manifest {options.Manifest}: {e.Detail}");
            Ui.Problem(e.Message);
            return 1;
        }
        log.Write($"manifest {options.Manifest}: {manifest.Files.Count} files, generated {manifest.GeneratedAt}");

        IReadOnlyList<string> collections, versions;
        try
        {
            collections = options.Collections is { } c
                ? Options.Resolve(c, manifest.Collections.Select(x => x.Id), "collection")
                : ask ? AskCollections(manifest) : manifest.Collections.Select(x => x.Id).ToList();
            versions = options.Versions is { } v
                ? Options.Resolve(v, manifest.Versions.Select(x => x.Id), "version")
                : ask ? AskVersions(manifest, collections) : [manifest.Versions[0].Id];
        }
        catch (ArgumentException e)
        {
            Ui.Problem(e.Message);
            return 2;
        }
        var selected = Selection.Select(manifest, collections, versions);
        log.Write($"selected: collections {string.Join(",", collections)}; versions {string.Join(",", versions)}; {selected.Count} files");

        // Folder, then the space check; not enough space → choose another folder or stop.
        var typed = options.Dest;
        while (true)
        {
            var folder = typed is not null ? Ui.CleanFolder(typed) : ask ? AskFolder() : Ui.DefaultFolder();
            typed = null;
            var problem = Ui.PrepareFolder(folder, log);
            if (problem is not null)
            {
                Ui.Problem(Errors.Message(problem.Value) + $"\n\nFolder: {folder}");
                if (ask && AskRetryFolder()) continue;
                return 1;
            }
            log.Open(folder);
            log.Write($"folder: {folder}");

            IReadOnlyList<PlannedFile> plan;
            try
            {
                plan = Selection.Plan(folder, selected);
            }
            catch (ArgumentException e)
            {
                log.Write($"unsafe path in manifest: {e.Message}");
                Ui.Problem("The list of shiurim could not be read. Please try again later.");
                return 1;
            }
            var check = Selection.Check(plan);
            var free = Ui.FreeSpace(folder);
            ShowSummary(manifest, collections, versions, folder, check, free);
            log.Write($"total {check.Total.Bytes}, complete {check.Complete.Bytes}, partial {check.PartialBytes}, free {free}");

            if (free is { } f && f < check.BytesToDownload + SpaceMargin)
            {
                Ui.Problem($"There is not enough free space on this drive. It needs about {Ui.Size(check.BytesToDownload + SpaceMargin - f)} more.\n" +
                    "Free some space, choose fewer collections, or choose another folder (for example on a USB drive).");
                if (ask && AskRetryFolder()) continue;
                return 1;
            }
            if (ask && !AnsiConsole.Confirm("Start downloading?", defaultValue: true))
            {
                AnsiConsole.MarkupLine("Nothing was downloaded.");
                return 0;
            }
            return await DownloadAsync(http, folder, plan, check, ct);
        }
    }

    private async Task<int> DownloadAsync(HttpClient http, string folder, IReadOnlyList<PlannedFile> plan, LocalCheck check, CancellationToken ct)
    {
        var verified = VerifiedStore.Load(folder);
        var runner = new DownloadRunner(new FileDownloader(http, verified, log), log);
        AnsiConsole.WriteLine();
        AnsiConsole.MarkupLine("[grey]Downloading. You can close this window at any time;[/]");
        AnsiConsole.MarkupLine("[grey]run the program again to continue.[/]");
        RunResult result;
        try
        {
            if (AnsiConsole.Profile.Capabilities.Interactive)
            {
                result = await AnsiConsole.Progress()
                    .AutoClear(false)
                    .HideCompleted(true)
                    .Columns(new TaskDescriptionColumn { Alignment = Justify.Left }, new ProgressBarColumn { Width = 16 }, new PercentageColumn(),
                        new TransferSpeedColumn(), new RemainingTimeColumn())
                    .StartAsync(ctx => runner.RunAsync(plan, options.Parallel, new LiveProgress(ctx, check.BytesToDownload, plan.Count), ct));
            }
            else
            {
                result = await runner.RunAsync(plan, options.Parallel, new PlainProgress(check.BytesToDownload, plan.Count), ct);
            }
        }
        finally
        {
            verified.Save();
        }
        return Summarize(result, folder);
    }

    private int Summarize(RunResult r, string folder)
    {
        AnsiConsole.WriteLine();
        var have = r.Downloaded + r.AlreadyComplete;
        if (r.AllDone)
        {
            AnsiConsole.Write(new Panel(new Markup(
                    $"[bold green]All done![/] {Ui.Count(have, "recording is", "recordings are")} in:\n{Markup.Escape(folder)}\n\n" +
                    "To get new shiurim later, just run this program again."))
                .BorderColor(Color.Green));
            return 0;
        }
        if (r.Cancelled)
        {
            AnsiConsole.MarkupLine($"[yellow]Stopped.[/] {Ui.Count(have, "recording is", "recordings are")} complete; nothing was lost.");
            AnsiConsole.MarkupLine("Run the program again to continue where it stopped.");
            return 130;
        }
        var lines = new List<string> { $"{Ui.Count(have, "recording is", "recordings are")} complete in:\n{Markup.Escape(folder)}" };
        if (r.Fatal is not null) lines.Add($"[bold]The download stopped.[/] {Markup.Escape(Errors.Message(r.Fatal.Kind))}");
        if (r.Failed.Count > 0)
        {
            lines.Add($"{Ui.Count(r.Failed.Count, "file", "files")} could not be downloaded this time.");
            foreach (var kind in r.Failed.Select(x => x.Kind).Distinct()) lines.Add(Markup.Escape(Errors.Message(kind)));
        }
        lines.Add("Everything already downloaded is kept. Run the program again to finish.");
        if (log.Path is not null) lines.Add($"[grey]Details are in {Markup.Escape(log.Path)}[/]");
        AnsiConsole.Write(new Panel(new Markup(string.Join("\n\n", lines))).BorderColor(Color.Yellow));
        return 1;
    }

    private static void ShowSummary(Manifest m, IReadOnlyList<string> collections, IReadOnlyList<string> versions, string folder, LocalCheck check, long? free)
    {
        var names = string.Join(", ", m.Collections.Where(c => collections.Contains(c.Id)).Select(c => c.Name));
        var vnames = string.Join(" and ", m.Versions.Where(v => versions.Contains(v.Id)).Select(v => v.Name));
        var grid = new Grid().AddColumn(new GridColumn().NoWrap().PadRight(3)).AddColumn();
        grid.AddRow("[bold]Shiurim[/]", Markup.Escape($"{names} ({vnames})"));
        grid.AddRow("[bold]Folder[/]", Markup.Escape(folder));
        grid.AddRow("[bold]Total[/]", $"{Ui.Count(check.Total.Files, "file", "files")}, {Ui.Size(check.Total.Bytes)}");
        grid.AddRow("[bold]Already there[/]", check.Complete.Files == 0 && check.PartialBytes == 0
            ? "nothing yet"
            : $"{Ui.Count(check.Complete.Files, "file", "files")}, {Ui.Size(check.Complete.Bytes + check.PartialBytes)}");
        grid.AddRow("[bold]Left to download[/]", Ui.Size(check.BytesToDownload));
        grid.AddRow("[bold]Free space[/]", free is { } f ? $"{Ui.Size(f)} on this drive" : "unknown");
        AnsiConsole.WriteLine();
        AnsiConsole.Write(new Panel(grid).Header("Ready").BorderColor(Color.Grey));
    }

    private static List<string> AskCollections(Manifest m)
    {
        var first = m.Versions[0];
        var prompt = new MultiSelectionPrompt<ManifestCollection>()
            .Title("[bold]Step 1 of 3.[/] Which shiurim do you want?")
            .InstructionsText("[grey](Use the arrow keys and Space to tick or untick, then press Enter.)[/]")
            .UseConverter(c =>
            {
                var a = Selection.SumOf(m, c.Id, first.Id);
                return $"{Markup.Escape(c.Name)}  [grey]{Ui.Count(a.Files, "recording", "recordings")}, {Ui.Size(a.Bytes)}[/]";
            });
        foreach (var c in m.Collections) prompt.AddChoice(c).Select();
        if (m.Versions.Count > 1) AnsiConsole.MarkupLine($"[grey]Sizes are for the {Markup.Escape(first.Name.ToLowerInvariant())} recordings.[/]");
        var chosen = AnsiConsole.Prompt(prompt);
        AnsiConsole.MarkupLine($"Shiurim: [bold]{Markup.Escape(string.Join(", ", chosen.Select(c => c.Name)))}[/]");
        AnsiConsole.WriteLine();
        return chosen.Select(c => c.Id).ToList();
    }

    private static IReadOnlyList<string> AskVersions(Manifest m, IReadOnlyList<string> collections)
    {
        if (m.Versions.Count == 1) return [m.Versions[0].Id];
        AnsiConsole.MarkupLine("[bold]Step 2 of 3.[/] Which version?");
        foreach (var v in m.Versions) AnsiConsole.MarkupLine($"  [bold]{Markup.Escape(v.Name)}[/]: {Markup.Escape(v.Description)}");
        var size = (IEnumerable<string> vs) => Selection.Sum(m.Files.Where(f => collections.Contains(f.Collection) && vs.Contains(f.Version))).Bytes;
        var options = m.Versions.Select(v => (Label: $"{v.Name}  [grey]{Ui.Size(size([v.Id]))}[/]", Ids: (IReadOnlyList<string>)[v.Id])).ToList();
        var all = m.Versions.Select(v => v.Id).ToList();
        options.Add(($"Both  [grey]{Ui.Size(size(all))}, in separate folders[/]", all));
        var chosen = AnsiConsole.Prompt(new SelectionPrompt<(string Label, IReadOnlyList<string> Ids)>()
            .AddChoices(options)
            .UseConverter(o => o.Label));
        var names = m.Versions.Where(v => chosen.Ids.Contains(v.Id)).Select(v => v.Name);
        AnsiConsole.MarkupLine($"Version: [bold]{Markup.Escape(string.Join(" and ", names))}[/]");
        AnsiConsole.WriteLine();
        return chosen.Ids;
    }

    private static string AskFolder()
    {
        var def = Ui.DefaultFolder();
        AnsiConsole.MarkupLine("[bold]Step 3 of 3.[/] Where should the shiurim be saved?");
        AnsiConsole.MarkupLine($"Press Enter to use [bold]{Markup.Escape(def)}[/]");
        AnsiConsole.MarkupLine("[grey]or type another folder and press Enter.[/]");
        AnsiConsole.MarkupLine("[grey](You can also drag a folder into this window.)[/]");
        var typed = AnsiConsole.Prompt(new TextPrompt<string>(">").AllowEmpty());
        string folder;
        try
        {
            folder = string.IsNullOrWhiteSpace(typed) ? def : Ui.CleanFolder(typed);
        }
        catch (Exception e) when (e is ArgumentException or NotSupportedException or PathTooLongException)
        {
            folder = def;
            AnsiConsole.MarkupLine("[yellow]That is not a folder name; using the suggested folder.[/]");
        }
        AnsiConsole.MarkupLine($"Saving to: [bold]{Markup.Escape(folder)}[/]");
        return folder;
    }

    private static bool AskRetryFolder() =>
        AnsiConsole.Prompt(new SelectionPrompt<string>().AddChoices("Choose another folder", "Close")) == "Choose another folder";

    private static HttpClient CreateHttpClient(int parallel)
    {
        var handler = new SocketsHttpHandler
        {
            ConnectTimeout = TimeSpan.FromSeconds(20),
            PooledConnectionLifetime = TimeSpan.FromMinutes(10),
            MaxConnectionsPerServer = parallel + 2,
            AutomaticDecompression = DecompressionMethods.None,
        };
        var http = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan };
        http.DefaultRequestHeaders.UserAgent.ParseAdd($"EmunasDownloader/{typeof(App).Assembly.GetName().Version?.ToString(3) ?? "1"}");
        return http;
    }
}
