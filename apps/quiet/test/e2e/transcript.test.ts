/**
 * The read-along view on Library in a real browser (docs/sites/transcript-view-design.md §2, §7
 * Workstream B; headless Chrome via playwright-core):
 * - without script the closed disclosure opens and shows the note and the link into Analyze;
 * - with script, opening it loads the text into a panel of fixed maximum height with its own scroll;
 *   a phrase click plays from 1.5 s before it and lights it; follow moves the area, never the page,
 *   and the page below the disclosure does not shift; a wheel pauses follow and "Back to the current
 *   place" resumes it; the Analyze link carries `tab` and `t`;
 * - keyboard: the scroll area is focusable and the paragraph buttons are the tab stops;
 * - the text block keeps its own direction inside an RTL and an LTR edition;
 * - axe-clean with the view open, in every edition; the footer dedication is still the last line.
 *
 * Builds a corpus from the mini fixture with one synthetic transcript approved in a temp policy
 * folder (flag on), a local media server with a silent mp3 of the recording's length (ffmpeg), and
 * serves the site from a second origin.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { UI_LANGS } from "@emunas/i18n";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PublicShiur } from "@emunas/corpus/public";
import { DEDICATION } from "../../src/components/dedication.ts";

const app = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const repo = join(app, "..", "..");
const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

const REC = "e-parsha-bereshes-02-01-noach-english-the-special-qualities-of-the-teivah";
const SHIUR = "en-parsha-en-nch-01";
const identity = { model: "sofer.ai/synthetic", mode: "text-anchored", transcribedAt: "2026-11-01T00:00:00Z" };
const CUE_EVERY = 4;
const CUES = 150;

let work = "";
let outDir = "";
let site: Server;
let media: Server;
let origin = "";
let browser: Browser;
const audioFiles = new Map<string, string>();

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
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
  const found = [process.env["CHROME_PATH"], pw, "/usr/bin/google-chrome"].find((p): p is string => !!p && existsSync(p));
  if (!found) throw new Error("No Chrome found: set CHROME_PATH or install Playwright's Chromium");
  return found;
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const a = server.address();
  return typeof a === "object" && a ? a.port : 0;
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env): void {
  const r = spawnSync(cmd, args, { cwd: app, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`${cmd} could not be started (${r.error.message})`);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed:\n${r.stdout}\n${r.stderr}`);
}

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "quiet-read-along-e2e-"));
  outDir = join(work, "dist");
  const corpusDir = join(work, "corpus");
  const mini = join(repo, "packages", "corpus", "test", "fixtures", "mini");
  const data = join(work, "data");
  cpSync(join(mini, "data"), data, { recursive: true });
  mkdirSync(join(data, "transcripts"));
  const segments = Array.from({ length: CUES }, (_, i) => [i * CUE_EVERY, i * CUE_EVERY + 3.5, `phrase ${i} of the fixture${i % 6 === 5 ? "." : ""}`]);
  writeFileSync(
    join(data, "transcripts", `${REC}.json`),
    JSON.stringify({ recordingId: REC, key: "fixture/a.mp3", duration: 4232, ...identity, language: "en", segments }),
  );
  const policy = join(work, "site-policy");
  cpSync(join(mini, "site-policy"), policy, { recursive: true });
  writeFileSync(
    join(policy, "transcript-eligibility.json"),
    JSON.stringify({
      policyVersion: 1,
      eligible: { [REC]: { ...identity, quality: "high-asr", approvedBy: "fixture", approvedAt: "2026-11-02", allowSearch: false } },
    }),
  );
  const flag = { EMUNAS_TRANSCRIPT_VIEW: "on", EMUNAS_SITE_POLICY_DIR: policy };

  media = createServer((req, res) => {
    const file = audioFiles.get(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname));
    if (!file) return void res.writeHead(404).end();
    const size = statSync(file).size;
    const headers = { "content-type": "audio/mpeg", "accept-ranges": "bytes", "access-control-allow-origin": "*" };
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    if (range) {
      const start = range[1] === "" ? size - Number(range[2]) : Number(range[1]);
      const end = range[1] !== "" && range[2] !== "" ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
      return void res.end(req.method === "HEAD" ? undefined : readFileSync(file).subarray(start, end + 1));
    }
    res.writeHead(200, { ...headers, "content-length": size });
    res.end(req.method === "HEAD" ? undefined : readFileSync(file));
  });
  const mediaOrigin = `http://localhost:${await listen(media)}`;

  run(
    process.execPath,
    [
      "--import",
      require.resolve("tsx"),
      join(repo, "packages", "corpus", "src", "cli.ts"),
      "--data-dir",
      data,
      "--policy-dir",
      policy,
      "--out",
      corpusDir,
      "--media-origin",
      mediaOrigin,
    ],
    { ...process.env, ...flag },
  );

  const shiur = JSON.parse(readFileSync(join(corpusDir, "shiurim", `${SHIUR}.json`), "utf8")) as PublicShiur;
  mkdirSync(join(work, "media"));
  for (const rec of shiur.recordings) {
    if (!rec.audioUrl) continue;
    const file = join(work, "media", `${rec.id}.mp3`);
    run("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-t", String(rec.duration), "-c:a", "libmp3lame", "-b:a", "8k", file]);
    audioFiles.set(decodeURIComponent(new URL(rec.audioUrl).pathname), file);
    if (rec.cleanedUrl) audioFiles.set(decodeURIComponent(new URL(rec.cleanedUrl).pathname), file);
  }

  site = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    let file = normalize(join(outDir, decodeURIComponent(url.pathname)));
    if (!file.startsWith(outDir)) return void res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file)) return void res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  origin = `http://127.0.0.1:${await listen(site)}`;

  run(process.execPath, [join(dirname(require.resolve("astro/package.json")), "bin", "astro.mjs"), "build", "--outDir", outDir], {
    ...process.env,
    ...flag,
    ASTRO_TELEMETRY_DISABLED: "1",
    EMUNAS_CORPUS_DIR: corpusDir,
    EMUNAS_DEPLOY: "",
    EMUNAS_SHELL_SAMPLE: "",
    EMUNAS_HOME_ORIGIN: "http://localhost:4322",
    EMUNAS_QUIET_ORIGIN: origin,
    EMUNAS_LIVE_ORIGIN: "http://localhost:5173",
    EMUNAS_FEEDBACK_EMAIL: "errors@example.org",
  });

  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
}, 600_000);

afterAll(async () => {
  await browser?.close();
  for (const s of [site, media]) await new Promise<void>((resolve) => (s ? s.close(() => resolve()) : resolve()));
  if (work) rmSync(work, { recursive: true, force: true });
});

interface AxeViolation {
  id: string;
  help: string;
  nodes: { target: unknown[] }[];
}

async function axe(page: Page): Promise<AxeViolation[]> {
  await page.addScriptTag({ content: axeSource });
  return page.evaluate(async () => {
    const w = window as unknown as { axe: { run: (ctx: Document, opts: object) => Promise<{ violations: AxeViolation[] }> } };
    const r = await w.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
      resultTypes: ["violations"],
    });
    return r.violations.map((v) => ({ id: v.id, help: v.help, nodes: v.nodes.map((n) => ({ target: n.target })) }));
  });
}

const errors = new WeakMap<Page, string[]>();
async function open(path: string, opts: { js?: boolean; width?: number } = {}): Promise<Page> {
  const context = await browser.newContext({ javaScriptEnabled: opts.js ?? true, viewport: { width: opts.width ?? 1100, height: 900 } });
  const page = await context.newPage();
  const list: string[] = [];
  errors.set(page, list);
  page.on("pageerror", (e) => list.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") list.push(m.text());
  });
  await page.goto(origin + path, { waitUntil: "load" });
  return page;
}

async function openTranscript(page: Page): Promise<void> {
  await page.click("details.transcript > summary");
  await page.waitForSelector(".transcript-scroll [data-cue]");
}

/** Document-relative top of the first thing after the disclosure. */
const belowTop = (page: Page) =>
  page.evaluate(() => {
    const next = document.querySelector("details.transcript")!.nextElementSibling as HTMLElement;
    return next.getBoundingClientRect().top + window.scrollY;
  });

describe("without script", () => {
  it("opens the disclosure and shows the note and the link into Analyze", async () => {
    const page = await open(`/en/shiur/${SHIUR}/`, { js: false });
    expect(await page.$eval("details.transcript", (d) => (d as HTMLDetailsElement).open)).toBe(false);
    await page.click("details.transcript > summary");
    expect(await page.isVisible(".transcript-note")).toBe(true);
    const href = await page.getAttribute("a.transcript-analyze", "href");
    expect(href).toMatch(new RegExp(`/en/s/${SHIUR}\\?tab=transcript$`));
    expect(await page.locator(".transcript-panel *").count()).toBe(0);
    await page.context().close();
  });
});

describe("with script", () => {
  it("loads into its own scroll area, plays from a phrase and follows without moving the page", async () => {
    const page = await open(`/en/shiur/${SHIUR}/`);
    await openTranscript(page);
    const area = page.locator(".transcript-scroll");
    const box = await area.evaluate((el) => ({ h: el.clientHeight, sh: el.scrollHeight, max: Math.min(window.innerHeight * 0.6, 30 * 16) }));
    expect(box.h).toBeLessThanOrEqual(box.max + 2);
    expect(box.sh).toBeGreaterThan(box.h);

    // Play from phrase 60 (starts at 240 s): the audio seeks to 238.5 and plays, the phrase is lit.
    await page.locator('[data-cue="60"]').scrollIntoViewIfNeeded();
    await page.click('[data-cue="60"]');
    await page.waitForFunction(() => {
      const a = document.querySelector<HTMLAudioElement>("audio.listen-audio")!;
      return !a.paused && a.currentTime > 238;
    });
    const t = await page.$eval("audio.listen-audio", (a) => (a as HTMLAudioElement).currentTime);
    expect(t).toBeGreaterThanOrEqual(238.4);
    expect(t).toBeLessThan(242);
    expect(await page.getAttribute('[data-cue="60"]', "aria-current")).toBe("true");

    // Follow: jump far ahead in the audio; the area scrolls to the phrase, the page does not.
    // (Measured once playing: the docked player itself drops its label and meta line.)
    const pageScroll = await page.evaluate(() => window.scrollY);
    const below = await belowTop(page);
    const before = await area.evaluate((el) => el.scrollTop);
    await page.evaluate(() => {
      document.querySelector<HTMLAudioElement>("audio.listen-audio")!.currentTime = 500;
    });
    // 500 s is the start of phrase 125; playback goes on, so take whichever phrase is lit.
    const lit = () => Number(document.querySelector(".transcript-scroll [aria-current]")?.getAttribute("data-cue") ?? -1);
    await page.waitForFunction(`(${lit.toString()})() >= 125`);
    await page.waitForFunction((b) => document.querySelector(".transcript-scroll")!.scrollTop > b + 50, before);
    await page.waitForTimeout(1200);
    const inView = await page.evaluate(() => {
      const a = document.querySelector(".transcript-scroll")!.getBoundingClientRect();
      const r = document.querySelector(".transcript-scroll [aria-current]")!.getBoundingClientRect();
      return r.top >= a.top && r.bottom <= a.bottom;
    });
    expect(inView).toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll);
    expect(await belowTop(page)).toBe(below);

    // A wheel over the area pauses follow; the button brings it back.
    await area.hover();
    await page.mouse.wheel(0, -2000);
    await page.waitForSelector(".transcript-back:not([hidden])");
    await page.click(".transcript-back");
    await page.waitForSelector(".transcript-back", { state: "hidden" });

    // The Analyze link carries the Transcript tab and the position.
    await page.evaluate(() => document.querySelector("a.transcript-analyze")!.addEventListener("click", (e) => e.preventDefault()));
    await page.click("a.transcript-analyze");
    const href = (await page.getAttribute("a.transcript-analyze", "href")) ?? "";
    const u = new URL(href);
    expect(u.searchParams.get("tab")).toBe("transcript");
    expect(Number(u.searchParams.get("t"))).toBeGreaterThanOrEqual(499);
    expect(errors.get(page)).toEqual([]);
    await page.context().close();
  });

  it("reaches the scroll area and the paragraph buttons from the keyboard", async () => {
    const page = await open(`/en/shiur/${SHIUR}/`);
    await openTranscript(page);
    await page.focus(".transcript-scroll");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.className)).toBe("transcript-time");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector<HTMLAudioElement>("audio.listen-audio")!.paused);
    await page.context().close();
  });
});

describe.each(UI_LANGS)("%s edition", (ed) => {
  it("keeps the text in its own direction, is axe-clean and ends with the dedication", async () => {
    const page = await open(`/${ed}/shiur/${SHIUR}/`, { width: ed === "en" ? 1100 : 360 });
    await openTranscript(page);
    const flow = await page.$eval(".transcript-flow", (el) => [el.getAttribute("lang"), el.getAttribute("dir")]);
    expect(flow).toEqual(["en", "ltr"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const violations = await axe(page);
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
    const last = await page.evaluate(() => {
      const footer = document.querySelector("footer")!;
      return footer.lastElementChild?.textContent?.trim();
    });
    expect(last).toBe(DEDICATION);
    expect(errors.get(page)).toEqual([]);
    await page.context().close();
  });
});
