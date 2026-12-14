import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

/**
 * Tests run inside workerd (Miniflare) with a local D1 (migrations/ applied by the tests) and a
 * local rate limiter. Analytics Engine has no local reader, so tests pass recording fakes for
 * WEB_COUNTER_AE and EVENTS_AE. Counterscale is the real npm module, resolved like wrangler.jsonc
 * `alias` does (its Worker module, and its nested React 18).
 */
const require = createRequire(import.meta.url);
const counterscale = dirname(require.resolve("@counterscale/server/package.json"));

export default defineConfig(async () => {
  const migrations = await readD1Migrations(new URL("./migrations/", import.meta.url).pathname);
  return {
    resolve: {
      alias: {
        "counterscale-worker": join(counterscale, "workers/app.ts"),
        react: join(counterscale, "node_modules/react"),
        "react-dom": join(counterscale, "node_modules/react-dom"),
      },
    },
    plugins: [
      cloudflareTest({
        miniflare: {
          compatibilityDate: "2026-10-28",
          compatibilityFlags: ["nodejs_compat"],
          d1Databases: ["DB"],
          ratelimits: { RATE: { namespace_id: "1101", simple: { limit: 5, period: 10 } } },
          bindings: {
            TEST_MIGRATIONS: migrations,
            CF_STORAGE_ENABLED: "false",
            CF_AUTH_ENABLED: "false",
            ACCESS_TEAM_DOMAIN: "https://emunas-test.cloudflareaccess.com",
            ACCESS_AUD: "test-aud",
            AE_PAGEVIEWS_DATASET: "metricsDataset_staging",
            AE_EVENTS_DATASET: "emunas_events_staging",
            EMUNAS_DOMAIN: "emunas.com",
            COLLECT_HOST: "off",
            VERSION: "3.4.1",
          },
        },
      }),
    ],
    test: {
      include: ["test/**/*.test.ts"],
      testTimeout: 30_000,
      // Pre-bundle ua-parser-js (UMD/CommonJS) so Counterscale's named import `{ UAParser }`
      // resolves in the test runner as it does in wrangler's esbuild bundle.
      deps: { optimizer: { ssr: { enabled: true, include: ["ua-parser-js"] } } },
    },
  };
});
