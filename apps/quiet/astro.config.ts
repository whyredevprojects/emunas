import { statsTarget, statsTestBuild } from "@emunas/links";
import { defineConfig } from "astro/config";

// Analytics (cs-plan 00-decisions D2, D7): `/_e` in a deploy build, null in every other build (dev,
// unit, e2e, Lighthouse), unless EMUNAS_STATS_URL says otherwise. With null the analytics code is
// tree-shaken out of the bundle. A test build (EMUNAS_STATS_TEST=1, never in a deploy build) counts
// only on pages that set `window.__emunasStatsTest`.
const stats = statsTarget(process.env);
const statsTest = statsTestBuild(process.env);

// Quiet: fully static site. Audio is served from the media host (integration-plan Amendment A1).
export default defineConfig({
  output: "static",
  trailingSlash: "always",
  build: {
    format: "directory",
    // CSP `style-src 'self'` / `script-src 'self'` (tech-quiet §8): never inline CSS or scripts. The one
    // exception is the theme init script (components/ThemeHead.astro), allowed by its hash in public/_headers.
    inlineStylesheets: "never",
  },
  vite: {
    define: {
      __EMUNAS_STATS_BASE__: JSON.stringify(stats?.base ?? null),
      __EMUNAS_STATS_TEST__: JSON.stringify(stats !== null && statsTest),
    },
    build: {
      // Astro inlines small <script> chunks below this limit; 0 keeps every script an external file.
      assetsInlineLimit: 0,
    },
  },
  compressHTML: true,
  devToolbar: { enabled: false },
});
