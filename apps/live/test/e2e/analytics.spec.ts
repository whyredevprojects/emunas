/**
 * Analytics in the browser (cs-plan 04-teams T6, 03-analyze §6). Needs a stats test build
 * (`EMUNAS_STATS_URL=/_e EMUNAS_STATS_TEST=1`, 00-decisions D7); on any other build the analytics
 * code is not there and these tests are skipped (CI fails instead, so the build cannot drift).
 * `stubAnalytics` sets the page's test flag and records `/_e/*`.
 *
 * (a) Pageviews: one per pathname, reported under the Analyze host and path (never the canonical
 *     Library URL), later ones with this site as the referrer (sent as empty); a `visit` event each.
 * (b) Explore facets change the query string only: no pageview; `explore_filter` events instead.
 * (c) Search: no analytics request carries the query or a `q=`; one `search` event with buckets.
 * (d) Playing: `play_start`, then `listen` seconds when the page is hidden.
 * (e) Global Privacy Control, Do Not Track and the opt-out cookie: nothing is sent at all; neither
 *     without the test flag.
 * The first-load spec checks that no analytics request and no analytics script precede first paint.
 */
import { expect, test, type Page } from "@playwright/test";
import { ready, serveSilentMedia, settled, statsBuild, stubAnalytics, type StatsStub } from "./helpers.ts";

const HAS_STATS = statsBuild();

test.beforeAll(() => {
  if (!HAS_STATS && process.env["CI"]) {
    throw new Error("analytics.spec needs a stats test build: build Live with EMUNAS_STATS_URL=/_e EMUNAS_STATS_TEST=1");
  }
});
test.skip(!HAS_STATS, "not a stats test build (EMUNAS_STATS_URL=/_e EMUNAS_STATS_TEST=1)");

/** Waits until the stub has seen `n` pageview hits. */
async function collects(stats: StatsStub, n: number): Promise<void> {
  await expect.poll(() => stats.collects().length, { timeout: 15_000 }).toBe(n);
}

/** Waits for the runtime (the first pageview is out), then lets the page idle a moment. */
async function started(page: Page, stats: StatsStub): Promise<void> {
  await collects(stats, 1);
  await page.waitForTimeout(200);
}

test("(a) one pageview per pathname under the Analyze host, an explicit path, a visit each", async ({ page, baseURL }) => {
  const stats = await stubAnalytics(page);
  await page.goto("/en/?utm_source=newsletter&tab=x");
  await settled(page);
  await started(page, stats);
  const [first] = stats.collects();
  const origin = new URL(baseURL!).origin;
  expect(first!.query["sid"]).toBe("analyze");
  expect(first!.query["h"]).toBe(`${new URL(origin).protocol}//${new URL(origin).hostname}`);
  expect(first!.query["h"]).not.toMatch(/library/u);
  expect(first!.query["p"]).toBe("/en/");
  expect(first!.query["us"]).toBe("newsletter");
  // The hit counter asked first (`/cache`), as the tracker does.
  expect(stats.requests.findIndex((r) => r.path === "/_e/cache")).toBeLessThan(stats.requests.findIndex((r) => r.path === "/_e/collect"));

  await page.getByRole("navigation").getByRole("link", { name: "Explore", exact: true }).click();
  await ready(page);
  await collects(stats, 2);
  const second = stats.collects()[1]!;
  expect(second.query["p"]).toBe("/en/explore");
  expect(second.query["r"] ?? "").toBe("");
  expect(second.query["us"]).toBeUndefined();

  await stats.flush();
  await expect.poll(() => stats.events().filter((e) => e.n === "visit").length).toBe(2);
  const visits = stats.events().filter((e) => e.n === "visit");
  expect(visits.map((v) => [v.p, v["since"], v["d"]])).toEqual([
    ["/en/", "first", true],
    ["/en/explore", "today", false],
  ]);
  for (const r of stats.requests) expect(r.method, r.path).toBe(r.path === "/_e/event" ? "POST" : "GET");
});

test("(b) Explore facets: no pageview for a query change; explore_filter events", async ({ page }) => {
  const stats = await stubAnalytics(page);
  await page.goto("/en/explore?view=browse");
  await ready(page);
  await expect(page.getByTestId("explore-status")).not.toHaveText("", { timeout: 15_000 });
  await started(page, stats);
  const box = page.locator(`fieldset[data-facet="category"] li[data-value] input`).first();
  await box.click();
  await expect(box).toBeChecked();
  await box.click();
  await expect(box).not.toBeChecked();
  await page.waitForTimeout(500);
  expect(stats.collects()).toHaveLength(1);
  await stats.flush();
  await expect.poll(() => stats.events().filter((e) => e.n === "explore_filter").length).toBe(2);
  const ops = stats.events().filter((e) => e.n === "explore_filter");
  expect(ops.map((e) => [e["facet"], e["op"], e.p])).toEqual([
    ["category", "add", "/en/explore"],
    ["category", "remove", "/en/explore"],
  ]);
});

test("(c) search: buckets only; no analytics request carries the query", async ({ page }) => {
  const QUERY = "zmanimquerytext";
  const stats = await stubAnalytics(page);
  const sent: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.startsWith("/_e/")) sent.push(`${req.url()}\n${req.postData() ?? ""}`);
  });
  await page.goto("/en/search");
  await ready(page);
  await started(page, stats);
  const input = page.locator("#search-q");
  await input.fill(QUERY);
  await input.press("Enter");
  await expect(page).toHaveURL(new RegExp(`[?&]q=${QUERY}`));
  await settled(page);
  await page.waitForTimeout(2_500); // the settled query's coalescing window
  await stats.flush();
  await expect.poll(() => stats.events().filter((e) => e.n === "search").length).toBe(1);
  const [search] = stats.events().filter((e) => e.n === "search");
  expect(search!.p).toBe("/en/search");
  expect(search!["qlen"]).toBe("13+");
  expect(search!["script"]).toBe("latin");
  expect(Object.keys(search!).sort()).toEqual(["filters", "mode", "n", "p", "qlen", "results", "script", "ui", "zero"]);
  expect(sent.length).toBeGreaterThan(0);
  for (const s of sent) {
    expect(s.toLowerCase()).not.toContain(QUERY);
    expect(s).not.toMatch(/[?&]q=/u);
  }
});

test("(d) playing a shiur: play_start, then listened seconds when the page is hidden", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "no media playback in the WebKit e2e (as listening-room.spec)");
  test.setTimeout(60_000);
  await serveSilentMedia(page);
  const stats = await stubAnalytics(page);
  await page.goto("/en/s/yi-zmanim-tv-bb-04");
  await page.locator("[data-room]").waitFor();
  await started(page, stats);
  await page.locator("[data-room-play]").click();
  const dock = page.locator("[data-dock-slot] [data-player-status]");
  await expect(dock).toHaveAttribute("data-player-status", "playing", { timeout: 10_000 });
  // 2× speed: ten seconds of audio in five.
  const speed = page.locator("[data-dock-slot]").getByRole("button", { name: /×$/u });
  for (let i = 0; i < 4; i++) await speed.click();
  await expect(speed).toHaveText("2×");
  await expect.poll(async () => Number(await dock.getAttribute("data-player-t")), { timeout: 20_000 }).toBeGreaterThan(13);
  await stats.flush();
  await expect.poll(() => stats.events().filter((e) => e.n === "listen").length, { timeout: 5_000 }).toBeGreaterThan(0);
  const events = stats.events();
  const start = events.find((e) => e.n === "play_start");
  expect(start).toMatchObject({ id: "yi-zmanim-tv-bb-04", from: "s/:shiurId", p: "/en/s/yi-zmanim-tv-bb-04" });
  const listened = events.filter((e) => e.n === "listen").reduce((s, e) => s + Number(e["sec"]), 0);
  expect(listened).toBeGreaterThanOrEqual(10);
  expect(listened % 10).toBe(0);
});

const REFUSED: [string, (page: Page, base: string) => Promise<unknown>][] = [
  [
    "Global Privacy Control",
    (page) =>
      page.addInitScript(() => Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true, configurable: true })),
  ],
  ["Do Not Track", (page) => page.addInitScript(() => Object.defineProperty(Navigator.prototype, "doNotTrack", { get: () => "1", configurable: true }))],
  ["the opt-out cookie", (page, base) => page.context().addCookies([{ name: "emunas_noanalytics", value: "1", url: base }])],
];

for (const [name, arrange] of REFUSED) {
  test(`(e) ${name}: nothing is sent`, async ({ page, baseURL }) => {
    const stats = await stubAnalytics(page);
    await arrange(page, baseURL!);
    await page.goto("/en/");
    await settled(page);
    await page.getByRole("navigation").getByRole("link", { name: "Explore", exact: true }).click();
    await ready(page);
    await page.waitForTimeout(3_000); // past the runtime's load-after-content
    await stats.flush();
    await page.waitForTimeout(300);
    expect(stats.requests).toEqual([]);
  });
}

test("(e) without the page's test flag a test build sends nothing and loads no analytics runtime", async ({ page }) => {
  const stats = await stubAnalytics(page, { flag: false });
  const scripts: string[] = [];
  page.on("request", (req) => void scripts.push(new URL(req.url()).pathname));
  await page.goto("/en/");
  await settled(page);
  await page.waitForTimeout(3_000);
  await stats.flush();
  expect(stats.requests).toEqual([]);
  expect(scripts.filter((p) => p.includes("analytics-runtime"))).toEqual([]);
});
