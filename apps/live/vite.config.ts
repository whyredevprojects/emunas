import { reactRouter } from "@react-router/dev/vite";
import { statsTarget, statsTestBuild } from "@emunas/links";
import { defineConfig } from "vite";

// Analytics (cs-plan 00-decisions D2, D7): the stats base is `/_e` in a deploy build (CI and
// EMUNAS_DEPLOY), what EMUNAS_STATS_URL says otherwise, and null (no analytics code at all) in
// every other build. EMUNAS_STATS_TEST=1 makes a test build (app/analytics/globals.d.ts).
const stats = statsTarget(process.env);

export default defineConfig({
  plugins: [reactRouter()],
  define: {
    __EMUNAS_STATS_BASE__: JSON.stringify(stats?.base ?? null),
    __EMUNAS_STATS_TEST__: JSON.stringify(statsTestBuild(process.env)),
  },
});
