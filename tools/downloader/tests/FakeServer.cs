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
    /// <summary>Send a strong ETag (the content's MD5) and honour If-Range.</summary>
    public bool SendETag { get; set; } = true;
    /// <summary>The If-Range ETag of each request (null when none).</summary>
    public List<string?> IfRanges { get; } = [];
    /// <summary>Send no Content-Length or Content-Range total, as a chunked response would.</summary>
    public bool NoLength { get; set; }
    /// <summary>Wait this long before answering, to make requests overlap.</summary>
    public TimeSpan Latency { get; set; }
    /// <summary>The most responses open at once (from the request until the body is closed).</summary>
    public int MaxOpen => Volatile.Read(ref _maxOpen);

    private int _open;
    private int _maxOpen;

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

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var open = Interlocked.Increment(ref _open);
        var max = Volatile.Read(ref _maxOpen);
        while (open > max && Interlocked.CompareExchange(ref _maxOpen, open, max) != max) max = Volatile.Read(ref _maxOpen);
        if (Latency > TimeSpan.Zero) await Task.Delay(Latency, cancellationToken).ConfigureAwait(false);
        var res = Respond(request);
        if (res.Content is not StreamContent) Interlocked.Decrement(ref _open);
        return res;
    }

    private HttpResponseMessage Respond(HttpRequestMessage request)
    {
        var url = request.RequestUri!.AbsoluteUri;
        var from = request.Headers.Range?.Ranges.FirstOrDefault()?.From;
        lock (Requests) Requests.Add((url, from));

        if (Statuses.TryDequeue(out var status)) return new HttpResponseMessage(status);
        if (!_files.TryGetValue(url, out var content)) return new HttpResponseMessage(HttpStatusCode.NotFound);

        long start = 0;
        var res = new HttpResponseMessage(HttpStatusCode.OK);
        var etag = new EntityTagHeaderValue($"\"{Md5(content)}\"");
        if (SendETag) res.Headers.ETag = etag;
        // If-Range with another ETag: the file changed, so the whole new file (200) instead of a range.
        var ifRange = request.Headers.IfRange?.EntityTag;
        lock (Requests) IfRanges.Add(ifRange?.Tag);
        if (ifRange is not null && ifRange.Tag != etag.Tag) from = null;
        if (from is { } f && !IgnoreRange)
        {
            if (f >= content.Length)
                return new HttpResponseMessage(HttpStatusCode.RequestedRangeNotSatisfiable);
            start = f;
            res.StatusCode = HttpStatusCode.PartialContent;
        }
        var body = content.AsMemory((int)start).ToArray();
        long? cut = CutAfter.TryDequeue(out var c) ? c : null;
        res.Content = new StreamContent(new CuttingStream(body, cut, () => Interlocked.Decrement(ref _open)));
        if (!NoLength) res.Content.Headers.ContentLength = body.Length;
        if (res.StatusCode == HttpStatusCode.PartialContent)
        {
            res.Content.Headers.ContentRange = NoLength
                ? new ContentRangeHeaderValue(start, content.Length - 1)
                : new ContentRangeHeaderValue(start, content.Length - 1, content.Length);
        }
        return res;
    }

    /// <summary>A body that throws IOException (a dropped connection) after <c>cut</c> bytes.</summary>
    private sealed class CuttingStream(byte[] data, long? cut, Action closed) : Stream
    {
        private int _pos;
        private int _closed;

        protected override void Dispose(bool disposing)
        {
            if (Interlocked.Exchange(ref _closed, 1) == 0) closed();
            base.Dispose(disposing);
        }

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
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
