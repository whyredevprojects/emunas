/**
 * Build-time analytics values (cs-plan 00-decisions D2, D7), set by `define` in vite.config.ts from
 * `statsTarget` / `statsTestBuild` of `@emunas/links`, and to the "off" values in vitest.config.ts.
 *
 * - `__EMUNAS_STATS_BASE__`: `/_e` (same-origin, the default of a deploy build), an origin (direct
 *   transport), or null: no analytics, and the code behind it is removed from the build.
 * - `__EMUNAS_STATS_TEST__`: a stats test build (`EMUNAS_STATS_TEST=1`, never a deploy build).
 *   Analytics then runs only on a page that set `window.__emunasStatsTest = true` (Playwright).
 */
declare const __EMUNAS_STATS_BASE__: string | null;
declare const __EMUNAS_STATS_TEST__: boolean;

interface Window {
  __emunasStatsTest?: boolean;
}
