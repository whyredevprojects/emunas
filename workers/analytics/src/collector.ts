/**
 * The collector: pageviews (Counterscale's /collect and /cache) and custom events (/event).
 *
 * Reached through the `Collector` entrypoint (./index.ts) from the site Workers' `ANALYTICS`
 * service binding (`forwardAnalytics` in `@emunas/analytics/worker`, which sets the site, country
 * and IP headers), or, only when COLLECT_HOST is "on", on the option A host `e.<domain>`.
 *
 * For every request:
 * - wrong method: 405; bot or empty/overlong user agent, `Sec-GPC: 1` or `DNT: 1`: 204, nothing
 *   written;
 * - rate limit per site + IP (the IP is the key only): 429.
 *
 * Pageviews: the request is rebuilt for Counterscale with `sid` and `h` forced (never the
 * client's), only Counterscale's own query keys, each capped; the reduced user agent (./ua.ts),
 * never the real one; `If-Modified-Since` (the cookieless /cache hit counter) and `cf.country`.
 * The response keeps Counterscale's status, body, `Last-Modified` and cache headers.
 *
 * Events: `parseBatch` → `toPoint` → `EVENTS_AE.writeDataPoint`, one point per event, each with the
 * daily visitor hash (./visitor.ts); 204.
 */
import { MAX_BODY_BYTES, isBotUA, type SiteId } from "@emunas/analytics";
import { toPoint } from "@emunas/analytics/server";
import { parseBatch } from "@emunas/analytics/validate";
import type { Env } from "./env.ts";
import { reduceUA } from "./ua.ts";
import { utcDay, visitorHash, type SaltStore } from "./visitor.ts";

export type Endpoint = "collect" | "cache" | "event";

/** What the caller (entrypoint or option A host) established about the request. */
export interface CollectorMeta {
  readonly site: SiteId;
  readonly ip: string | null;
  readonly country: string | null;
}

export interface CounterscaleHandler {
  fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response>;
}

export interface CollectorDeps {
  readonly counterscale: CounterscaleHandler;
  readonly salts: SaltStore;
  readonly now?: () => number;
}

const METHOD: Readonly<Record<Endpoint, string>> = { collect: "GET", cache: "GET", event: "POST" };

/** Counterscale's /collect query keys we pass on, with their caps (characters). `sid`/`h` are forced. */
export const QUERY_CAPS: Readonly<Record<string, number>> = { p: 512, r: 512, us: 128, um: 128, uc: 128, ut: 128, uco: 128 };
const HT_RE = /^[1-9]$/;

/** Response headers kept from Counterscale. */
const KEEP_RESPONSE_HEADERS = ["content-type", "cache-control", "last-modified", "expires", "pragma"] as const;

/** The internal origin of rebuilt requests; Counterscale routes on the path only. */
const INTERNAL_ORIGIN = "https://counterscale.internal";

const cap = (s: string, n: number): string => [...s].slice(0, n).join("");

/** Counterscale's own parser splits on `&`/`=` and decodes with decodeURIComponent, so encode the same way. */
function query(params: ReadonlyArray<readonly [string, string]>): string {
  return params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
}

/** The Counterscale request for a pageview endpoint (see module doc). */
export function counterscaleRequest(request: Request, endpoint: "collect" | "cache", meta: CollectorMeta, ua: string): Request {
  const src = new URL(request.url);
  const params: [string, string][] = [["sid", meta.site]];
  if (endpoint === "collect") {
    params.push(["h", `${src.protocol}//${src.hostname}`]);
    for (const [key, max] of Object.entries(QUERY_CAPS)) {
      const v = src.searchParams.get(key);
      if (v !== null && v !== "") params.push([key, cap(v, max)]);
    }
    const ht = src.searchParams.get("ht");
    if (ht !== null && HT_RE.test(ht)) params.push(["ht", ht]);
  }
  const headers = new Headers({ "user-agent": reduceUA(ua) });
  const ims = request.headers.get("if-modified-since");
  if (ims !== null && ims.length <= 64) headers.set("if-modified-since", ims);
  // Counterscale reads the country from `request.cf` (its `context.cloudflare.cf`); workerd keeps a
  // `cf` object given in RequestInit (test/collector.test.ts checks it reaches Analytics Engine).
  const cf = meta.country !== null && /^[A-Z]{2}$/.test(meta.country) ? { country: meta.country } : {};
  return new Request(`${INTERNAL_ORIGIN}/${endpoint}?${query(params)}`, { method: "GET", headers, cf } as RequestInit);
}

async function readCapped(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_BODY_BYTES) return null;
  return new TextDecoder().decode(buf);
}

async function handleEvent(request: Request, env: Env, meta: CollectorMeta, ua: string, deps: CollectorDeps): Promise<Response> {
  const body = await readCapped(request);
  if (body === null) return new Response(null, { status: 413 });
  const batch = parseBatch(meta.site, body);
  if (batch === null) return new Response(null, { status: 400 });
  if (batch.ev.length === 0) return new Response(null, { status: 204 });
  let vh: string | null = null;
  if (meta.ip !== null) {
    try {
      const salt = await deps.salts.get(env.DB, utcDay(deps.now?.() ?? Date.now()));
      vh = await visitorHash(salt, meta.ip, ua);
    } catch (err) {
      // Events still count without a vh; the D1 outage is logged.
      console.error("analytics: daily salt unavailable", err instanceof Error ? err.message : String(err));
    }
  }
  for (const event of batch.ev) {
    env.EVENTS_AE.writeDataPoint(toPoint(event, { site: meta.site, ui: batch.ui, country: meta.country, ua, visitorHash: vh }));
  }
  return new Response(null, { status: 204 });
}

/** One collector request (see module doc). */
export async function handleCollector(
  request: Request,
  endpoint: Endpoint,
  meta: CollectorMeta,
  env: Env,
  ctx: ExecutionContext,
  deps: CollectorDeps,
): Promise<Response> {
  const method = METHOD[endpoint];
  if (request.method !== method) return new Response(null, { status: 405, headers: { allow: method } });
  const ua = request.headers.get("user-agent");
  if (ua === null || isBotUA(ua)) return new Response(null, { status: 204 });
  if (request.headers.get("sec-gpc") === "1" || request.headers.get("dnt") === "1") return new Response(null, { status: 204 });
  const { success } = await env.RATE.limit({ key: `${meta.site}:${meta.ip ?? "-"}` });
  if (!success) return new Response(null, { status: 429 });

  if (endpoint === "event") return handleEvent(request, env, meta, ua, deps);

  const upstream = await deps.counterscale.fetch(counterscaleRequest(request, endpoint, meta, ua), env, ctx);
  const headers = new Headers();
  for (const name of KEEP_RESPONSE_HEADERS) {
    const v = upstream.headers.get(name);
    if (v !== null) headers.set(name, v);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
