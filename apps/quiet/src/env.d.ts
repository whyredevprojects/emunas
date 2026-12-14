// Build-time constants (astro.config.ts `vite.define`; cs-plan 00-decisions D2, D7).

/** The analytics base (`/_e`, or an origin), or null in a build without analytics. */
declare const __EMUNAS_STATS_BASE__: string | null;
/** True in a stats test build: analytics runs only where the page set `window.__emunasStatsTest`. */
declare const __EMUNAS_STATS_TEST__: boolean;
