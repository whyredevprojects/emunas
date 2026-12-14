import base from "@emunas/config/vitest";
import { defineConfig, mergeConfig } from "vitest/config";

// Separate from vite.config.ts so unit tests do not load the React Router plugin. Analytics is off
// in unit tests (app/analytics/globals.d.ts); its tests drive the runtime directly.
export default mergeConfig(
  base,
  defineConfig({
    define: { __EMUNAS_STATS_BASE__: "null", __EMUNAS_STATS_TEST__: "false" },
  }),
);
