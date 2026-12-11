import { statsTarget, statsTestBuild } from "@emunas/links";
import { defineConfig } from "astro/config";
import { checkFilesIntegration } from "./src/lib/check-files.ts";

// Home: the landing site on the apex, fully static. `/files/*` (essay and article PDFs, images) is
// served by worker/index.ts from R2; the build fails if a page links a /files/ path that is not
// in src/data/legacy-files.json (src/lib/check-files.ts).
//
// Analytics: `statsTarget` (@emunas/links) decides at build time where pageviews go (`/_e` in a
// deploy build, forwarded by worker/index.ts; nothing in dev, unit, e2e or Lighthouse builds). With
// no target `__EMUNAS_STATS_BASE__` is null and src/lib/stats.client.ts is tree-shaken to nothing.
const stats = statsTarget(process.env);

export default defineConfig({
  output: "static",
  trailingSlash: "always",
  build: {
    format: "directory",
    // CSP `style-src 'self'` / `script-src 'self'` (public/_headers): never inline CSS or scripts. The one
    // exception is the theme init script (components/ThemeHead.astro), allowed by its hash in public/_headers.
    inlineStylesheets: "never",
  },
  vite: {
    define: {
      __EMUNAS_STATS_BASE__: JSON.stringify(stats?.base ?? null),
      __EMUNAS_STATS_TEST__: JSON.stringify(statsTestBuild(process.env)),
    },
    build: {
      // Astro inlines small <script> chunks below this limit; 0 keeps every script an external file.
      assetsInlineLimit: 0,
    },
  },
  integrations: [checkFilesIntegration()],
  compressHTML: true,
  devToolbar: { enabled: false },
});
