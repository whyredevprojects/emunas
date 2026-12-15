using System.Diagnostics;
using System.Globalization;
using Downloads.Engine;
using Spectre.Console;

namespace Emunas.Downloader;

/// <summary>Live bars: one for the whole run, one per file being fetched.</summary>
public sealed class LiveProgress(ProgressContext ctx, long bytesToDownload, int files) : IRunProgress
{
    private readonly ProgressTask _overall = ctx.AddTask(OverallLabel(0, files), maxValue: Math.Max(1, bytesToDownload));
    private int _done;

    private static string OverallLabel(int done, int total) =>
        string.Create(CultureInfo.InvariantCulture, $"[bold]All files[/] ({done:#,0} of {total:#,0})");

    public IFileProgress Begin(PlannedFile file) => new Handle(this, file);

    public void Finish(PlannedFile file, IFileProgress handle, ErrorKind? failure)
    {
        var h = (Handle)handle;
        h.Finish(failure);
        var done = Interlocked.Increment(ref _done);
        _overall.Description = OverallLabel(done, files);
        if (done == files) _overall.Value = _overall.MaxValue;
    }

    private sealed class Handle : IFileProgress
    {
        private readonly LiveProgress _owner;
        private readonly string _name;
        private readonly long _size;
        private ProgressTask? _task;

        public Handle(LiveProgress owner, PlannedFile file)
        {
            _owner = owner;
            _size = file.File.Size ?? 0;
            // Room for the name next to the bar, percentage, speed and time left (about 45 columns).
            var room = Math.Clamp(AnsiConsole.Profile.Width - 48, 16, 60);
            var name = Path.GetFileNameWithoutExtension(file.FullPath);
            _name = Markup.Escape(name.Length > room ? name[..(room - 1)] + "…" : name);
        }

        // The bar appears only once there is work for the file, so complete files flash by unseen.
        private ProgressTask Task => _task ??= _owner.AddFileTask(_name, _size);

        public void Start(long bytesOnDisk) => Task.Value = bytesOnDisk;

        public void Advance(long bytes)
        {
            Task.Increment(bytes);
            _owner._overall.Increment(bytes);
        }

        // "downloading" goes without saying; "resuming", "checking" and "waiting…" are worth showing.
        public void Status(string text) => Task.Description = text == "downloading" ? _name : $"{_name} [grey]({Markup.Escape(text)})[/]";

        public void Finish(ErrorKind? error)
        {
            if (_task is null) return;
            if (error is not null) _task.Description = $"{_name} [grey]({(error == ErrorKind.Stopped ? "stopped" : "will retry next time")})[/]";
            _task.StopTask();
        }
    }

    private ProgressTask AddFileTask(string name, long size) => ctx.AddTask(name, maxValue: Math.Max(1, size));
}

/// <summary>Plain lines for logs and redirected output: finished files and a status line every 15 seconds.</summary>
public sealed class PlainProgress(long bytesToDownload, int files) : IRunProgress
{
    private readonly Stopwatch _clock = Stopwatch.StartNew();
    private long _bytes;
    private int _done;
    private long _lastReport;

    public IFileProgress Begin(PlannedFile file) => new Handle(this);

    public void Finish(PlannedFile file, IFileProgress handle, ErrorKind? failure)
    {
        var done = Interlocked.Increment(ref _done);
        if (((Handle)handle).Fetched)
        {
            Console.WriteLine(failure switch
            {
                null => $"done: {file.File.Path}",
                ErrorKind.Stopped => $"stopped: {file.File.Path}",
                _ => $"failed: {file.File.Path} ({failure})",
            });
        }
        if (done == files) Report(force: true);
    }

    private void Add(long bytes)
    {
        Interlocked.Add(ref _bytes, bytes);
        Report(force: false);
    }

    private void Report(bool force)
    {
        var now = _clock.ElapsedMilliseconds;
        var last = Interlocked.Read(ref _lastReport);
        if (!force && now - last < 15_000) return;
        if (Interlocked.CompareExchange(ref _lastReport, now, last) != last && !force) return;
        var bytes = Interlocked.Read(ref _bytes);
        var speed = bytes / Math.Max(1, now / 1000.0);
        var pct = bytesToDownload > 0 ? Math.Min(100, 100.0 * bytes / bytesToDownload) : 100;
        Console.WriteLine(string.Create(CultureInfo.InvariantCulture,
            $"{pct:0}%: {Texts.Size(bytes)} of {Texts.Size(bytesToDownload)}, {Texts.Size((long)speed)}/s, {_done} of {files} files"));
    }

    private sealed class Handle(PlainProgress owner) : IFileProgress
    {
        public bool Fetched { get; private set; }

        public void Start(long bytesOnDisk) => Fetched = true;

        public void Advance(long bytes) => owner.Add(bytes);

        public void Status(string text)
        {
        }
    }
}
