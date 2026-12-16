using System.Net;

namespace Downloads.Engine;

public static class HttpClients
{
    /// <summary>
    /// A client for downloads: no overall timeout (the downloader times out reads that bring nothing),
    /// connections recycled every 10 minutes, no decompression (sizes and MD5s are of the raw bytes).
    /// </summary>
    public static HttpClient Create(int parallel, string userAgent)
    {
        var handler = new SocketsHttpHandler
        {
            ConnectTimeout = TimeSpan.FromSeconds(20),
            PooledConnectionLifetime = TimeSpan.FromMinutes(10),
            MaxConnectionsPerServer = parallel + 2,
            AutomaticDecompression = DecompressionMethods.None,
        };
        var http = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan };
        http.DefaultRequestHeaders.UserAgent.ParseAdd(userAgent);
        return http;
    }
}
