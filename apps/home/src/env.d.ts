// Build-time constants (astro.config.ts `vite.define`).

/** Where analytics go (`/_e` or an origin), or null for a build without analytics. */
declare const __EMUNAS_STATS_BASE__: string | null;
/** True in a stats test build: the page counts only when it sets `window.__emunasStatsTest`. */
declare const __EMUNAS_STATS_TEST__: boolean;
