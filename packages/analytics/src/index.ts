/**
 * `@emunas/analytics`: first-party analytics contracts (cs-plan 00-decisions). The root entry is the
 * schema (./events.ts), browser-safe. Other entries:
 *
 * - `@emunas/analytics/validate`: `parseBatch` (analytics Worker).
 * - `@emunas/analytics/search-text`: `scrubSearchText` (binds search-core's query folding).
 * - `@emunas/analytics/client`: gate, opt-out cookie, event tracker, pageviews, visit flags (browser).
 * - `@emunas/analytics/listen`: `ListenMeter` (browser).
 * - `@emunas/analytics/server`: `toPoint`, the Analytics Engine row layout (Workers).
 * - `@emunas/analytics/worker`: `forwardAnalytics`, the site Workers' `/_e/*` forward.
 */
export * from "./events.ts";
