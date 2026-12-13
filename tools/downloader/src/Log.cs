using System.Globalization;
using System.Text;

namespace Emunas.Downloader;

public interface ILog
{
    void Write(string line);
}

/// <summary>
/// <c>download-log.txt</c> in the download folder. Lines written before the folder is known are kept
/// in memory and written once it is.
/// </summary>
public sealed class FileLog : ILog, IDisposable
{
    public const string FileName = "download-log.txt";

    private readonly object _lock = new();
    private readonly List<string> _pending = [];
    private StreamWriter? _writer;

    public string? Path { get; private set; }

    public void Write(string line)
    {
        var stamped = $"{DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture)} {line}";
        lock (_lock)
        {
            if (_writer is null)
            {
                _pending.Add(stamped);
                return;
            }
            try
            {
                _writer.WriteLine(stamped);
            }
            catch (IOException)
            {
                // A full disk must not turn logging into the error people see.
            }
        }
    }

    /// <summary>Starts writing to <c>download-log.txt</c> in <paramref name="folder"/>. False if that fails.</summary>
    public bool Open(string folder)
    {
        lock (_lock)
        {
            if (_writer is not null) return true;
            try
            {
                var path = System.IO.Path.Combine(folder, FileName);
                _writer = new StreamWriter(path, append: true, new UTF8Encoding(false)) { AutoFlush = true };
                Path = path;
                foreach (var l in _pending) _writer.WriteLine(l);
                _pending.Clear();
                return true;
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                return false;
            }
        }
    }

    public void Dispose()
    {
        lock (_lock)
        {
            _writer?.Dispose();
            _writer = null;
        }
    }
}

public sealed class NullLog : ILog
{
    public static readonly NullLog Instance = new();

    public void Write(string line)
    {
    }
}
