import { defineConfig, devices } from "@playwright/test";

/**
 * The read-along e2e (`transcript.spec.ts`; docs/sites/transcript-view-design.md §7): a Live build
 * made with EMUNAS_TRANSCRIPT_VIEW=on into `build/flag-on`, served with the contract fixtures plus the
 * synthetic read-along fixture (`read-along/`). Run from apps/live:
 *
 *   npm run test:e2e:read-along
 *
 * Desktop and phone, system Chrome by default (`PW_CHANNEL=chromium` for Playwright's Chromium).
 */
const PORT = Number(process.env["LIVE_E2E_PORT"] ?? 4175);
const channel = process.env["PW_CHANNEL"] ?? "chrome";

export default defineConfig({
  testDir: ".",
  testMatch: "transcript.spec.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env["CI"]),
  reporter: process.env["CI"] ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    ...(channel === "chromium" ? {} : { channel }),
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `node serve.js ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    env: { LIVE_E2E_CLIENT: "build/flag-on/client", LIVE_E2E_READ_ALONG: "test/e2e/read-along" },
    reuseExistingServer: false,
  },
});
