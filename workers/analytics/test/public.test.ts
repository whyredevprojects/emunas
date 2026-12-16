import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAccessCache } from "@emunas/access";
import worker, { publicFetch } from "../src/index.ts";
import { SaltStore } from "../src/visitor.ts";
import type { CollectorDeps } from "../src/collector.ts";
import { CHROME_WIN, ctx, freshIp, makeDeps, makeEnv, migrate } from "./helpers.ts";

const TEAM = "https://emunas-test.cloudflareaccess.com";
const AUD = "test-aud";

let keyPair: CryptoKeyPair;
let jwk: JsonWebKey;

function b64url(bytes: Uint8Array | string): string {
  const b = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let bin = "";
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function sign(payload: Record<string, unknown>): Promise<string> {
  const head = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keyPair.privateKey, new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
}

const now = () => Math.floor(Date.now() / 1000);
const goodToken = () => sign({ aud: [AUD], iss: TEAM, exp: now() + 300, iat: now(), email: "owner@example.test" });

/** A recording stand-in for Counterscale (the dashboard itself is smoke-tested below with the real one). */
function fakeCounterscale(): CollectorDeps & { seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    salts: new SaltStore(),
    counterscale: {
      fetch: async (r: Request) => {
        seen.push(new URL(r.url).pathname);
        return new Response("dashboard");
      },
    },
  };
}

beforeAll(async () => {
  await migrate();
  const algo = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
  keyPair = (await crypto.subtle.generateKey(algo, true, ["sign", "verify"])) as CryptoKeyPair;
  jwk = (await crypto.subtle.exportKey("jwk", keyPair.publicKey)) as JsonWebKey;
});

beforeEach(() => {
  resetAccessCache();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (...args: Parameters<typeof fetch>) => {
    const req = new Request(...args);
    if (req.url === `${TEAM}/cdn-cgi/access/certs`) return Response.json({ keys: [{ ...jwk, kid: "k1", alg: "RS256", use: "sig" }] });
    if (req.url.startsWith("https://api.cloudflare.com/client/v4/accounts/")) return Response.json({ meta: [], data: [], rows: 0, rows_before_limit_at_least: 0 });
    return new Response("unexpected", { status: 500 });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const stats = (path: string, headers: Record<string, string> = {}) => new Request(`https://stats.emunas.com${path}`, { headers });

describe("public host: stats.<domain>", () => {
  it("404s collector, cache, event and tracker paths, even with a valid Access token", async () => {
    const e = makeEnv();
    const deps = fakeCounterscale();
    const token = await goodToken();
    for (const path of ["/collect?sid=library", "/cache?sid=library", "/event", "/tracker.js", "/counterscale.js", "/_e/collect", "/_e/event", "/COLLECT", "/collect/"]) {
      const res = await publicFetch(stats(path, { "cf-access-jwt-assertion": token }), e, ctx, deps);
      expect(res.status, path).toBe(404);
    }
    expect(deps.seen).toEqual([]);
  });

  it("Admin link: this Worker's page in the Cloudflare dashboard, after Access", async () => {
    const deps = fakeCounterscale();
    const token = await goodToken();
    const withId = await publicFetch(stats("/admin-redirect", { "cf-access-jwt-assertion": token }), makeEnv({ CF_ACCOUNT_ID: "acc123" }), ctx, deps);
    expect(withId.status).toBe(302);
    expect(withId.headers.get("location")).toBe("https://dash.cloudflare.com/acc123/workers/services/view/emunas-analytics/production");
    const staging = await publicFetch(stats("/admin-redirect", { "cf-access-jwt-assertion": token }), makeEnv({ WORKER_NAME: "emunas-analytics-staging" }), ctx, deps);
    expect(staging.headers.get("location")).toBe("https://dash.cloudflare.com/?to=/:account/workers/services/view/emunas-analytics-staging/production");
    expect((await publicFetch(stats("/admin-redirect"), makeEnv(), ctx, deps)).status).toBe(401);
    expect(deps.seen).toEqual([]);
  });

  it("401 without an Access token, 403 with a bad one", async () => {
    const e = makeEnv();
    const deps = fakeCounterscale();
    expect((await publicFetch(stats("/dashboard"), e, ctx, deps)).status).toBe(401);
    expect((await publicFetch(stats("/dashboard", { "cf-access-jwt-assertion": "a.b.c" }), e, ctx, deps)).status).toBe(403);
    const expired = await sign({ aud: [AUD], iss: TEAM, exp: now() - 10, iat: now() - 100 });
    expect((await publicFetch(stats("/dashboard", { "cf-access-jwt-assertion": expired }), e, ctx, deps)).status).toBe(403);
    const wrongAud = await sign({ aud: ["other"], iss: TEAM, exp: now() + 300, iat: now() });
    expect((await publicFetch(stats("/", { "cf-access-jwt-assertion": wrongAud }), e, ctx, deps)).status).toBe(403);
    expect(deps.seen).toEqual([]);
  });

  it("fails closed while Access is not configured, whatever the token", async () => {
    const deps = fakeCounterscale();
    const token = await goodToken();
    for (const over of [{ ACCESS_TEAM_DOMAIN: "" }, { ACCESS_AUD: "" }]) {
      const res = await publicFetch(stats("/dashboard", { "cf-access-jwt-assertion": token }), makeEnv(over), ctx, deps);
      expect(res.status).toBe(403);
    }
    expect(deps.seen).toEqual([]);
  });

  it("passes a request with a valid token to Counterscale, resources included", async () => {
    const e = makeEnv();
    const deps = fakeCounterscale();
    const token = await goodToken();
    for (const path of ["/dashboard?site=library", "/resources/browser?site=library"]) {
      const res = await publicFetch(stats(path, { "cf-access-jwt-assertion": token }), e, ctx, deps);
      expect(res.status).toBe(200);
    }
    expect(deps.seen).toEqual(["/dashboard", "/resources/browser"]);
  });

  it("serves Insights after Access: / redirects there, Counterscale never sees it", async () => {
    const e = makeEnv();
    const deps = fakeCounterscale();
    const token = await goodToken();
    const root = await publicFetch(stats("/", { "cf-access-jwt-assertion": token }), e, ctx, deps);
    expect(root.status).toBe(302);
    expect(root.headers.get("location")).toBe("https://stats.emunas.com/insights");
    for (const path of ["/insights", "/insights/events/play_start?days=7"]) {
      const res = await publicFetch(stats(path, { "cf-access-jwt-assertion": token }), e, ctx, deps);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    }
    expect((await publicFetch(stats("/insights/events/nope", { "cf-access-jwt-assertion": token }), e, ctx, deps)).status).toBe(404);
    expect(deps.seen).toEqual([]);
    for (const path of ["/", "/insights", "/insights/events/play_start"]) {
      expect((await publicFetch(stats(path), e, ctx, deps)).status, path).toBe(401);
      expect((await publicFetch(stats(path, { "cf-access-jwt-assertion": "a.b.c" }), e, ctx, deps)).status, path).toBe(403);
    }
  });

  it("the real Counterscale dashboard renders behind the check (one React, password login off)", async () => {
    const e = makeEnv({ CF_ACCOUNT_ID: "acc", CF_BEARER_TOKEN: "tok" });
    const token = await goodToken();
    const req = stats("/dashboard?site=library&interval=today", { "cf-access-jwt-assertion": token });
    const res = await worker.fetch(req as Request<unknown, IncomingRequestCfProperties>, e, ctx);
    const html = await res.text();
    expect(res.status, html.slice(0, 500)).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(html).toContain("Counterscale");
    expect(html).not.toMatch(/Invalid hook call/);
  });
});

describe("option A: collector host e.<domain>", () => {
  const eReq = (path: string, origin: string | null, ua = CHROME_WIN) => {
    const headers = new Headers({ "user-agent": ua, "cf-connecting-ip": freshIp() });
    if (origin !== null) headers.set("origin", origin);
    return new Request(`https://e.emunas.com${path}`, { headers });
  };

  it("is off by default: everything on e.<domain> is 404", async () => {
    const e = makeEnv();
    for (const path of ["/collect?p=%2F", "/cache", "/event", "/dashboard"]) {
      expect((await publicFetch(eReq(path, "https://library.emunas.com"), e, ctx, makeDeps())).status).toBe(404);
    }
    expect(e.WEB_COUNTER_AE.points).toHaveLength(0);
  });

  it("with COLLECT_HOST=on: the site comes from a production Origin, with CORS for that origin", async () => {
    const e = makeEnv({ COLLECT_HOST: "on" });
    const res = await publicFetch(eReq("/collect?sid=library&p=%2Fen%2F&ht=1", "https://analyze.emunas.com"), e, ctx, makeDeps());
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://analyze.emunas.com");
    expect(e.WEB_COUNTER_AE.points[0]?.indexes).toEqual(["analyze"]);
    const cache = await publicFetch(eReq("/cache", "https://emunas.com"), e, ctx, makeDeps());
    expect(await cache.json()).toEqual({ ht: 1 });
  });

  it("with COLLECT_HOST=on: a foreign, malformed or missing Origin is 403; other paths 404", async () => {
    const e = makeEnv({ COLLECT_HOST: "on" });
    for (const origin of ["https://evil.example", "https://library.emunas.com.evil.example", "http://library.emunas.com", "null", null]) {
      expect((await publicFetch(eReq("/collect?p=%2F", origin), e, ctx, makeDeps())).status, String(origin)).toBe(403);
    }
    expect((await publicFetch(eReq("/dashboard", "https://library.emunas.com"), e, ctx, makeDeps())).status).toBe(404);
    expect((await publicFetch(eReq("/_e/collect", "https://library.emunas.com"), e, ctx, makeDeps())).status).toBe(404);
    expect(e.WEB_COUNTER_AE.points).toHaveLength(0);
  });

  it("with COLLECT_HOST=on: the same drops apply (GPC)", async () => {
    const e = makeEnv({ COLLECT_HOST: "on" });
    const req = eReq("/collect?p=%2F", "https://library.emunas.com");
    req.headers.set("sec-gpc", "1");
    expect((await publicFetch(req, e, ctx, makeDeps())).status).toBe(204);
    expect(e.WEB_COUNTER_AE.points).toHaveLength(0);
  });
});
