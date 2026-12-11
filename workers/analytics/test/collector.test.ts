import { beforeAll, describe, expect, it } from "vitest";
import { forwardAnalytics } from "@emunas/analytics/worker";
import { collectorFetch } from "../src/index.ts";
import { QUERY_CAPS } from "../src/collector.ts";
import { CHROME_WIN, ctx, forwarded, freshIp, makeDeps, makeEnv } from "./helpers.ts";
import { migrate } from "./helpers.ts";

beforeAll(migrate);

/** Counterscale's metricsDataset columns (3.4.1 `writeDataPoint`). */
const MD = { host: 0, ua: 1, path: 2, country: 3, referrer: 4, browser: 5, model: 6, site: 7, version: 8, device: 9, us: 10, um: 11, uc: 12, ut: 13, uco: 14 };

describe("Collector: site and routing", () => {
  it("takes the site from the header and ignores the client's sid and h", async () => {
    const e = makeEnv();
    const res = await collectorFetch(forwarded("/_e/collect?sid=analyze&h=https%3A%2F%2Fevil.example&p=%2Fen%2F&ht=1"), e, ctx, makeDeps());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/gif");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    const [pt] = e.WEB_COUNTER_AE.points;
    expect(pt?.indexes).toEqual(["library"]);
    expect(pt?.blobs[MD.site]).toBe("library");
    expect(pt?.blobs[MD.host]).toBe("https://library.emunas.com");
    expect(pt?.blobs[MD.path]).toBe("/en/");
    expect(pt?.doubles[0]).toBe(1); // newVisitor from ht=1
  });

  it("refuses an unknown or missing site with 403 and writes nothing", async () => {
    const e = makeEnv();
    for (const site of ["evil", "", null]) {
      const res = await collectorFetch(forwarded("/_e/collect?p=%2F", { site }), e, ctx, makeDeps());
      expect(res.status).toBe(403);
    }
    expect(e.WEB_COUNTER_AE.points).toHaveLength(0);
  });

  it("404s other paths and 405s wrong methods", async () => {
    const e = makeEnv();
    expect((await collectorFetch(forwarded("/_e/tracker.js"), e, ctx, makeDeps())).status).toBe(404);
    expect((await collectorFetch(forwarded("/collect"), e, ctx, makeDeps())).status).toBe(404);
    expect((await collectorFetch(forwarded("/_e/collect", { method: "POST", body: "x" }), e, ctx, makeDeps())).status).toBe(405);
    expect((await collectorFetch(forwarded("/_e/event", { method: "GET" }), e, ctx, makeDeps())).status).toBe(405);
  });
});

describe("Collector: drops", () => {
  const cases: [string, Parameters<typeof forwarded>[1]][] = [
    ["bot user agent", { ua: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" }],
    ["HeadlessChrome", { ua: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36" }],
    ["no user agent", { ua: null }],
    ["overlong user agent", { ua: `Mozilla/5.0 ${"x".repeat(600)}` }],
    ["Sec-GPC: 1", { headers: { "sec-gpc": "1" } }],
    ["DNT: 1", { headers: { dnt: "1" } }],
  ];
  for (const [name, opts] of cases) {
    it(`${name}: 204 on collect, cache and event, nothing written`, async () => {
      const e = makeEnv();
      const body = JSON.stringify({ v: 1, ui: "en", ev: [{ n: "transcript_open", p: "/" }] });
      for (const path of ["/_e/collect?p=%2F", "/_e/cache"]) {
        const res = await collectorFetch(forwarded(path, opts), e, ctx, makeDeps());
        expect(res.status).toBe(204);
      }
      const res = await collectorFetch(forwarded("/_e/event", { ...opts, body }), e, ctx, makeDeps());
      expect(res.status).toBe(204);
      expect(e.WEB_COUNTER_AE.points).toHaveLength(0);
      expect(e.EVENTS_AE.points).toHaveLength(0);
    });
  }

  it("rate-limits per site + IP with 429", async () => {
    const e = makeEnv();
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) statuses.push((await collectorFetch(forwarded("/_e/cache", { ip }), e, ctx, makeDeps())).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses).toContain(429);
    // Another site from the same IP has its own bucket.
    expect((await collectorFetch(forwarded("/_e/cache", { ip, site: "home" }), e, ctx, makeDeps())).status).toBe(200);
  });
});

describe("Collector: pageview query and Counterscale", () => {
  it("caps each passed key and drops unknown keys and a bad ht", async () => {
    const e = makeEnv();
    const long = (n: number) => "a".repeat(n + 50);
    const qs = new URLSearchParams({
      p: `/${long(QUERY_CAPS["p"] ?? 0)}`,
      r: `https://ref.example/${long(QUERY_CAPS["r"] ?? 0)}`,
      us: long(128),
      um: long(128),
      uc: long(128),
      ut: long(128),
      uco: long(128),
      ht: "99",
      x: "dropped",
    });
    const res = await collectorFetch(forwarded(`/_e/collect?${qs.toString()}`), e, ctx, makeDeps());
    expect(res.status).toBe(200);
    const b = e.WEB_COUNTER_AE.points[0]?.blobs ?? [];
    expect(b[MD.path]).toHaveLength(512);
    expect(b[MD.referrer]).toHaveLength(512);
    for (const k of ["us", "um", "uc", "ut", "uco"] as const) expect(b[MD[k]]).toHaveLength(128);
    // ht=99 is dropped, so Counterscale falls back to If-Modified-Since (none: a new visitor).
    expect(e.WEB_COUNTER_AE.points[0]?.doubles[0]).toBe(1);
    expect(b.join("|")).not.toContain("dropped");
  });

  it("keeps a browser pathname (percent-encoded, with + and =) intact through Counterscale's own decoder", async () => {
    const e = makeEnv();
    // The tracker sends location.pathname, which the browser has already percent-encoded.
    const path = new URL("https://library.emunas.com/he/שיעור/a+b=c/").pathname;
    await collectorFetch(forwarded(`/_e/collect?p=${encodeURIComponent(path)}&ht=2`), e, ctx, makeDeps());
    expect(e.WEB_COUNTER_AE.points[0]?.blobs[MD.path]).toBe(path);
  });

  it("passes cf.country to Counterscale (metricsDataset blob4)", async () => {
    const e = makeEnv();
    await collectorFetch(forwarded("/_e/collect?p=%2F&ht=1", { country: "IL" }), e, ctx, makeDeps());
    await collectorFetch(forwarded("/_e/collect?p=%2F&ht=1", { country: "not-a-country" }), e, ctx, makeDeps());
    await collectorFetch(forwarded("/_e/collect?p=%2F&ht=1"), e, ctx, makeDeps());
    expect(e.WEB_COUNTER_AE.points.map((p) => p.blobs[MD.country])).toEqual(["IL", "", ""]);
  });

  it("stores the reduced user agent, never the incoming one", async () => {
    const e = makeEnv();
    await collectorFetch(forwarded("/_e/collect?p=%2F&ht=1"), e, ctx, makeDeps());
    const b = e.WEB_COUNTER_AE.points[0]?.blobs ?? [];
    expect(b[MD.ua]).not.toBe(CHROME_WIN);
    expect(b).not.toContain(CHROME_WIN);
    expect(b[MD.browser]).toBe("Chrome");
    expect(b[MD.version]).toBe("131");
  });

  it("/_e/cache counts 1 → 2 → 3 through forwardAnalytics with If-Modified-Since / Last-Modified", async () => {
    const e = makeEnv();
    const ANALYTICS = { fetch: (r: Request) => collectorFetch(r, e, ctx, makeDeps()) };
    const ip = freshIp();
    let lastModified: string | null = null;
    const seen: number[] = [];
    for (let i = 0; i < 3; i++) {
      const headers = new Headers({ "user-agent": CHROME_WIN, "cf-connecting-ip": ip, cookie: "emunas_noanalytics=0" });
      if (lastModified !== null) headers.set("if-modified-since", lastModified);
      const res = await forwardAnalytics(new Request("https://library.emunas.com/_e/cache?sid=library", { headers }), { ANALYTICS }, "library");
      expect(res?.status).toBe(200);
      expect(res?.headers.get("cache-control")).toBe("no-cache");
      lastModified = res?.headers.get("last-modified") ?? null;
      expect(lastModified).not.toBeNull();
      seen.push(((await res?.json()) as { ht: number }).ht);
    }
    expect(seen).toEqual([1, 2, 3]);
    // /cache never writes a pageview.
    expect(e.WEB_COUNTER_AE.points).toHaveLength(0);
  });
});
