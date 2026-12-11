import { describe, expect, it } from "vitest";
import { MAX_BODY_BYTES } from "../src/events.ts";
import { forwardAnalytics, hasOptOutCookie, isAnalyticsPath, type AnalyticsEnv } from "../src/worker.ts";

function env(response: Response = new Response(null, { status: 204 })) {
  const seen: Request[] = [];
  const e: AnalyticsEnv = {
    ANALYTICS: {
      fetch: (r) => {
        seen.push(r);
        return Promise.resolve(response);
      },
    },
  };
  return { e, seen };
}

const req = (path: string, init: RequestInit & { cf?: { country?: string } } = {}) => {
  const r = new Request(`https://library.emunas.com${path}`, init);
  if (init.cf) Object.defineProperty(r, "cf", { value: init.cf });
  return r;
};

describe("forwardAnalytics", () => {
  it("ignores other paths", () => {
    const { e } = env();
    expect(forwardAnalytics(req("/en/"), e, "library")).toBeNull();
    expect(forwardAnalytics(req("/_e/other"), e, "library")).toBeNull();
    expect(isAnalyticsPath("/_e/collect")).toBe(true);
  });
  it("forwards only the allow-listed headers and sets site, country and IP", async () => {
    const { e, seen } = env();
    const r = req("/_e/collect?sid=evil&p=%2Fen%2F", {
      cf: { country: "IL" },
      headers: {
        "user-agent": "UA",
        "if-modified-since": "Thu, 11 Dec 2026 00:00:00 GMT",
        "sec-gpc": "1",
        cookie: "emunas_theme=dark; session=secret",
        authorization: "Bearer x",
        referer: "https://library.emunas.com/en/",
        "cf-connecting-ip": "203.0.113.7",
        "x-emunas-site": "analyze",
        "x-emunas-ip": "198.51.100.1",
        "x-forwarded-for": "198.51.100.1",
      },
    });
    const res = await forwardAnalytics(r, e, "library");
    expect(res?.status).toBe(204);
    const f = seen[0]!;
    expect(f.url).toBe("https://library.emunas.com/_e/collect?sid=evil&p=%2Fen%2F");
    expect(f.method).toBe("GET");
    expect(Object.fromEntries(f.headers)).toEqual({
      "user-agent": "UA",
      "if-modified-since": "Thu, 11 Dec 2026 00:00:00 GMT",
      "sec-gpc": "1",
      "x-emunas-site": "library",
      "x-emunas-country": "IL",
      "x-emunas-ip": "203.0.113.7",
    });
  });
  it("passes Last-Modified back and drops other response headers", async () => {
    const upstream = new Response('{"ht":2}', {
      status: 200,
      headers: {
        "content-type": "application/json",
        "last-modified": "Thu, 11 Dec 2026 00:00:00 GMT",
        "cache-control": "no-cache",
        "access-control-allow-origin": "*",
        "set-cookie": "x=1",
      },
    });
    const { e } = env(upstream);
    const res = (await forwardAnalytics(req("/_e/cache?sid=library"), e, "library"))!;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"ht":2}');
    expect(Object.fromEntries(res.headers)).toEqual({
      "content-type": "application/json",
      "last-modified": "Thu, 11 Dec 2026 00:00:00 GMT",
      "cache-control": "no-cache",
    });
  });
  it("forwards an event body as is", async () => {
    const { e, seen } = env();
    const body = JSON.stringify({ v: 1, ui: "en", ev: [] });
    await forwardAnalytics(req("/_e/event", { method: "POST", body, headers: { "content-type": "text/plain;charset=UTF-8" } }), e, "analyze");
    expect(seen[0]!.method).toBe("POST");
    expect(await seen[0]!.text()).toBe(body);
    expect(seen[0]!.headers.get("x-emunas-site")).toBe("analyze");
    expect(seen[0]!.headers.get("content-type")).toBe("text/plain;charset=UTF-8");
  });
  it("caps the body", async () => {
    const { e, seen } = env();
    const res = await forwardAnalytics(req("/_e/event", { method: "POST", body: "x".repeat(MAX_BODY_BYTES + 1) }), e, "library");
    expect(res?.status).toBe(413);
    expect(seen).toEqual([]);
    const ok = await forwardAnalytics(req("/_e/event", { method: "POST", body: "x".repeat(MAX_BODY_BYTES) }), e, "library");
    expect(ok?.status).toBe(204);
  });
  it("answers 405 to the wrong method", async () => {
    const { e, seen } = env();
    expect((await forwardAnalytics(req("/_e/event"), e, "library"))?.status).toBe(405);
    expect((await forwardAnalytics(req("/_e/collect", { method: "POST", body: "x" }), e, "library"))?.status).toBe(405);
    expect(seen).toEqual([]);
  });
  it("leaves the country out when cf has none", async () => {
    const { e, seen } = env();
    await forwardAnalytics(req("/_e/cache"), e, "home");
    expect(seen[0]!.headers.has("x-emunas-country")).toBe(false);
    expect(seen[0]!.headers.has("x-emunas-ip")).toBe(false);
  });
});

describe("the opt-out cookie on the server", () => {
  it("recognises the cookie among others, and nothing else", () => {
    expect(hasOptOutCookie("emunas_theme=dark; emunas_noanalytics=1")).toBe(true);
    expect(hasOptOutCookie("emunas_noanalytics=1")).toBe(true);
    expect(hasOptOutCookie("emunas_noanalytics=0")).toBe(false);
    expect(hasOptOutCookie("x_emunas_noanalytics=1")).toBe(false);
    expect(hasOptOutCookie(null)).toBe(false);
  });
  it("writes nothing for an opted-out browser: collect and event answer 204 without reaching the Collector", async () => {
    const { e, seen } = env();
    const cookie = { cookie: "emunas_noanalytics=1" };
    expect((await forwardAnalytics(req("/_e/collect?p=%2F", { headers: cookie }), e, "library"))?.status).toBe(204);
    const post = req("/_e/event", { method: "POST", headers: cookie, body: "{}" });
    expect((await forwardAnalytics(post, e, "library"))?.status).toBe(204);
    expect(seen).toHaveLength(0);
  });
  it("still answers /cache, which writes nothing", async () => {
    const { e, seen } = env(new Response('{"ht":1}', { status: 200 }));
    await forwardAnalytics(req("/_e/cache?sid=library", { headers: { cookie: "emunas_noanalytics=1" } }), e, "library");
    expect(seen).toHaveLength(1);
  });
});
