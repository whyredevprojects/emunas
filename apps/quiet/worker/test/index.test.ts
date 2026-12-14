import { CACHE_PATH, COLLECT_PATH, EVENT_PATH, STATS_PREFIX } from "@emunas/analytics";
import { SITE_HEADER } from "@emunas/analytics/worker";
import { describe, expect, it } from "vitest";
import worker, { SITE, type Env } from "../index.ts";

function env(upstream: () => Response = () => new Response(null, { status: 204 })) {
  const analytics: Request[] = [];
  const assets: Request[] = [];
  const e: Env = {
    ANALYTICS: {
      fetch: (r) => {
        analytics.push(r);
        return Promise.resolve(upstream());
      },
    },
    ASSETS: {
      fetch: (r) => {
        assets.push(r);
        return Promise.resolve(new Response("not found page", { status: 404, headers: { "content-type": "text/html" } }));
      },
    },
  };
  return { e, analytics, assets };
}

const HOST = "https://library.example.org";

describe("emunas-quiet Worker", () => {
  it("forwards the three analytics paths to ANALYTICS as the library site", async () => {
    const { e, analytics, assets } = env();
    for (const [path, method] of [
      [`${COLLECT_PATH}?sid=analyze&p=%2Fen%2F`, "GET"],
      [`${CACHE_PATH}?sid=library`, "GET"],
      [EVENT_PATH, "POST"],
    ] as const) {
      const init: RequestInit = method === "POST" ? { method, body: '{"v":1,"ui":"en","ev":[]}' } : { method };
      const res = await worker.fetch(new Request(`${HOST}${path}`, init), e);
      expect(res.status, path).toBe(204);
    }
    expect(SITE).toBe("library");
    expect(analytics.map((r) => [r.method, new URL(r.url).pathname, r.headers.get(SITE_HEADER)])).toEqual([
      ["GET", COLLECT_PATH, "library"],
      ["GET", CACHE_PATH, "library"],
      ["POST", EVENT_PATH, "library"],
    ]);
    expect(assets).toEqual([]);
  });

  it("passes the /cache answer and its Last-Modified back", async () => {
    const lm = "Thu, 10 Dec 2026 00:00:00 GMT";
    const { e } = env(() => new Response('{"ht":2}', { headers: { "content-type": "application/json", "last-modified": lm, "set-cookie": "x=1" } }));
    const res = await worker.fetch(new Request(`${HOST}${CACHE_PATH}?sid=library`, { headers: { "if-modified-since": lm } }), e);
    expect(await res.json()).toEqual({ ht: 2 });
    expect(res.headers.get("last-modified")).toBe(lm);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("refuses a wrong method", async () => {
    const { e, analytics } = env();
    expect((await worker.fetch(new Request(`${HOST}${EVENT_PATH}`), e)).status).toBe(405);
    expect((await worker.fetch(new Request(`${HOST}${COLLECT_PATH}`, { method: "POST", body: "x" }), e)).status).toBe(405);
    expect(analytics).toEqual([]);
  });

  it("serves any other path from the assets (another /_e/ path gets the 404 page)", async () => {
    const { e, analytics, assets } = env();
    for (const path of [`${STATS_PREFIX}/other`, `${STATS_PREFIX}/`, "/en/", "/"]) {
      const res = await worker.fetch(new Request(`${HOST}${path}`), e);
      expect(res.status, path).toBe(404);
    }
    expect(analytics).toEqual([]);
    expect(assets.map((r) => new URL(r.url).pathname)).toEqual([`${STATS_PREFIX}/other`, `${STATS_PREFIX}/`, "/en/", "/"]);
  });
});
