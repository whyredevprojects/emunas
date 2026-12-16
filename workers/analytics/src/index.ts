/**
 * emunas-analytics: Counterscale 3.4.1 from npm, unmodified, behind this wrapper
 * (cs-plan 01-backend §1, 00-decisions D1/D3, owner decisions 2026-12-11).
 *
 * - Default `fetch`, the public host `stats.<domain>`: the Counterscale dashboard only, after a
 *   Cloudflare Access check (`verifyAccess`; refused while ACCESS_TEAM_DOMAIN / ACCESS_AUD are
 *   empty). Collector and tracker paths are 404 here. With COLLECT_HOST "on", the host
 *   `e.<domain>` is the option A collector (Origin checked against the production hosts); with it
 *   off (the default) that host is 404 throughout.
 * - Named entrypoint `Collector`: reached only through the site Workers' `ANALYTICS` service
 *   binding; `/_e/collect`, `/_e/cache`, `/_e/event` (./collector.ts).
 * - `/insights` (./insights/): our dashboard of the custom events and the D1 rollup, after the same
 *   Access check; `/` redirects there. Counterscale's pageview dashboard stays at `/dashboard`.
 * - `/admin-redirect` (the dashboard's Admin link) goes to this Worker's page in the Cloudflare
 *   dashboard; Counterscale's own sends it to a Worker named "counterscale".
 * - `scheduled` (cron "17 3 * * *"): the daily D1 rollup and the salt cleanup (./rollup.ts).
 *   Counterscale's own `scheduled` (its R2 rollup) is never called.
 */
import { WorkerEntrypoint } from "cloudflare:workers";
import counterscale from "counterscale-worker";
import { verifyAccess } from "@emunas/access";
import { CACHE_ENDPOINT, CACHE_PATH, COLLECT_ENDPOINT, COLLECT_PATH, EVENT_ENDPOINT, EVENT_PATH, isSiteId, type SiteId } from "@emunas/analytics";
import { COUNTRY_HEADER, IP_HEADER, SITE_HEADER } from "@emunas/analytics/worker";
import { COLLECT_SUBDOMAIN, normalizeOrigin, productionHosts } from "@emunas/links";
import { handleCollector, type CollectorDeps, type Endpoint } from "./collector.ts";
import type { Env } from "./env.ts";
import { INSIGHTS_PATH, insightsFetch, isInsightsPath } from "./insights/index.ts";
import { runDaily } from "./rollup.ts";
import { SaltStore } from "./visitor.ts";

const DEPS: CollectorDeps = { counterscale, salts: new SaltStore() };

/** Paths never served on the public host: Counterscale's collector, cache and tracker script, and ours. */
export const BLOCKED_PUBLIC_PATH = /^\/(?:collect|cache|event|_e(?:\/.*)?|[^/]*\.js)\/?$/i;

const ENTRY_PATHS: Readonly<Record<string, Endpoint>> = { [COLLECT_PATH]: "collect", [CACHE_PATH]: "cache", [EVENT_PATH]: "event" };
const HOST_PATHS: Readonly<Record<string, Endpoint>> = { [COLLECT_ENDPOINT]: "collect", [CACHE_ENDPOINT]: "cache", [EVENT_ENDPOINT]: "event" };

const notFound = (): Response => new Response("Not Found", { status: 404 });

/** Counterscale's "Admin" link; its own redirect names a Worker called "counterscale". */
export const ADMIN_PATH = "/admin-redirect";

/** The Cloudflare dashboard page of this Worker (`?to=/:account/…` lets the dashboard pick the account if the id is unset). */
export function adminUrl(env: Pick<Env, "CF_ACCOUNT_ID" | "WORKER_NAME">): string {
  const page = `workers/services/view/${encodeURIComponent(env.WORKER_NAME)}/production`;
  const account = env.CF_ACCOUNT_ID;
  return account === undefined || account === "" ? `https://dash.cloudflare.com/?to=/:account/${page}` : `https://dash.cloudflare.com/${encodeURIComponent(account)}/${page}`;
}
const nonEmpty = (v: string | null): string | null => (v === null || v === "" ? null : v);

/** The `Collector` entrypoint's handling, as a function for tests. */
export async function collectorFetch(request: Request, env: Env, ctx: ExecutionContext, deps: CollectorDeps = DEPS): Promise<Response> {
  const site = request.headers.get(SITE_HEADER);
  if (!isSiteId(site)) return new Response(null, { status: 403 });
  const endpoint = ENTRY_PATHS[new URL(request.url).pathname];
  if (endpoint === undefined) return notFound();
  const meta = { site, ip: nonEmpty(request.headers.get(IP_HEADER)), country: nonEmpty(request.headers.get(COUNTRY_HEADER)) };
  return handleCollector(request, endpoint, meta, env, ctx, deps);
}

/** The option A collector host `e.<domain>`, or null when it is off or the domain is unusable. */
function collectHost(env: Env): string | null {
  if (env.COLLECT_HOST !== "on" || env.EMUNAS_DOMAIN === "") return null;
  try {
    return `${COLLECT_SUBDOMAIN}.${new URL(productionHosts(env.EMUNAS_DOMAIN).home).hostname}`;
  } catch {
    return null;
  }
}

/** The site whose production origin sent the request (option A), or null. */
function siteOfOrigin(origin: string | null, env: Env): SiteId | null {
  if (origin === null) return null;
  let o: string;
  try {
    o = normalizeOrigin(origin);
  } catch {
    return null;
  }
  const hosts = productionHosts(env.EMUNAS_DOMAIN);
  if (o === hosts.home) return "home";
  if (o === hosts.quiet) return "library";
  if (o === hosts.live) return "analyze";
  return null;
}

async function collectHostFetch(request: Request, env: Env, ctx: ExecutionContext, deps: CollectorDeps): Promise<Response> {
  const endpoint = HOST_PATHS[new URL(request.url).pathname];
  if (endpoint === undefined) return notFound();
  const origin = request.headers.get("origin");
  const site = siteOfOrigin(origin, env);
  if (site === null || origin === null) return new Response(null, { status: 403 });
  const cf = (request as { cf?: { country?: unknown } }).cf;
  const meta = {
    site,
    ip: nonEmpty(request.headers.get("cf-connecting-ip")),
    country: typeof cf?.country === "string" ? cf.country : null,
  };
  const res = await handleCollector(request, endpoint, meta, env, ctx, deps);
  const headers = new Headers(res.headers);
  headers.set("access-control-allow-origin", origin);
  headers.set("vary", "Origin");
  return new Response(res.body, { status: res.status, headers });
}

/** The public handler (see module doc), as a function for tests. */
export async function publicFetch(request: Request, env: Env, ctx: ExecutionContext, deps: CollectorDeps = DEPS): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname.startsWith(`${COLLECT_SUBDOMAIN}.`)) {
    const host = collectHost(env);
    return host !== null && url.hostname === host ? collectHostFetch(request, env, ctx, deps) : notFound();
  }
  if (BLOCKED_PUBLIC_PATH.test(url.pathname)) return notFound();
  if (env.ACCESS_TEAM_DOMAIN === "" || env.ACCESS_AUD === "") return new Response("Forbidden", { status: 403 });
  const access = await verifyAccess(request, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
  if (!access.ok) return new Response(access.status === 401 ? "Unauthorized" : "Forbidden", { status: access.status });
  if (url.pathname === ADMIN_PATH) return Response.redirect(adminUrl(env), 302);
  if (url.pathname === "/" || url.pathname === "") return Response.redirect(new URL(INSIGHTS_PATH, url).toString(), 302);
  if (isInsightsPath(url.pathname)) return insightsFetch(request, env);
  return deps.counterscale.fetch(request, env, ctx);
}

export default {
  fetch: (request, env, ctx) => publicFetch(request, env, ctx),
  scheduled(controller, env, ctx) {
    ctx.waitUntil(runDaily(env, new Date(controller.scheduledTime)));
  },
} satisfies ExportedHandler<Env>;

/** Reached only through the sites' `ANALYTICS` service binding (entrypoint "Collector"). */
export class Collector extends WorkerEntrypoint<Env> {
  override fetch(request: Request): Promise<Response> {
    return collectorFetch(request, this.env, this.ctx);
  }
}
