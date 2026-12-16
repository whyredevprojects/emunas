import { describe, expect, it, vi } from "vitest";
import type { DataPoint } from "@emunas/analytics/server";
import worker, {
  CACHE_CONTROL,
  DOWNLOADER_CACHE_CONTROL,
  evaluatePreconditions,
  fileDownloadPoint,
  keyForPath,
  mayCount,
  parseRange,
  refHost,
  shouldCount,
  type AnalyticsEngineLike,
  type Env,
  type FetcherLike,
  type R2BucketLike,
  type R2GetOptionsLike,
  type R2ObjectBodyLike,
} from "../index.ts";

const BYTES = new TextEncoder().encode("0123456789abcdefghij"); // 20 bytes
const ETAG = '"5d41402abc4b2a76b9719d911017c592"';
const UPLOADED = new Date("2026-11-16T17:00:00.000Z");

/** `http`: the stored HTTP metadata per key (R2's writeHttpMetadata); default a PDF's Content-Type. */
function bucket(objects: Record<string, Uint8Array<ArrayBuffer>>, http: Record<string, Record<string, string>> = {}) {
  const gets: { key: string; options: R2GetOptionsLike | undefined }[] = [];
  const meta = (bytes: Uint8Array<ArrayBuffer>, key: string) => ({
    size: bytes.byteLength,
    httpEtag: ETAG,
    uploaded: UPLOADED,
    writeHttpMetadata(h: Headers) {
      for (const [k, v] of Object.entries(http[key] ?? { "Content-Type": "application/pdf" })) h.set(k, v);
    },
  });
  const b: R2BucketLike & { gets: typeof gets; heads: string[] } = {
    gets,
    heads: [],
    head: vi.fn(async (key: string) => {
      b.heads.push(key);
      const bytes = objects[key];
      return bytes ? meta(bytes, key) : null;
    }),
    get: vi.fn(async (key: string, options?: R2GetOptionsLike): Promise<R2ObjectBodyLike | null> => {
      gets.push({ key, options });
      const bytes = objects[key];
      if (!bytes) return null;
      const slice = options?.range ? bytes.slice(options.range.offset, options.range.offset + options.range.length) : bytes;
      return { ...meta(bytes, key), body: new Response(slice).body! };
    }),
  };
  return b;
}

function assets(): FetcherLike & { calls: Request[] } {
  const calls: Request[] = [];
  return {
    calls,
    fetch: vi.fn(async (r: Request) => {
      calls.push(r);
      return new Response("not found page", { status: 404, headers: { "content-type": "text/html" } });
    }),
  };
}

function events(): AnalyticsEngineLike & { points: DataPoint[] } {
  const points: DataPoint[] = [];
  return { points, writeDataPoint: (p: DataPoint) => void points.push(p) };
}

function analytics(): Env["ANALYTICS"] & { calls: Request[] } {
  const calls: Request[] = [];
  return {
    calls,
    fetch: vi.fn(async (r: Request) => {
      calls.push(r);
      return new Response('{"ht":1}', {
        status: 200,
        headers: { "content-type": "application/json", "last-modified": "Fri, 11 Dec 2026 00:00:00 GMT", "set-cookie": "x=1" },
      });
    }),
  };
}

const DL = "site/files/downloader/latest/";
const DL_HTTP: Record<string, Record<string, string>> = {
  [`${DL}shiurim-downloader-windows.exe`]: {
    "Content-Type": "application/vnd.microsoft.portable-executable",
    "Content-Disposition": 'attachment; filename="Shiurim-Downloader-Windows.exe"',
  },
  [`${DL}shiurim-downloader-mac-applesilicon.zip`]: {
    "Content-Type": "application/zip",
    "Content-Disposition": 'attachment; filename="Shiurim-Downloader-Mac-AppleSilicon.zip"',
  },
  [`${DL}sha256sums.txt`]: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": 'attachment; filename="SHA256SUMS.txt"' },
  "site/files/downloader/latest.json": { "Content-Type": "application/json; charset=utf-8" },
};

function env() {
  const ASSETS = assets();
  const FILES = bucket(
    {
      "site/files/essays/noach.pdf": BYTES,
      "site/files/images/portrait.jpg": BYTES,
      ...Object.fromEntries(Object.keys(DL_HTTP).map((k) => [k, BYTES])),
    },
    DL_HTTP,
  );
  return { ASSETS, FILES, ANALYTICS: analytics(), EVENTS: events() } satisfies Env;
}

const HOST = "https://example.org";
const req = (path: string, init: RequestInit = {}, host = HOST) => new Request(host + path, init);

describe("keyForPath", () => {
  it("maps /files/<rest> to site/files/<rest>", () => {
    expect(keyForPath("/files/essays/noach.pdf")).toBe("site/files/essays/noach.pdf");
    expect(keyForPath("/files/images/portrait.jpg")).toBe("site/files/images/portrait.jpg");
  });
  it("rejects other prefixes, empty or dot segments and odd characters", () => {
    for (const p of [
      "/",
      "/essays/",
      "/filesx/a.pdf",
      "/files/",
      "/files/essays/",
      "/files//a.pdf",
      "/files/../secret",
      "/files/essays/..pdf",
      "/files/.hidden",
      "/files/essays/a%2fb.pdf",
      "/files/Essays/A.pdf",
    ]) {
      expect(keyForPath(p), p).toBeNull();
    }
  });
});

describe("parseRange", () => {
  it.each([
    ["bytes=0-4", { offset: 0, length: 5 }],
    ["bytes=5-", { offset: 5, length: 15 }],
    ["bytes=-5", { offset: 15, length: 5 }],
    ["bytes=-50", { offset: 0, length: 20 }],
    ["bytes=10-100", { offset: 10, length: 10 }],
  ])("%s", (h, want) => {
    expect(parseRange(h, 20)).toEqual(want);
  });
  it("is unsatisfiable past the end", () => {
    expect(parseRange("bytes=20-", 20)).toBe("unsatisfiable");
    expect(parseRange("bytes=-0", 20)).toBe("unsatisfiable");
  });
  it("ignores missing, malformed and multi-range headers", () => {
    for (const h of [null, "items=0-1", "bytes=0-1,4-5", "bytes=5-2", "bytes=-", "bytes=a-b"]) expect(parseRange(h, 20)).toBeNull();
  });
});

describe("evaluatePreconditions", () => {
  const obj = { size: 20, httpEtag: ETAG, uploaded: UPLOADED, writeHttpMetadata() {} };
  it("If-None-Match matching (strong, weak or *) is not-modified", () => {
    expect(evaluatePreconditions(new Headers({ "if-none-match": ETAG }), obj)).toBe("not-modified");
    expect(evaluatePreconditions(new Headers({ "if-none-match": `"x", W/${ETAG}` }), obj)).toBe("not-modified");
    expect(evaluatePreconditions(new Headers({ "if-none-match": "*" }), obj)).toBe("not-modified");
    expect(evaluatePreconditions(new Headers({ "if-none-match": '"other"' }), obj)).toBe("ok");
  });
  it("If-None-Match takes precedence over If-Modified-Since", () => {
    const h = new Headers({ "if-none-match": '"other"', "if-modified-since": UPLOADED.toUTCString() });
    expect(evaluatePreconditions(h, obj)).toBe("ok");
  });
  it("If-Modified-Since", () => {
    expect(evaluatePreconditions(new Headers({ "if-modified-since": UPLOADED.toUTCString() }), obj)).toBe("not-modified");
    expect(evaluatePreconditions(new Headers({ "if-modified-since": "Sun, 01 Nov 2026 00:00:00 GMT" }), obj)).toBe("ok");
  });
  it("If-Match and If-Unmodified-Since fail on a mismatch", () => {
    expect(evaluatePreconditions(new Headers({ "if-match": '"other"' }), obj)).toBe("failed");
    expect(evaluatePreconditions(new Headers({ "if-match": ETAG }), obj)).toBe("ok");
    expect(evaluatePreconditions(new Headers({ "if-unmodified-since": "Sun, 01 Nov 2026 00:00:00 GMT" }), obj)).toBe("failed");
  });
});

describe("worker fetch", () => {
  it("serves a file from R2 with type, length, ETag and caching headers", async () => {
    const e = env();
    const res = await worker.fetch(req("/files/essays/noach.pdf"), e);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("0123456789abcdefghij");
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-length")).toBe("20");
    expect(res.headers.get("etag")).toBe(ETAG);
    expect(res.headers.get("last-modified")).toBe(UPLOADED.toUTCString());
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("cache-control")).toBe(CACHE_CONTROL);
    expect(CACHE_CONTROL).toBe("public, max-age=86400, stale-while-revalidate=604800");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-robots-tag")).toBeNull();
    expect(e.FILES.gets).toEqual([{ key: "site/files/essays/noach.pdf", options: {} }]);
    expect(e.ASSETS.calls).toHaveLength(0);
  });

  it("answers a byte range with 206 and Content-Range, reading only that range", async () => {
    const e = env();
    const res = await worker.fetch(req("/files/essays/noach.pdf", { headers: { range: "bytes=2-5" } }), e);
    expect(res.status).toBe(206);
    expect(await res.text()).toBe("2345");
    expect(res.headers.get("content-range")).toBe("bytes 2-5/20");
    expect(res.headers.get("content-length")).toBe("4");
    expect(e.FILES.gets[0]?.options).toEqual({ range: { offset: 2, length: 4 } });
  });

  it("answers a suffix range", async () => {
    const res = await worker.fetch(req("/files/essays/noach.pdf", { headers: { range: "bytes=-3" } }), env());
    expect(res.status).toBe(206);
    expect(await res.text()).toBe("hij");
    expect(res.headers.get("content-range")).toBe("bytes 17-19/20");
  });

  it("answers an unsatisfiable range with 416", async () => {
    const e = env();
    const res = await worker.fetch(req("/files/essays/noach.pdf", { headers: { range: "bytes=40-" } }), e);
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe("bytes */20");
    expect(e.FILES.gets).toHaveLength(0);
  });

  it("ignores the range when If-Range does not match", async () => {
    const res = await worker.fetch(req("/files/essays/noach.pdf", { headers: { range: "bytes=0-1", "if-range": '"old"' } }), env());
    expect(res.status).toBe(200);
    expect(await res.text()).toHaveLength(20);
  });

  it("honours the range when If-Range matches", async () => {
    const res = await worker.fetch(req("/files/essays/noach.pdf", { headers: { range: "bytes=0-1", "if-range": ETAG } }), env());
    expect(res.status).toBe(206);
    expect(await res.text()).toBe("01");
  });

  it("returns 304 with no body and no R2 read for a matching If-None-Match", async () => {
    const e = env();
    const res = await worker.fetch(req("/files/essays/noach.pdf", { headers: { "if-none-match": ETAG } }), e);
    expect(res.status).toBe(304);
    expect(res.body).toBeNull();
    expect(res.headers.get("etag")).toBe(ETAG);
    expect(res.headers.get("cache-control")).toBe(CACHE_CONTROL);
    expect(e.FILES.gets).toHaveLength(0);
  });

  it("returns 412 for a failed If-Match", async () => {
    const res = await worker.fetch(req("/files/essays/noach.pdf", { headers: { "if-match": '"other"' } }), env());
    expect(res.status).toBe(412);
  });

  it("answers HEAD with headers only", async () => {
    const e = env();
    const res = await worker.fetch(req("/files/essays/noach.pdf", { method: "HEAD" }), e);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe("20");
    expect(res.body).toBeNull();
    expect(e.FILES.gets).toHaveLength(0);
  });

  it("answers HEAD with a range as 206", async () => {
    const res = await worker.fetch(req("/files/essays/noach.pdf", { method: "HEAD", headers: { range: "bytes=0-9" } }), env());
    expect(res.status).toBe(206);
    expect(res.headers.get("content-length")).toBe("10");
  });

  it("rejects other methods with 405", async () => {
    const res = await worker.fetch(req("/files/essays/noach.pdf", { method: "POST" }), env());
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
  });

  it("falls through to ASSETS (the 404 page) for a missing key", async () => {
    const e = env();
    const res = await worker.fetch(req("/files/essays/missing.pdf"), e);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found page");
    expect(e.ASSETS.calls).toHaveLength(1);
  });

  it("never reads R2 outside site/files/ and sends bad paths to ASSETS", async () => {
    const e = env();
    for (const p of ["/files/", "/files/../x", "/files/a%2F..%2Fb", "/about/", "/"]) {
      const res = await worker.fetch(req(p), e);
      expect(res.status, p).toBe(404);
    }
    expect(e.FILES.heads).toEqual([]);
    expect(e.FILES.gets).toEqual([]);
  });

  it("answers 503 (not cached) when the object changes between head and get", async () => {
    const e = env();
    const get = e.FILES.get;
    e.FILES.get = async (key, options) => {
      const obj = await get(key, options);
      return obj && { ...obj, httpEtag: '"0000000000000000000000000000000a"' };
    };
    const res = await worker.fetch(req("/files/essays/noach.pdf"), e);
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("etag")).toBeNull();
  });

  it("adds noindex on workers.dev hosts", async () => {
    const res = await worker.fetch(req("/files/essays/noach.pdf", {}, "https://emunas-home.acct.workers.dev"), env());
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
  });
});

const BROWSER = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const pdf = (init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  if (!headers.has("user-agent")) headers.set("user-agent", BROWSER);
  return req("/files/essays/noach.pdf", { ...init, headers });
};

describe("shouldCount", () => {
  const KEY = "site/files/essays/noach.pdf";
  it("counts a GET of a PDF answered 200, or 206 from byte 0", () => {
    expect(shouldCount("GET", 200, null, KEY)).toBe(true);
    expect(shouldCount("GET", 206, { offset: 0, length: 5 }, KEY)).toBe(true);
  });
  it("does not count a later range, HEAD, revalidations, errors or other files", () => {
    expect(shouldCount("GET", 206, { offset: 1000, length: 5 }, KEY)).toBe(false);
    expect(shouldCount("GET", 206, null, KEY)).toBe(false);
    expect(shouldCount("HEAD", 200, null, KEY)).toBe(false);
    for (const status of [304, 412, 416, 404, 503]) expect(shouldCount("GET", status, null, KEY), String(status)).toBe(false);
    expect(shouldCount("GET", 200, null, "site/files/images/portrait.jpg")).toBe(false);
  });
  it("counts the downloader programs, never its manifest, SHA256SUMS.txt or programs elsewhere", () => {
    expect(shouldCount("GET", 200, null, `${DL}shiurim-downloader-windows.exe`)).toBe(true);
    expect(shouldCount("GET", 206, { offset: 0, length: 5 }, `${DL}shiurim-downloader-mac-intel.zip`)).toBe(true);
    expect(shouldCount("GET", 206, { offset: 9, length: 5 }, `${DL}shiurim-downloader-mac-intel.zip`)).toBe(false);
    expect(shouldCount("HEAD", 200, null, `${DL}shiurim-downloader-windows.exe`)).toBe(false);
    expect(shouldCount("GET", 200, null, `${DL}sha256sums.txt`)).toBe(false);
    expect(shouldCount("GET", 200, null, "site/files/downloader/latest.json")).toBe(false);
    expect(shouldCount("GET", 200, null, "site/files/images/setup.exe")).toBe(false);
    expect(shouldCount("GET", 200, null, "site/files/downloader/old/shiurim-downloader-windows.exe")).toBe(false);
  });
});

describe("mayCount and refHost", () => {
  it("skips robots, GPC, DNT and the opt-out cookie", () => {
    expect(mayCount(new Headers({ "user-agent": BROWSER }))).toBe(true);
    expect(mayCount(new Headers({ "user-agent": BROWSER, cookie: "emunas_theme=dark" }))).toBe(true);
    expect(mayCount(new Headers({ "user-agent": BROWSER, "sec-gpc": "1" }))).toBe(false);
    expect(mayCount(new Headers({ "user-agent": BROWSER, dnt: "1" }))).toBe(false);
    expect(mayCount(new Headers({ "user-agent": BROWSER, cookie: "a=b; emunas_noanalytics=1" }))).toBe(false);
    expect(mayCount(new Headers({ "user-agent": "Googlebot/2.1 (+http://www.google.com/bot.html)" }))).toBe(false);
    expect(mayCount(new Headers({}))).toBe(false);
  });
  it("keeps the referring host only", () => {
    expect(refHost("https://Library.Example.org/en/s/abc/?q=secret#t=4")).toBe("library.example.org");
    expect(refHost(null)).toBeUndefined();
    expect(refHost("not a url")).toBeUndefined();
  });
});

describe("PDF download counting", () => {
  it("writes one file_download row for a served PDF: file key, path, referring host, country, browser; no visitor hash", async () => {
    const e = env();
    const r = pdf({ headers: { referer: "https://example.org/he/essays/?x=1" } });
    Object.defineProperty(r, "cf", { value: { country: "US" } });
    const res = await worker.fetch(r, e);
    expect(res.status).toBe(200);
    expect(e.EVENTS.points).toHaveLength(1);
    const point = e.EVENTS.points[0]!;
    expect(point.indexes).toEqual(["home"]);
    expect(point.blobs).toEqual([
      "file_download",
      "home",
      "",
      "/files/essays/noach.pdf",
      "essays/noach.pdf",
      "example.org",
      "",
      "",
      "US",
      "desktop",
      "Chrome",
      "",
      "",
    ]);
    expect(point.doubles).toEqual([0, 0, 1, 0]);
    expect(JSON.stringify(point)).not.toContain(BROWSER);
  });

  it("counts a range from byte 0, not a later range", async () => {
    const e = env();
    await worker.fetch(pdf({ headers: { range: "bytes=0-4" } }), e);
    expect(e.EVENTS.points).toHaveLength(1);
    await worker.fetch(pdf({ headers: { range: "bytes=10-" } }), e);
    expect(e.EVENTS.points).toHaveLength(1);
  });

  it("does not count HEAD, 304, 412, 416, an image or a missing file", async () => {
    const e = env();
    await worker.fetch(pdf({ method: "HEAD" }), e);
    await worker.fetch(pdf({ headers: { "if-none-match": ETAG } }), e);
    await worker.fetch(pdf({ headers: { "if-match": '"other"' } }), e);
    await worker.fetch(pdf({ headers: { range: "bytes=40-" } }), e);
    await worker.fetch(req("/files/images/portrait.jpg", { headers: { "user-agent": BROWSER } }), e);
    await worker.fetch(req("/files/essays/missing.pdf", { headers: { "user-agent": BROWSER } }), e);
    expect(e.EVENTS.points).toEqual([]);
  });

  it("does not count robots, GPC, DNT or an opted-out browser, and still serves the file", async () => {
    const e = env();
    for (const headers of [{ "user-agent": "curl/8.0" }, { "sec-gpc": "1" }, { dnt: "1" }, { cookie: "emunas_noanalytics=1" }]) {
      const res = await worker.fetch(pdf({ headers }), e);
      expect(res.status).toBe(200);
    }
    expect(e.EVENTS.points).toEqual([]);
  });

  it("serves the file when Analytics Engine throws", async () => {
    const e = env();
    e.EVENTS.writeDataPoint = () => {
      throw new Error("down");
    };
    const res = await worker.fetch(pdf(), e);
    expect(res.status).toBe(200);
    expect(await res.text()).toHaveLength(20);
  });

  it("builds no row for a key outside site/files/", () => {
    expect(fileDownloadPoint(pdf(), "other/noach.pdf")).toBeNull();
  });
});

describe("/_e/* forwarding", () => {
  it("forwards /_e/collect, /_e/cache and /_e/event to ANALYTICS with site home and no cookie", async () => {
    const e = env();
    const res = await worker.fetch(
      req("/_e/cache?sid=library", { headers: { cookie: "emunas_theme=dark", "user-agent": BROWSER, "cf-connecting-ip": "203.0.113.9" } }),
      e,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("last-modified")).toBe("Fri, 11 Dec 2026 00:00:00 GMT");
    expect(res.headers.get("set-cookie")).toBeNull();
    await worker.fetch(req("/_e/collect?sid=home&p=%2F"), e);
    await worker.fetch(req("/_e/event", { method: "POST", body: '{"v":1,"ui":"en","ev":[]}' }), e);
    expect(e.ANALYTICS.calls.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual(["GET /_e/cache", "GET /_e/collect", "POST /_e/event"]);
    const first = e.ANALYTICS.calls[0]!;
    expect(first.headers.get("x-emunas-site")).toBe("home");
    expect(first.headers.get("cookie")).toBeNull();
    expect(e.ASSETS.calls).toHaveLength(0);
    expect(e.FILES.heads).toEqual([]);
  });

  it("answers a wrong method with 405 and sends other /_e/ paths to ASSETS", async () => {
    const e = env();
    expect((await worker.fetch(req("/_e/event"), e)).status).toBe(405);
    expect((await worker.fetch(req("/_e/other"), e)).status).toBe(404);
    expect(e.ANALYTICS.calls).toHaveLength(0);
    expect(e.ASSETS.calls).toHaveLength(1);
  });
});

describe("Shiurim Downloader files", () => {
  const get = (path: string, init: RequestInit = {}) =>
    req(path, { ...init, headers: { "user-agent": BROWSER, referer: "https://example.org/download/", ...(init.headers as Record<string, string> | undefined) } });

  it("serves a program as an attachment with its stored type and name, revalidated every time", async () => {
    const e = env();
    const res = await worker.fetch(get("/files/downloader/latest/shiurim-downloader-windows.exe"), e);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/vnd.microsoft.portable-executable");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="Shiurim-Downloader-Windows.exe"');
    expect(res.headers.get("content-length")).toBe("20");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe(DOWNLOADER_CACHE_CONTROL);
    expect(DOWNLOADER_CACHE_CONTROL).toBe("public, no-cache");
    expect(await res.text()).toBe("0123456789abcdefghij");
  });

  it("serves the manifest as JSON, inline and revalidated, and answers a revalidation with 304", async () => {
    const e = env();
    const res = await worker.fetch(get("/files/downloader/latest.json"), e);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBeNull();
    expect(res.headers.get("cache-control")).toBe(DOWNLOADER_CACHE_CONTROL);
    const again = await worker.fetch(get("/files/downloader/latest.json", { headers: { "if-none-match": ETAG } }), e);
    expect(again.status).toBe(304);
    expect(again.headers.get("cache-control")).toBe(DOWNLOADER_CACHE_CONTROL);
  });

  it("counts a program download as file_download with its key, not the manifest or SHA256SUMS.txt", async () => {
    const e = env();
    await worker.fetch(get("/files/downloader/latest.json"), e);
    await worker.fetch(get("/files/downloader/latest/sha256sums.txt"), e);
    expect(e.EVENTS.points).toEqual([]);
    const res = await worker.fetch(get("/files/downloader/latest/shiurim-downloader-mac-applesilicon.zip"), e);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="Shiurim-Downloader-Mac-AppleSilicon.zip"');
    await worker.fetch(get("/files/downloader/latest/shiurim-downloader-mac-applesilicon.zip", { headers: { range: "bytes=10-" } }), e);
    expect(e.EVENTS.points).toHaveLength(1);
    const blobs = e.EVENTS.points[0]!.blobs;
    expect(blobs.slice(0, 6)).toEqual([
      "file_download",
      "home",
      "",
      "/files/downloader/latest/shiurim-downloader-mac-applesilicon.zip",
      "downloader/latest/shiurim-downloader-mac-applesilicon.zip",
      "example.org",
    ]);
  });

  it("keeps the day-long cache for the PDFs and images", async () => {
    const e = env();
    const res = await worker.fetch(get("/files/images/portrait.jpg"), e);
    expect(res.headers.get("cache-control")).toBe(CACHE_CONTROL);
  });
});
