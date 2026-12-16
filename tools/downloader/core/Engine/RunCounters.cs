using System.Collections.Concurrent;
using System.Diagnostics;

namespace Downloads.Engine;

/// <summary>A file being fetched, as of a <see cref="RunCounters.Snapshot"/>.</summary>
/// <param name="Length">The file's full size, or null while unknown.</param>
public sealed record ActiveFile(PlannedFile File, long BytesOnDisk, long? Length, string Status);

/// <summary>Where a run stands. <see cref="BytesPerSecond"/> is smoothed over the last few seconds.</summary>
public sealed record RunSnapshot(long BytesReceived, int FilesFinished, int FilesFailed, double BytesPerSecond, IReadOnlyList<ActiveFile> Active);

/// <summary>
/// A thread-safe <see cref="IRunProgress"/> that only counts, for a UI that polls <see cref="Snapshot"/>
/// on a timer instead of being called from download threads.
/// </summary>
public sealed class RunCounters : IRunProgress
{
    private readonly ConcurrentDictionary<Handle, byte> _active = new();
    private readonly Stopwatch _clock = Stopwatch.StartNew();
    private readonly object _speedLock = new();
    private long _received;
    private int _finished;
    private int _failed;
    private long _lastBytes;
    private TimeSpan _lastTime;
    private double _speed;

    public IFileProgress Begin(PlannedFile file)
    {
        var h = new Handle(this, file);
        _active[h] = 0;
        return h;
    }

    public void Finish(PlannedFile file, IFileProgress handle, ErrorKind? failure)
    {
        _active.TryRemove((Handle)handle, out _);
        Interlocked.Increment(ref _finished);
        if (failure is not null && failure != ErrorKind.Stopped) Interlocked.Increment(ref _failed);
    }

    /// <summary>The counts now, and the files with work in progress (largest first).</summary>
    public RunSnapshot Snapshot()
    {
        var bytes = Interlocked.Read(ref _received);
        double speed;
        lock (_speedLock)
        {
            var now = _clock.Elapsed;
            var dt = (now - _lastTime).TotalSeconds;
            if (dt >= 0.2)
            {
                var instant = (bytes - _lastBytes) / dt;
                // Smooth over about 5 seconds so the time left does not jump around.
                var a = Math.Min(1, dt / 5);
                _speed = _lastTime == TimeSpan.Zero ? instant : _speed + a * (instant - _speed);
                _lastBytes = bytes;
                _lastTime = now;
            }
            speed = _speed;
        }
        var active = _active.Keys
            .Where(h => h.Started)
            .Select(h => new ActiveFile(h.File, h.OnDisk, h.Total, h.State))
            .OrderByDescending(a => a.Length ?? 0)
            .ToList();
        return new RunSnapshot(bytes, Volatile.Read(ref _finished), Volatile.Read(ref _failed), speed, active);
    }

    private sealed class Handle(RunCounters owner, PlannedFile file) : IFileProgress
    {
        private long _onDisk;
        private long _total = -1;
        private volatile string _state = "";
        private volatile bool _started;

        public PlannedFile File { get; } = file;
        public bool Started => _started;
        public long OnDisk => Interlocked.Read(ref _onDisk);
        public long? Total => Interlocked.Read(ref _total) is var t && t >= 0 ? t : null;
        public string State => _state;

        public void Start(long bytesOnDisk)
        {
            Interlocked.Exchange(ref _onDisk, bytesOnDisk);
            if (File.File.Size is { } s) Interlocked.Exchange(ref _total, s);
            _started = true;
        }

        public void Length(long totalBytes) => Interlocked.Exchange(ref _total, totalBytes);

        public void Advance(long bytes)
        {
            Interlocked.Add(ref _onDisk, bytes);
            Interlocked.Add(ref owner._received, bytes);
        }

        public void Status(string text) => _state = text;
    }
}
