/**
 * The Transcript tab (read-along view) in a real browser, on a build made with EMUNAS_TRANSCRIPT_VIEW=on
 * (docs/sites/transcript-view-design.md §7). Runs only under `playwright.read-along.config.ts`
 * (`npm run test:e2e:read-along`): the default configs ignore this file and keep proving the default
 * bundle is clean. The data is the contract fixtures plus a synthetic read-along fixture
 * (`test/e2e/read-along/`, served by `serve.js` with the shiur file stamped, as the data build does).
 *
 * `/en/s/<id>?tab=transcript` opens the tab; play from a phrase; the highlight moves; scroll away
 * and press "Back to the current place"; keyboard reaches the scroll area and the paragraph buttons;
 * a shiur without text shows no tab; axe is clean in every interface language.
 */
import AxeBuilder from "@axe-core/playwright";
import { UI_LANGS } from "@emunas/i18n";
import { expect, test, type Page, type Route } from "@playwright/test";

const EN = "en-miscellaneous-en-01";
/** About 1,330 phrases over an hour (the long read-along fixture). */
const LONG = "en-parsha-en-nch-01";
const YI = "yi-zmanim-tv-bb-04";
const RATE = 8000;

/** Silent 8 kHz WAV of the requested length (long enough for every fixture recording). */
function silentWav(seconds: number): Buffer {
  const n = Math.ceil(seconds * RATE);
  const buf = Buffer.alloc(44 + n, 0x80);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + n, 4);
  buf.write("WAVEfmt ", 8, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(n, 40);
  return buf;
}
const WAV = silentWav(3600);

async function serveMedia(route: Route): Promise<void> {
  const headers = { "content-type": "audio/wav", "accept-ranges": "bytes" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(route.request().headers()["range"] ?? "");
  if (!range) {
    await route.fulfill({ status: 200, headers: { ...headers, "content-length": String(WAV.length) }, body: WAV });
    return;
  }
  const start = range[1] ? Number(range[1]) : 0;
  const end = Math.min(range[2] ? Number(range[2]) : WAV.length - 1, WAV.length - 1);
  const slice = WAV.subarray(start, end + 1);
  await route.fulfill({
    status: 206,
    headers: { ...headers, "content-range": `bytes ${start}-${end}/${WAV.length}`, "content-length": String(slice.length) },
    body: slice,
  });
}

test.beforeEach(async ({ page }) => {
  await page.route("https://media.example.invalid/**", serveMedia);
});

const dock = (page: Page) => page.locator("[data-dock-slot] [data-player-status]");
const scroller = (page: Page) => page.locator("[data-tx-scroller]");
const current = (page: Page) => scroller(page).locator("[data-cue][aria-current=true]");

async function openText(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.locator("[data-room]").waitFor();
  await expect(page.getByRole("tab", { name: "Transcript", selected: true })).toBeVisible();
  await scroller(page).locator("[data-cue]").first().waitFor();
}

test("?tab=transcript opens the tab; play from a phrase; the highlight moves", async ({ page }) => {
  await openText(page, `/en/s/${EN}?tab=transcript`);
  await expect(page.getByRole("heading", { name: "Transcript" })).toBeVisible();
  await expect(page.getByText(/A machine transcript of the recording/)).toBeVisible();
  // The English recording's file has lang null: the text takes the shiur's language.
  await expect(scroller(page).locator("[lang=en][dir=ltr]").first()).toBeVisible();
  const phrase = scroller(page).locator('[data-cue="2"]');
  await phrase.click();
  await expect(dock(page)).toHaveAttribute("data-player-status", "playing", { timeout: 10_000 });
  // Seeked to 12 − 1.5 s; the clicked phrase stays lit until the position reaches it.
  await expect(phrase).toHaveAttribute("aria-current", "true");
  await expect(scroller(page).locator('[data-cue="3"]')).toHaveAttribute("aria-current", "true", { timeout: 10_000 });
  // The tab survives a reload.
  expect(new URL(page.url()).searchParams.get("tab")).toBe("transcript");
});

test("scrolling away pauses follow; the button brings the current place back", async ({ page }) => {
  await openText(page, `/en/s/${EN}?tab=transcript`);
  await scroller(page).locator('[data-cue="1"]').click();
  await expect(dock(page)).toHaveAttribute("data-player-status", "playing", { timeout: 10_000 });
  await scroller(page).hover();
  await page.mouse.wheel(0, 4000);
  const back = page.getByRole("button", { name: "Back to the current place" });
  await expect(back).toBeVisible();
  await expect(back).toHaveAttribute("data-tx-back", "up");
  await back.scrollIntoViewIfNeeded();
  const pageY = await page.evaluate(() => window.scrollY);
  const away = await scroller(page).evaluate((el) => el.scrollTop);
  // A plain click event: on the phone project Playwright's tap emulation itself scrolls the page.
  await back.dispatchEvent("click");
  await expect(back).toBeHidden();
  await expect(current(page)).toBeInViewport();
  await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop)).toBeLessThan(away);
  // Only the text's own area scrolled, never the page.
  expect(await page.evaluate(() => window.scrollY)).toBe(pageY);
});

test("keyboard reaches the scroll area and the paragraph buttons", async ({ page }) => {
  await openText(page, `/en/s/${EN}?tab=transcript`);
  await scroller(page).focus();
  await expect(scroller(page)).toBeFocused();
  await page.keyboard.press("Tab");
  const focused = page.locator(":focus");
  await expect(focused).toHaveAttribute("aria-label", /^Play from /);
  await page.keyboard.press("Enter");
  await expect(dock(page)).toHaveAttribute("data-player-status", "playing", { timeout: 10_000 });
});

test("a Yiddish recording reads right to left inside the English interface, part by part", async ({ page }) => {
  await openText(page, `/en/s/${YI}?tab=transcript`);
  await expect(scroller(page).locator("[lang=yi][dir=rtl]").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Part 1" })).toBeVisible();
  await expect(page.getByText("No transcript for this part.")).toBeVisible();
});

test("a shiur without text has no tab and drops ?tab=", async ({ page }) => {
  let fetched = false;
  page.on("request", (r) => {
    if (r.url().includes("/data/transcript/")) fetched = true;
  });
  await page.goto("/en/s/yi-tanya-1-01?tab=transcript");
  await page.locator("[data-room]").waitFor();
  await expect(page.locator("[data-room-tabs] [role=tab]").first()).toBeVisible();
  await expect(page.getByRole("tab", { name: "Transcript" })).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).searchParams.has("tab")).toBe(false);
  expect(fetched).toBe(false);
});

/** Where the active phrase's top sits in the scroll area's visible height (0 top, 1 bottom), or null. */
function placeOfCurrent(page: Page): Promise<number | null> {
  return scroller(page).evaluate((sc) => {
    const el = sc.querySelector("[data-cue][aria-current=true]");
    if (!el) return null;
    const s = sc.getBoundingClientRect();
    return (el.getBoundingClientRect().top - s.top) / s.height;
  });
}

/** The viewport below the shell's sticky header and above its fixed bottom bars (dock, rail bar). */
function band(page: Page): Promise<{ top: number; bottom: number }> {
  return page.evaluate(() => {
    const h = window.innerHeight;
    let top = 0;
    let bottom = h;
    for (const el of Array.from(document.querySelector("[data-ui]")?.children ?? [])) {
      const pos = getComputedStyle(el).position;
      if (pos !== "fixed" && pos !== "sticky") continue;
      const r = el.getBoundingClientRect();
      if (!(r.height > 0)) continue;
      if (r.top <= 1 && r.bottom < h / 2) top = Math.max(top, r.bottom);
      else if (r.bottom >= h - 1 && r.top > h / 2) bottom = Math.min(bottom, r.top);
    }
    return { top, bottom };
  });
}

test("a long jump: opened at ?t= mid-shiur, play keeps the active phrase in the band without pausing follow", async ({ page }) => {
  await openText(page, `/en/s/${LONG}?t=3000&tab=transcript`);
  await page.locator("[data-dock-slot]").getByRole("button", { name: "Play", exact: true }).click();
  await expect(dock(page)).toHaveAttribute("data-player-status", "playing", { timeout: 10_000 });
  await expect(current(page)).toHaveCount(1);
  const inBand = async () => {
    const at = await placeOfCurrent(page);
    return at !== null && at >= 0.15 && at <= 0.7;
  };
  await expect.poll(inBand, { timeout: 10_000 }).toBe(true);
  // Our own scroll (and the corrections after it) never counts as the reader's.
  await page.waitForTimeout(2500);
  await expect(page.getByRole("button", { name: "Back to the current place" })).toBeHidden();
  await expect.poll(inBand, { timeout: 5_000 }).toBe(true);
});

test("?tab=transcript: the tab list sits just below the header, the text area and its button above the bottom bars", async ({
  page,
}) => {
  await openText(page, `/en/s/${EN}?tab=transcript`);
  const list = page.locator("[data-room-tabs] [role=tablist]");
  await expect
    .poll(async () => {
      const b = await band(page);
      const top = (await list.boundingBox())!.y;
      return Math.abs(top - b.top) <= 2;
    })
    .toBe(true);
  const b = await band(page);
  const area = (await scroller(page).boundingBox())!;
  expect(area.y).toBeGreaterThanOrEqual(b.top);
  expect(area.y + area.height).toBeLessThanOrEqual(b.bottom + 1);
  // Show the button: play, then scroll the text away.
  await scroller(page).locator('[data-cue="1"]').dispatchEvent("click");
  await expect(dock(page)).toHaveAttribute("data-player-status", "playing", { timeout: 10_000 });
  await scroller(page).evaluate((el) => el.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true })));
  const back = page.getByRole("button", { name: "Back to the current place" });
  await expect(back).toBeVisible();
  const box = (await back.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(b.top);
  expect(box.y + box.height).toBeLessThanOrEqual(b.bottom);
});

for (const ui of UI_LANGS) {
  test(`axe is clean on the Transcript tab (${ui})`, async ({ page }) => {
    await page.goto(`/${ui}/s/${EN}?tab=transcript`);
    await scroller(page).locator("[data-cue]").first().waitFor();
    await page.waitForFunction(() => document.fonts.status === "loaded");
    const result = await new AxeBuilder({ page }).analyze();
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
}
