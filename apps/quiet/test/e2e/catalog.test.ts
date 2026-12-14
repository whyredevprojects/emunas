/**
 * W3.1 acceptance in a real browser, on today's data:
 * - the title page, contents, section and series pages render with JavaScript switched off;
 * - axe: zero violations (WCAG 2.0–2.2 A/AA + best practices) in both editions;
 * - the title page carries "this week", the contents in brief and `#indexes`;
 * - with script, "this week" shows the visitor's own day from the built window, under the site CSP;
 * - in-page jump links and links between catalog pages resolve.
 *
 * Builds .corpus/ from data/ with buildCorpusWithAggregates into a temporary directory, builds the
 * site against it (EMUNAS_CORPUS_DIR, fixed EMUNAS_BUILD_DATE), serves dist/ with a tiny static
 * server and drives Chrome through playwright-core.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { COLLECT_ENDPOINT, EVENT_ENDPOINT, OPT_OUT_COOKIE, STATS_PREFIX, VISIT_KEY } from "@emunas/analytics";
import { buildCorpusWithAggregates } from "@emunas/corpus/build/aggregate";
import { parseHeaders, renderHeaders } from "@emunas/site-headers";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EDS, dirOf, type Ed } from "../../src/lib/edition.ts";

const app = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const repo = resolve(app, "../..");
const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

let corpusDir = "";
let outDir = "";
let server: Server;
let origin = "";
let browser: Browser;

// The site CSP from public/_headers, sent with every HTML response; contexts bypass it unless
// they ask for it (axe is injected as an inline script).
const CSP =
  parseHeaders(renderHeaders(readFileSync(join(app, "public/_headers"), "utf8"), { mediaOrigin: "https://media.example.org" }))
    .find((r) => r.pattern === "/*")
    ?.headers.find(([n]) => n === "Content-Security-Policy")?.[1] ?? "";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

function chromePath(): string {
  let pw: string | undefined;
  try {
    pw = chromium.executablePath();
  } catch {
    pw = undefined;
  }
  const found = [process.env["CHROME_PATH"], pw, "/usr/bin/google-chrome"].find(
    (p): p is string => typeof p === "string" && p !== "" && existsSync(p),
  );
  if (!found) throw new Error("No Chrome found: set CHROME_PATH or install Playwright's Chromium");
  return found;
}

beforeAll(async () => {
  corpusDir = mkdtempSync(join(tmpdir(), "quiet-catalog-corpus-"));
  buildCorpusWithAggregates({
    dataDir: join(repo, "data"),
    policyDir: join(repo, "site-policy"),
    outDir: corpusDir,
    mediaOrigin: "https://media.example.org",
    dataSha: null,
  });
  outDir = mkdtempSync(join(tmpdir(), "quiet-catalog-dist-"));
  const build = spawnSync(
    process.execPath,
    [join(dirname(require.resolve("astro/package.json")), "bin", "astro.mjs"), "build", "--outDir", outDir],
    {
      cwd: app,
      // A build without analytics, whatever the caller's shell says (cs-plan 00-decisions D7).
      env: {
        ...process.env,
        EMUNAS_CORPUS_DIR: corpusDir,
        EMUNAS_BUILD_DATE: "2026-11-15",
        ASTRO_TELEMETRY_DISABLED: "1",
        EMUNAS_STATS_URL: "",
        EMUNAS_STATS_TEST: "",
        EMUNAS_DEPLOY: "",
      },
      encoding: "utf8",
    },
  );
  if (build.status !== 0) throw new Error(`astro build failed:\n${build.stdout}\n${build.stderr}`);

  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    let file = normalize(join(outDir, decodeURIComponent(url.pathname)));
    if (!file.startsWith(outDir)) return void res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file)) return void res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    const type = TYPES[extname(file)] ?? "application/octet-stream";
    res.writeHead(200, { "content-type": type, ...(extname(file) === ".html" ? { "content-security-policy": CSP } : {}) });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox"] });
});

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  for (const d of [outDir, corpusDir]) if (d) rmSync(d, { recursive: true, force: true });
});

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: { target: unknown[] }[];
}

async function axe(page: Page): Promise<AxeViolation[]> {
  await page.addScriptTag({ content: axeSource });
  return page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Document, opts: object) => Promise<{ violations: AxeViolation[] }> };
    };
    const r = await w.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
      resultTypes: ["violations"],
    });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target })) }));
  });
}

interface OpenOpts {
  js?: boolean;
  dark?: boolean;
  width?: number;
  /** Enforce the site CSP (otherwise bypassed). */
  csp?: boolean;
  /** The browser clock and time zone. */
  time?: Date;
  timezoneId?: string;
  /** Rewrite the HTML of the page as served (to stage a case the build day does not have). */
  rewrite?: (html: string) => string;
  /** Answer the media host with a short tone, so the audio plays. */
  media?: boolean;
}

/** A minute of a quiet 440 Hz tone as a WAV file (the media host's stand-in). */
function toneWav(): Buffer {
  const rate = 8000;
  const data = Buffer.alloc(rate * 2 * 60);
  for (let i = 0; i < rate * 60; i++) data.writeInt16LE(Math.round(800 * Math.sin((2 * Math.PI * 440 * i) / rate)), i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

async function open(path: string, opts: OpenOpts = {}): Promise<Page> {
  const context = await browser.newContext({
    javaScriptEnabled: opts.js ?? true,
    viewport: { width: opts.width ?? 1100, height: 900 },
    bypassCSP: !opts.csp,
    ...(opts.timezoneId ? { timezoneId: opts.timezoneId } : {}),
  });
  // Dark is opt-in (the shared theme cookie), not the OS setting.
  if (opts.dark) await context.addCookies([{ name: "emunas_theme", value: "dark", url: origin }]);
  const page = await context.newPage();
  if (opts.time) await page.clock.install({ time: opts.time });
  if (opts.media) {
    const body = toneWav();
    await page.route("https://media.example.org/**", (route) => route.fulfill({ status: 200, contentType: "audio/wav", body }));
  }
  const rewrite = opts.rewrite;
  if (rewrite) {
    await page.route(origin + path, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: rewrite(await res.text()) });
    });
  }
  const res = await page.goto(origin + path, { waitUntil: "load" });
  expect(res?.status(), path).toBe(200);
  return page;
}

const pages = (ed: Ed) => [
  `/${ed}/`,
  `/${ed}/contents/`,
  `/${ed}/section/zmanim/`,
  `/${ed}/section/parsha-en/`,
  `/${ed}/section/shonos/`,
  `/${ed}/section/unc-simchos/`,
  `/${ed}/series/tanya-yi/`,
  `/${ed}/series/emunah-en/`,
];

describe.each(EDS)("%s edition", (ed) => {
  it("renders every catalog page with JavaScript off: lang/dir, one h1, a main", async () => {
    for (const path of pages(ed)) {
      const page = await open(path, { js: false });
      expect(await page.getAttribute("html", "lang"), path).toBe(ed);
      expect(await page.getAttribute("html", "dir"), path).toBe(dirOf(ed));
      expect(await page.locator("h1").count(), path).toBe(1);
      expect(await page.locator("main#main").count(), path).toBe(1);
      await page.context().close();
    }
  });

  it("axe finds no violations (light and dark)", async () => {
    for (const path of pages(ed)) {
      for (const dark of [false, true]) {
        const page = await open(path, { dark });
        const v = await axe(page);
        expect(v, `${path}${dark ? " (dark)" : ""}: ${JSON.stringify(v, null, 1)}`).toEqual([]);
        await page.context().close();
      }
    }
  }, 240_000);

  it("title page: this week, the contents in brief, #indexes, the size of the collection", async () => {
    const page = await open(`/${ed}/`, { js: false });
    expect(await page.locator("#indexes h2").count()).toBe(1);
    expect(await page.locator(`.site-nav a[href="/${ed}/#indexes"]`).count()).toBe(1);
    expect(await page.locator('[data-occasion="vayeitzei"] a[href*="/calendar/parsha/vayeitzei/"]').count()).toBeGreaterThan(0);
    // up to five per spoken language are carried; five show before a spoken-language choice
    expect(await page.locator('[data-occasion="yud-tes-kislev"] li:visible').count()).toBe(5);
    expect(await page.locator("[data-section]").count()).toBeGreaterThan(10);
    // The total follows the data (build.json), so it is read from the corpus this suite built.
    const { counts } = JSON.parse(readFileSync(join(corpusDir, "build.json"), "utf8")) as { counts: { total: number } };
    expect(await page.locator(".standing").innerText()).toContain(new Intl.NumberFormat("en-US").format(counts.total));
    expect(await page.locator("[data-coverage]").count()).toBe(0);
    expect(await page.locator("#indexes .count").count()).toBe(0);
    await page.context().close();
  });

  it("this week: carries the build day −1…+3, each referenced block once", async () => {
    const page = await open(`/${ed}/`, { js: false });
    const built = await page.locator("[data-this-week]").evaluate((root) => {
      const days = (root.querySelector("template[data-week-days]") as HTMLTemplateElement).content.querySelectorAll<HTMLElement>("[data-day]");
      const blocks = Array.from(root.querySelectorAll<HTMLTemplateElement>("template[data-week-block]"), (t) => t.dataset["weekBlock"]);
      return {
        date: (root as HTMLElement).dataset["weekDate"],
        days: Array.from(days, (d) => [d.dataset["day"], d.dataset["blocks"], d.dataset["seasons"]] as const),
        blocks,
      };
    });
    expect(built.date).toBe("2026-11-15");
    expect(built.days.map(([d]) => d)).toEqual(["2026-11-14", "2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18"]);
    // zman and parsha blocks and season links are all carried as data-week-block templates
    const referenced = new Set(built.days.flatMap(([, b, z]) => `${b ?? ""} ${z ?? ""}`.split(" ").filter(Boolean)));
    expect(new Set(built.blocks)).toEqual(referenced);
    expect(built.blocks).toHaveLength(referenced.size);
    await page.context().close();
  });

  it("this week: shows the visitor's own day under the site CSP, else the build day", async () => {
    const shown = async (time: Date, timezoneId = "America/New_York") => {
      const page = await open(`/${ed}/`, { csp: true, time, timezoneId });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      await page.reload({ waitUntil: "load" }); // module scripts have run by load
      const out = {
        date: await page.locator("[data-this-week]").getAttribute("data-week-date"),
        lead: await page.locator("[data-week-lead]").innerText(),
        occasions: await page.locator("[data-week-grid] [data-occasion]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset["occasion"])),
        errors,
      };
      await page.context().close();
      return out;
    };
    const yiDay: Record<number, string> = { 4: "ד'", 5: "ה'", 6: "ו'", 7: "ז'" };
    const kislev = (day: number) => (ed === "en" ? `${day} Kislev 5787` : `${yiDay[day]} כסלו תשפ"ז`);

    // Motzei Shabbos 4 Kislev (the day before the build day): Toldos is still the parsha of the week.
    const sat = await shown(new Date("2026-11-14T22:00:00-05:00"));
    expect(sat).toMatchObject({ date: "2026-11-14", occasions: ["toldos", "yud-tes-kislev"], errors: [] });
    expect(sat.lead).toContain(kislev(4));

    const tue = await shown(new Date("2026-11-17T09:00:00-05:00"));
    expect(tue).toMatchObject({ date: "2026-11-17", occasions: ["vayeitzei", "yud-tes-kislev"], errors: [] });
    expect(tue.lead).toContain(kislev(7));

    // Already the 16th in Jerusalem while it is still the 15th in New York.
    const jlm = await shown(new Date("2026-11-15T22:30:00Z"), "Asia/Jerusalem");
    expect(jlm).toMatchObject({ date: "2026-11-16", errors: [] });
    expect(jlm.lead).toContain(kislev(6));

    // Outside the window: the build day stays.
    const later = await shown(new Date("2026-12-01T09:00:00-05:00"));
    expect(later).toMatchObject({ date: "2026-11-15", occasions: ["vayeitzei", "yud-tes-kislev"], errors: [] });
    expect(later.lead).toContain(kislev(5));
  }, 60_000);

  it("this week: the season line follows the visitor's day, and hides on a day without one", async () => {
    const line = async (page: Page) => ({
      date: await page.locator("[data-this-week]").getAttribute("data-week-date"),
      hidden: await page.locator("[data-week-seasons-line]").evaluate((e) => (e as HTMLElement).hidden),
      seasons: await page.locator("[data-week-seasons] > li").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset["season"])),
    });
    // as built: no long window with shiurim around 5 Kislev, so the line is hidden
    const built = await open(`/${ed}/`, { js: false });
    expect(await line(built)).toEqual({ date: "2026-11-15", hidden: true, seasons: [] });
    await built.context().close();
    // stage a season link on Tuesday (a carried template and the day's list naming it): the swap
    // shows the line with it; the next day, without one, hides it again
    const KEY = "season:staged:2026-11-11:now";
    const stage = (html: string) =>
      html
        .replace('data-day="2026-11-17"', `data-day="2026-11-17" data-seasons="${KEY}"`) // the first of two attributes wins
        .replace("<template data-week-days", `<template data-week-block="${KEY}"><li data-season="staged"><a href="/${ed}/">Staged</a></li></template><template data-week-days`);
    const at = (time: string) => ({ time: new Date(time), timezoneId: "America/New_York", rewrite: stage });
    const tue = await open(`/${ed}/`, at("2026-11-17T09:00:00-05:00"));
    expect(await line(tue)).toEqual({ date: "2026-11-17", hidden: false, seasons: ["staged"] });
    await tue.context().close();
    const wed = await open(`/${ed}/`, at("2026-11-18T09:00:00-05:00"));
    expect(await line(wed)).toEqual({ date: "2026-11-18", hidden: true, seasons: [] });
    await wed.context().close();
  });

  it("this week: axe finds no violations after the swap", async () => {
    const page = await open(`/${ed}/`, { time: new Date("2026-11-17T09:00:00-05:00"), timezoneId: "America/New_York" });
    expect(await page.locator("[data-this-week]").getAttribute("data-week-date")).toBe("2026-11-17");
    const v = await axe(page);
    expect(v, JSON.stringify(v, null, 1)).toEqual([]);
    await page.context().close();
  });

  it("this week: a play button per title plays inline, one at a time, under the site CSP", async () => {
    const page = await open(`/${ed}/`, { csp: true, media: true });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const buttons = page.locator("[data-week-grid] button.week-play:visible");
    expect(await buttons.count()).toBeGreaterThan(1);
    const first = buttons.nth(0);
    const second = buttons.nth(1);
    const name = (b: typeof first) => b.evaluate((el) => el.querySelector(".visually-hidden")!.textContent);
    const play = await page.getAttribute("[data-this-week]", "data-msg-play");
    const pause = await page.getAttribute("[data-this-week]", "data-msg-pause");
    expect(await name(first)).toBe(play);
    // a 44 px target
    const box = (await first.boundingBox())!;
    expect(Math.round(box.width)).toBeGreaterThanOrEqual(44);
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
    await first.click();
    await expect.poll(() => first.getAttribute("data-playing")).toBe("");
    expect(await name(first)).toBe(pause);
    await expect.poll(() => page.locator("[data-this-week] .week-time").count()).toBe(1);
    expect(await page.locator("[data-this-week] audio").count()).toBe(1);
    await second.click();
    await expect.poll(() => second.getAttribute("data-playing")).toBe("");
    expect(await first.getAttribute("data-playing")).toBeNull();
    expect(await name(first)).toBe(play);
    expect(await page.locator("[data-this-week] audio").getAttribute("src")).toBe(await second.getAttribute("data-src"));
    await second.click();
    await expect.poll(() => second.getAttribute("data-playing")).toBeNull();
    // the name: "Play" or "Pause", then the title; no pressed state
    expect(await second.getAttribute("aria-labelledby")).toMatch(/-play \S+-title$/);
    expect(await second.getAttribute("aria-pressed")).toBeNull();
    expect(errors).toEqual([]);
    await page.context().close();
    // axe (injected, so without the CSP) with a title playing
    const playing = await open(`/${ed}/`, { media: true });
    await playing.locator("[data-week-grid] button.week-play:visible").first().click();
    await expect.poll(() => playing.locator("[data-week-grid] button.week-play[data-playing]").count()).toBeGreaterThan(0);
    const v = await axe(playing);
    expect(v, JSON.stringify(v, null, 1)).toEqual([]);
    await playing.context().close();
    // without script the buttons are not shown and the titles still link to the shiur pages
    const off = await open(`/${ed}/`, { js: false });
    expect(await off.locator("button.week-play:visible").count()).toBe(0);
    expect(await off.locator("[data-week-grid] li a[href*='/shiur/']:visible").count()).toBeGreaterThan(0);
    await off.context().close();
  });

  it("this week: the playing row stays when the spoken-language choice would hide it, paused part way too", async () => {
    const page = await open(`/${ed}/`, { media: true });
    const rec = await page.locator("[data-week-grid] li[data-lang=yi]:visible button.week-play").first().getAttribute("data-rec");
    const row = page.locator(`[data-week-grid] li:has(button.week-play[data-rec="${rec}"])`).first();
    await row.locator("button.week-play").click();
    await expect.poll(() => row.getAttribute("data-playing")).toBe("");
    await page.locator("[data-spoken-pref] button[data-lang-set=en]").click();
    expect(await row.isVisible()).toBe(true);
    // only the playing shiur's rows (it may be in two blocks)
    expect(await page.locator("[data-week-grid] li[data-lang=yi]:not([data-playing]):visible").count()).toBe(0);
    // paused part way it stays; the next title played lets the filter take it
    await expect.poll(() => page.evaluate(() => document.querySelector<HTMLAudioElement>("[data-this-week] audio")!.currentTime)).toBeGreaterThan(0);
    await row.locator("button.week-play").click();
    await expect.poll(() => row.locator("button.week-play").getAttribute("data-playing")).toBeNull();
    expect(await row.isVisible()).toBe(true);
    const en = page.locator("[data-week-grid] li[data-lang=en] button.week-play:visible").first();
    if ((await en.count()) > 0) {
      await en.click();
      await expect.poll(() => row.isVisible()).toBe(false);
    }
    await page.context().close();
  });

  it("the spoken-language choice filters this week and the contents, is kept, and says when a list is empty", async () => {
    const page = await open(`/${ed}/contents/`);
    const control = page.locator("[data-spoken-pref]");
    await expect.poll(() => control.isVisible()).toBe(true);
    expect(await control.locator("button[aria-pressed=true]").getAttribute("data-lang-set")).toBe("both");
    // not link-styled: the options are a segmented pill
    expect(await control.locator("button").first().evaluate((b) => getComputedStyle(b).textDecorationLine)).toBe("none");
    await control.locator("button[data-lang-set=en]").click();
    expect(await page.getAttribute("html", "data-lang-pref")).toBe("en");
    expect(await page.locator("#yiddish").isVisible()).toBe(false);
    expect(await page.locator("#english").isVisible()).toBe(true);
    expect(await page.locator("[data-section][data-lang=yi]:visible").count()).toBe(0);
    const v = await axe(page);
    expect(v, JSON.stringify(v, null, 1)).toEqual([]);
    await page.context().close();
    // kept for the next page of the same visitor
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
    const p = await ctx.newPage();
    await p.goto(`${origin}/${ed}/contents/`);
    await p.locator("[data-spoken-pref] button[data-lang-set=yi]").click();
    await p.goto(`${origin}/${ed}/`);
    expect(await p.getAttribute("html", "data-lang-pref")).toBe("yi");
    expect(await p.locator("[data-week-grid] li[data-lang=en]:visible").count()).toBe(0);
    expect(await p.locator("[data-week-grid] li[data-lang=yi]:visible").count()).toBeGreaterThan(0);
    // a list with no Yiddish shiur says so, with a way back to All
    await p.evaluate(() => {
      const ul = document.querySelector("[data-week-grid] ul[data-langs]")!;
      ul.setAttribute("data-langs", "en");
      const note = document.createElement("p");
      note.className = "lang-empty";
      note.dataset["for"] = "yi";
      note.innerHTML = '<button type="button" data-lang-set="both">Show all</button>';
      ul.after(note);
    });
    const note = p.locator("[data-week-grid] .lang-empty[data-for=yi]").first();
    expect(await note.isVisible()).toBe(true);
    await note.locator("button").click();
    expect(await p.getAttribute("html", "data-lang-pref")).toBeNull();
    expect(await p.locator("[data-spoken-pref] button[data-lang-set=both]").evaluate((b) => b === document.activeElement)).toBe(true);
    await ctx.close();
  });

  it("a filtered list says how many of all it shows, and a printed page has every row", async () => {
    const page = await open(`/${ed}/calendar/parsha/vayigash/`);
    const all = page.locator(".cal-intro [data-pref-all]");
    expect(await all.isVisible()).toBe(true);
    const total = (await page.locator("ol[data-langs] > li").count());
    await page.locator("[data-spoken-pref] button[data-lang-set=en]").click();
    expect(await all.isVisible()).toBe(false);
    const shown = page.locator(".cal-intro [data-pref-only=en]");
    expect(await shown.isVisible()).toBe(true);
    const visible = await page.locator("ol[data-langs] > li:visible").count();
    expect(await shown.innerText()).toContain(ed === "en" ? `${visible} of ${total} shown` : String(visible));
    await page.emulateMedia({ media: "print" });
    expect(await page.locator("ol[data-langs] > li:visible").count()).toBe(total);
    expect(await all.isVisible()).toBe(true);
    await page.emulateMedia({ media: "screen" });
    await shown.locator("button").click();
    expect(await page.getAttribute("html", "data-lang-pref")).toBeNull();
    await page.context().close();
  });

  it("section page: jump list targets exist, catalog-only rows have an empty notes cell, greyed rows say so", async () => {
    const page = await open(`/${ed}/section/zmanim/`, { js: false });
    const targets = await page.locator(".jump-list a").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).hash.slice(1)));
    expect(targets.length).toBeGreaterThan(10);
    for (const id of targets) expect(await page.locator(`[id="${id}"]`).count(), id).toBe(1);
    await page.context().close();
    // the few shiurim without notes yet are in the simchos of the other recordings (today's data)
    const simchos = await open(`/${ed}/section/unc-simchos/`, { js: false });
    const pendingNotes = await simchos
      .locator('tr[data-status="catalog-only"] td.col-notes')
      .evaluateAll((tds) => tds.map((td) => td.textContent?.trim() ?? ""));
    expect(pendingNotes.every((t) => t === "")).toBe(true);
    await simchos.context().close();
    // the three shiurim whose only recording is a .WMA: not playable from the media host unless
    // site-policy/audio-transcoded.json lists an MP3 sibling for it
    const transcoded = (JSON.parse(readFileSync(join(repo, "site-policy/audio-transcoded.json"), "utf8")) as { mp3Siblings: string[] }).mp3Siblings;
    const unc = await open(`/${ed}/section/unc-zmanim/`, { js: false });
    expect(await unc.locator("tr.no-recording .no-recording-note").count()).toBe(3 - new Set(transcoded).size);
    expect(await unc.locator(".unc-mark, .col-num, [data-gap]").count()).toBe(0);
    await unc.context().close();
  });

  it("series page: Tanya by perek, no link pairing it with the other language", async () => {
    const page = await open(`/${ed}/series/tanya-yi/`, { js: false });
    expect(await page.locator("section.group h2").count()).toBeGreaterThan(10);
    expect(await page.locator(`a[data-sibling], a[href="/${ed}/series/tanya-en/"]`).count()).toBe(0);
    const parts = await page.locator("tbody .col-num").allInnerTexts();
    expect(parts.map((p) => Number(p.trim()))).toEqual(parts.map((_, i) => i + 1));
    await page.context().close();
  });

  it("fits a phone screen without sideways scrolling", async () => {
    for (const path of pages(ed)) {
      const page = await open(path, { js: false, width: 360 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
      await page.context().close();
    }
  });
});

describe("built output", () => {
  const files = () => {
    const walk = (d: string): string[] =>
      readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
    return walk(outDir).filter((f) => f.endsWith(".html"));
  };

  it("links between catalog pages resolve to built pages", () => {
    const html = files();
    expect(html.length).toBeGreaterThan(60);
    const missing: string[] = [];
    for (const f of html) {
      for (const m of readFileSync(f, "utf8").matchAll(/href="(\/(?:en|yi|he)\/(?:contents|section|series)\/[^"#?]*)/g)) {
        const target = join(outDir, m[1]!, "index.html");
        if (!existsSync(target)) missing.push(`${f.slice(outDir.length)} → ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("has no inline script or style for the CSP to block (an inline script needs its hash in the CSP)", () => {
    const allowed = new Set(Array.from(CSP.matchAll(/'(sha256-[A-Za-z0-9+/=]+)'/g), (m) => m[1]!));
    const bad: string[] = [];
    for (const f of files()) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
        if (/\bsrc=/.test(m[1]!)) continue;
        // A JSON-LD data block (components/seo/jsonld.ts) is never executed, so script-src does
        // not apply; it must still be inert data: parseable JSON with no `<` in it.
        if (m[1] === ' type="application/ld+json"') {
          if (m[2]!.includes("<")) bad.push(`${f.slice(outDir.length)}: JSON-LD with a raw <`);
          else JSON.parse(m[2]!);
          continue;
        }
        const hash = `sha256-${createHash("sha256").update(m[2]!, "utf8").digest("base64")}`;
        if (!allowed.has(hash)) bad.push(`${f.slice(outDir.length)}: <script${m[1]}> (${hash} not in the CSP)`);
      }
      if (/<style\b/.test(text)) bad.push(`${f.slice(outDir.length)}: <style>`);
      if (/\sstyle="/.test(text)) bad.push(`${f.slice(outDir.length)}: style=""`);
    }
    expect(bad).toEqual([]);
  });

  it("ships no analytics code without EMUNAS_STATS_URL (no tracker, no beacon, no stats glue)", () => {
    const astro = join(outDir, "_astro");
    const js = readdirSync(astro).filter((f) => f.endsWith(".js"));
    expect(js.length).toBeGreaterThan(3);
    const markers = [STATS_PREFIX, COLLECT_ENDPOINT, EVENT_ENDPOINT, OPT_OUT_COOKIE, VISIT_KEY, "counterscale", "XMLHttpRequest", "sendBeacon", "__emunasStatsTest"];
    for (const f of js) {
      const text = readFileSync(join(astro, f), "utf8");
      for (const m of markers) expect(text.includes(m), `${f} contains ${m}`).toBe(false);
    }
    expect(js.filter((f) => /^(?:listen-stats|stats\.client|module)\./.test(f))).toEqual([]);
    // The root chooser and the 404 page then have no script at all.
    for (const page of ["index.html", "404.html"]) expect(readFileSync(join(outDir, page), "utf8"), page).not.toMatch(/<script\b[^>]*\ssrc=/);
  });

  it("carries no transcript-derived field names or paths", () => {
    for (const f of files()) {
      const text = readFileSync(f, "utf8");
      for (const bad of ["heardAs", "asrNotes", "transcriptKey", "audioKey", "transcripts/", ["input", "txt"].join("."), "/audio/"]) {
        expect(text.includes(bad), `${f.slice(outDir.length)} contains ${bad}`).toBe(false);
      }
    }
  });
});
