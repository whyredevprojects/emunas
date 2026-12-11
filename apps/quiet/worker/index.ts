/**
 * emunas-quiet site Worker (Library). The site itself is static: the platform serves dist/
 * without running this code. `run_worker_first: ["/_e/*"]` in wrangler.jsonc sends only the
 * same-origin analytics paths here (cs-plan 00-decisions D1, option B):
 *
 *   GET /_e/collect, GET /_e/cache, POST /_e/event → `forwardAnalytics` (@emunas/analytics/worker)
 *   over the `ANALYTICS` service binding to the `Collector` entrypoint of emunas-analytics, with the
 *   site id "library" set here (the client never chooses it).
 *
 * Any other path under /_e/ is not an analytics path and goes to the assets (the 404 page).
 * Nothing here touches the site's pages, audio or transcript files.
 */
import { forwardAnalytics, type AnalyticsBinding } from "@emunas/analytics/worker";

/** The parts of a Fetcher (the assets binding) this Worker uses. */
export interface FetcherLike {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  ASSETS: FetcherLike;
  ANALYTICS: AnalyticsBinding;
}

/** The analytics site id of Library. */
export const SITE = "library";

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return forwardAnalytics(request, env, SITE) ?? env.ASSETS.fetch(request);
  },
};
