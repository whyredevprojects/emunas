using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;

namespace Emunas.Downloader.Tests;

/// <summary>
/// An in-memory server: serves byte arrays by URL, honours <c>Range: bytes=n-</c>, and can cut a
/// response off after a number of bytes or answer with an error status a number of times.
/// </summary>
internal sealed class FakeServer : HttpMessageHandler
{
    private readonly Dictionary<string, byte[]> _files = new(StringComparer.Ordinal);

    public List<(string Url, long? RangeFrom)> Requests { get; } = [];
    /// <summary>The next responses end with an IOException after this many body bytes (one entry per response).</summary>
    public Queue<long> CutAfter { get; } = new();
    /// <summary>The next responses are this status instead of the file.</summary>
    public Queue<HttpStatusCode> Statuses { get; } = new();
    public bool IgnoreRange { get; set; }

    public string Add(string name, byte[] content)
    {
        var url = $"https://media.test/{Uri.EscapeDataString(name)}";
        _files[url] = content;
        return url;
    }

    public static byte[] Bytes(int n, int seed = 1)
    {
        var b = new byte[n];
        new Random(seed).NextBytes(b);
        return b;
    }

    public static string Md5(byte[] b) =>
#pragma warning disable CA5351
        Convert.ToHexString(MD5.HashData(b)).ToLowerInvariant();
#pragma warning restore CA5351

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var url = request.RequestUri!.AbsoluteUri;
        var from = request.Headers.Range?.Ranges.FirstOrDefault()?.From;
        lock (Requests) Requests.Add((url, from));

        if (Statuses.TryDequeue(out var status)) return Task.FromResult(new HttpResponseMessage(status));
        if (!_files.TryGetValue(url, out var content)) return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));

        long start = 0;
        var res = new HttpResponseMessage(HttpStatusCode.OK);
        if (from is { } f && !IgnoreRange)
        {
            if (f >= content.Length)
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.RequestedRangeNotSatisfiable));
            start = f;
            res.StatusCode = HttpStatusCode.PartialContent;
        }
        var body = content.AsMemory((int)start).ToArray();
        long? cut = CutAfter.TryDequeue(out var c) ? c : null;
        res.Content = new StreamContent(new CuttingStream(body, cut));
        res.Content.Headers.ContentLength = body.Length;
        if (res.StatusCode == HttpStatusCode.PartialContent)
            res.Content.Headers.ContentRange = new ContentRangeHeaderValue(start, content.Length - 1, content.Length);
        return Task.FromResult(res);
    }

    /// <summary>A body that throws IOException (a dropped connection) after <c>cut</c> bytes.</summary>
    private sealed class CuttingStream(byte[] data, long? cut) : Stream
    {
        private int _pos;

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => data.Length;
        public override long Position { get => _pos; set => throw new NotSupportedException(); }

        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

        public override int Read(Span<byte> buffer)
        {
            var end = data.Length;
            if (cut is { } c)
            {
                if (_pos >= c) throw new IOException("connection reset (test)");
                end = (int)Math.Min(end, c);
            }
            var n = Math.Min(buffer.Length, end - _pos);
            data.AsSpan(_pos, n).CopyTo(buffer);
            _pos += n;
            return n;
        }

        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult(Read(buffer.Span));

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            Task.FromResult(Read(buffer.AsSpan(offset, count)));

        public override void Flush()
        {
        }

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}

internal sealed class RecordingProgress : IFileProgress
{
    public long OnDisk { get; private set; }
    public long Received { get; private set; }
    public List<string> Statuses { get; } = [];

    public void Start(long bytesOnDisk) => OnDisk = bytesOnDisk;

    public void Advance(long bytes) => Received += bytes;

    public void Status(string text) => Statuses.Add(text);
}

internal sealed class TempDir : IDisposable
{
    public string Path { get; } = Directory.CreateTempSubdirectory("emunas-dl-test-").FullName;

    public void Dispose()
    {
        try
        {
            Directory.Delete(Path, recursive: true);
        }
        catch (IOException)
        {
        }
    }
}
