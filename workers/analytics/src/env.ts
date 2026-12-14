/**
 * Bindings, vars and secrets of emunas-analytics (wrangler.jsonc). Counterscale reads the same
 * env object: WEB_COUNTER_AE, ASSETS, CF_AUTH_ENABLED, CF_STORAGE_ENABLED, CF_ACCOUNT_ID and
 * CF_BEARER_TOKEN.
 */
export interface Env {
  /** Counterscale's prebuilt dashboard assets (dist/client, copied by scripts/copy-assets.ts). */
  readonly ASSETS: Fetcher;
  /** Pageviews, written by Counterscale: `metricsDataset` (`metricsDataset_staging`). */
  readonly WEB_COUNTER_AE: AnalyticsEngineDataset;
  /** Custom events, written by the Collector: `emunas_events` (`emunas_events_staging`). */
  readonly EVENTS_AE: AnalyticsEngineDataset;
  /** Per site + client IP; the IP is the key only and is never stored. */
  readonly RATE: RateLimit;
  /** D1 `emunas-analytics`: the daily salts and the daily rollup tables (migrations/). */
  readonly DB: D1Database;

  /** "false": Counterscale's R2 rollup stays off (its cron is not wired; ours is `scheduled`). */
  readonly CF_STORAGE_ENABLED: string;
  /** "false": Counterscale's password login is off; Cloudflare Access plus `verifyAccess` guard the dashboard. */
  readonly CF_AUTH_ENABLED: string;
  /** Cloudflare Access application on stats.<domain>; empty = every dashboard request is refused. */
  readonly ACCESS_TEAM_DOMAIN: string;
  readonly ACCESS_AUD: string;
  /** Dataset names as the AE SQL API sees them (same as the bindings'), for the rollup queries. */
  readonly AE_PAGEVIEWS_DATASET: string;
  readonly AE_EVENTS_DATASET: string;
  /** Apex domain, for the option A collector host `e.<domain>` and its Origin check. */
  readonly EMUNAS_DOMAIN: string;
  /** "on" serves the option A collector on `e.<domain>`; anything else (default "off") 404s there. */
  readonly COLLECT_HOST: string;
  /** This Worker's name ("emunas-analytics", "emunas-analytics-staging"), for the Admin link. */
  readonly WORKER_NAME: string;
  /** Shown in the dashboard footer by Counterscale. */
  readonly VERSION: string;

  /** Secrets (`wrangler secret put`): account id and an Account Analytics: Read token, for the dashboard and the rollup. */
  readonly CF_ACCOUNT_ID?: string;
  readonly CF_BEARER_TOKEN?: string;
}
