/**
 * The Insights dashboard on stats.<domain> (`/insights`, `/insights/events/<name>`): the custom
 * events that Counterscale's dashboard does not show. Served by the wrapper after the same
 * Cloudflare Access check as the Counterscale dashboard (../index.ts `publicFetch`).
 *
 * GET only, no script, no outside request (CSP `default-src 'none'`), never cached.
 */
import { isEventName } from "@emunas/analytics";
import type { Env } from "../env.ts";
import type { Fetch } from "../rollup.ts";
import { loadEvent, loadOverview, parseParams } from "./data.ts";
import { renderEvent, renderOverview } from "./html.ts";
import { EVENT_PATH_RE, INSIGHTS_PATH } from "./paths.ts";

export { INSIGHTS_PATH } from "./paths.ts";

export const INSIGHTS_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** True for the paths this module answers (the rest go to Counterscale). */
export function isInsightsPath(pathname: string): boolean {
  return pathname === INSIGHTS_PATH || pathname === `${INSIGHTS_PATH}/` || pathname.startsWith(`${INSIGHTS_PATH}/`);
}

function html(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": INSIGHTS_CSP,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

export async function insightsFetch(request: Request, env: Env, now: Date = new Date(), fetchImpl: Fetch = fetch): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  const url = new URL(request.url);
  const params = parseParams(url);
  if (url.pathname === INSIGHTS_PATH || url.pathname === `${INSIGHTS_PATH}/`) return html(renderOverview(await loadOverview(env, params, now, fetchImpl)));
  const name = EVENT_PATH_RE.exec(url.pathname)?.[1];
  if (name !== undefined && isEventName(name)) return html(renderEvent(await loadEvent(env, params, name, now, fetchImpl)));
  return new Response("Not Found", { status: 404 });
}
