/**
 * `forwardAnalytics`: the site Workers' same-origin `/_e/*` forward to the analytics Worker's
 * `Collector` entrypoint over the `ANALYTICS` service binding (00-decisions D1, D11).
 *
 * - Only `GET /_e/collect`, `GET /_e/cache` and `POST /_e/event`; other methods get 405.
 * - A fresh request with an allow-list of headers: `user-agent`, `if-modified-since`,
 *   `content-type`, `sec-gpc`, `dnt`. Cookies, `authorization`, `referer` and the rest are never
 *   forwarded.
 * - Three headers set here, never taken from the client: `x-emunas-site` (the site id, which
 *   overrides any `sid` the client sent), `x-emunas-country` (`request.cf.country`) and
 *   `x-emunas-ip` (`cf-connecting-ip`). The IP travels in that header only, never in a body or a
 *   URL. The Collector uses it transiently for the rate limit and for the daily visitor hash
 *   (SHA-256 of a daily salt, the IP and the user agent), and never stores it.
 * - Event bodies are capped at `MAX_BODY_BYTES` (413 above).
 * - The response keeps its status and body, and only `content-type`, `cache-control` and
 *   `last-modified` (the cookieless `/cache` counter relies on If-Modified-Since/Last-Modified).
 */
import { CACHE_PATH, COLLECT_PATH, EVENT_PATH, MAX_BODY_BYTES, OPT_OUT_COOKIE, type SiteId } from "./events.ts";

/** Header names shared with the analytics Worker. */
export const SITE_HEADER = "x-emunas-site";
export const COUNTRY_HEADER = "x-emunas-country";
export const IP_HEADER = "x-emunas-ip";

/** Request headers passed through from the browser. */
export const FORWARDED_REQUEST_HEADERS = ["user-agent", "if-modified-since", "content-type", "sec-gpc", "dnt"] as const;
/** Response headers passed back to the browser. */
export const FORWARDED_RESPONSE_HEADERS = ["content-type", "cache-control", "last-modified"] as const;

/** The service binding (`Fetcher`) as far as it is used here. */
export interface AnalyticsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface AnalyticsEnv {
  readonly ANALYTICS: AnalyticsBinding;
}

const METHOD: Readonly<Record<string, string>> = { [COLLECT_PATH]: "GET", [CACHE_PATH]: "GET", [EVENT_PATH]: "POST" };

/** True for the three forwarded paths. */
export function isAnalyticsPath(pathname: string): boolean {
  return Object.hasOwn(METHOD, pathname);
}

async function readCapped(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_BODY_BYTES) return null;
  return new TextDecoder().decode(buf);
}

/** Forwards `/_e/*` (see module doc); null for any other path, so the caller serves it as usual. */
export function forwardAnalytics(request: Request, env: AnalyticsEnv, site: SiteId): Promise<Response> | null {
  const url = new URL(request.url);
  if (!isAnalyticsPath(url.pathname)) return null;
  return forward(request, url, env, site);
}

const OPT_OUT_RE = new RegExp(`(?:^|;\\s*)${OPT_OUT_COOKIE}=1(?:;|$)`);

/** True when the request carries the opt-out cookie (the cookie itself is never forwarded). */
export function hasOptOutCookie(cookieHeader: string | null): boolean {
  return cookieHeader !== null && OPT_OUT_RE.test(cookieHeader);
}

async function forward(request: Request, url: URL, env: AnalyticsEnv, site: SiteId): Promise<Response> {
  const method = METHOD[url.pathname];
  if (request.method !== method) return new Response(null, { status: 405, headers: { allow: method ?? "GET" } });
  // An opted-out browser writes nothing, even from a page opened before the opt-out. `/cache` writes
  // nothing either way and its answer keeps the tracker's request well-formed, so it still goes through.
  if (url.pathname !== CACHE_PATH && hasOptOutCookie(request.headers.get("cookie"))) {
    return new Response(null, { status: 204 });
  }
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const v = request.headers.get(name);
    if (v !== null) headers.set(name, v);
  }
  headers.set(SITE_HEADER, site);
  const country = (request as { cf?: { country?: unknown } }).cf?.country;
  if (typeof country === "string" && country !== "") headers.set(COUNTRY_HEADER, country);
  const ip = request.headers.get("cf-connecting-ip");
  if (ip !== null && ip !== "") headers.set(IP_HEADER, ip);
  let body: string | undefined;
  if (method === "POST") {
    const text = await readCapped(request);
    if (text === null) return new Response(null, { status: 413 });
    body = text;
  }
  const upstream = await env.ANALYTICS.fetch(
    new Request(url.toString(), body === undefined ? { method, headers } : { method, headers, body }),
  );
  const out = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const v = upstream.headers.get(name);
    if (v !== null) out.set(name, v);
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
