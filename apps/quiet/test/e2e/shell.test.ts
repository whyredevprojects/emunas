/**
 * W2.3 acceptance, in a real browser:
 * - the sample page renders in both editions (lang/dir, layout) and is screenshotted;
 * - axe: zero violations (WCAG 2.0–2.2 A/AA + best practices), light and dark;
 * - print media hides nav, edition and theme switches, breadcrumb and player, keeps times as text;
 * - the edition switch keeps the path, and with script the hash and query;
 * - light by default whatever the OS prefers; the light/dark switch (sun and moon) (hidden without script) stores
 *   the shared cookie, and the inline init script is the build's only inline script and passes the CSP;
 * - analytics (cs-plan 00-decisions D7): the build is a stats test build (`EMUNAS_STATS_URL=/_e`,
 *   `EMUNAS_STATS_TEST=1`), so only pages opened with the test flag count. A pageview reaches
 *   `/_e/collect` as site `library` with a clean path and a `visit` event; Global Privacy Control, Do
 *   Not Track and the opt-out cookie send nothing; the edition switch sends `ui_switch`; the root
 *   chooser and the 404 page count too; the analytics chunks keep their size budgets.
 *
 * Builds the site with EMUNAS_SHELL_SAMPLE=1 into a temporary directory, serves it with a tiny
 * static server (which answers /_e/* like the analytics Worker and logs it), drives Chrome through
 * playwright-core.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants as zc } from "node:zlib";
import { CACHE_PATH, COLLECT_PATH, EVENT_PATH, OPT_OUT_COOKIE, STATS_PREFIX, VISIT_KEY } from "@emunas/analytics";
import { parseBatch } from "@emunas/analytics/validate";
import { THEME_INIT_SCRIPT, colors } from "@emunas/tokens";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseHeaders, renderHeaders } from "@emunas/site-headers";
import { EDS, dirOf, isHebrewScriptEdition } from "../../src/lib/edition.ts";

const app = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const shotDir = process.env["QUIET_SCREENSHOT_DIR"] ?? join(tmpdir(), "quiet-shell-screenshots");

let outDir = "";
let server: Server;
let origin = "";
let browser: Browser;

/** Requests to /_e/* the server received: method, path and query, and the body of an event POST. */
interface Beacon {
  method: string;
  path: string;
  query: URLSearchParams;
  body: string;
}
const beacons: Beacon[] = [];

const headersTemplate = readFileSync(join(app, "public", "_headers"), "utf8");
/** The production CSP (with the sample's media host), sent only to requests that ask for it (`x-test-csp`). */
const csp =
  parseHeaders(renderHeaders(headersTemplate, { mediaOrigin: "https://media.example.org" }))
    .find((r) => r.pattern === "/*")
    ?.headers.find(([n]) => n === "Content-Security-Policy")?.[1] ?? "";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function chromePath(): string {
  const candidates = [process.env["CHROME_PATH"], safe(() => chromium.executablePath()), "/usr/bin/google-chrome"];
  const found = candidates.find((p): p is string => typeof p === "string" && p !== "" && existsSync(p));
  if (!found) throw new Error("No Chrome found: set CHROME_PATH or install Playwright's Chromium");
  return found;
}
function safe<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "quiet-shell-dist-"));
  const build = spawnSync(process.execPath, [join(dirname(require.resolve("astro/package.json")), "bin", "astro.mjs"), "build", "--outDir", outDir], {
    cwd: app,
    // A stats test build (D7): analytics only on pages that set window.__emunasStatsTest.
    env: { ...process.env, EMUNAS_SHELL_SAMPLE: "1", ASTRO_TELEMETRY_DISABLED: "1", EMUNAS_STATS_URL: STATS_PREFIX, EMUNAS_STATS_TEST: "1", EMUNAS_DEPLOY: "" },
    encoding: "utf8",
  });
  if (build.status !== 0) throw new Error(`astro build failed:\n${build.stdout}\n${build.stderr}`);

  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname.startsWith(`${STATS_PREFIX}/`)) {
      // Answered like the analytics Worker, so no beacon is a failed request.
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString("utf8")));
      req.on("end", () => {
        beacons.push({ method: req.method ?? "", path: url.pathname, query: url.searchParams, body });
        if (url.pathname === CACHE_PATH) res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end('{"ht":1}');
        else res.writeHead(204).end();
      });
      return;
    }
    let file = normalize(join(outDir, decodeURIComponent(url.pathname)));
    if (!file.startsWith(outDir)) return void res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file)) {
      // Like the site (`not_found_handling: "404-page"`): the 404 page for a page address.
      const page = join(outDir, "404.html");
      if (req.headers.accept?.includes("text/html") && existsSync(page)) return void res.writeHead(404, { "content-type": TYPES[".html"] }).end(readFileSync(page));
      return void res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    }
    res.writeHead(200, {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      ...(req.headers["x-test-csp"] ? { "content-security-policy": csp } : {}),
    });
    res.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox"] });
  mkdirSync(shotDir, { recursive: true });
});

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (outDir) rmSync(outDir, { recursive: true, force: true });
});

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: { target: unknown[]; failureSummary?: string }[];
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
    return r.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => ({ target: n.target, ...(n.failureSummary ? { failureSummary: n.failureSummary } : {}) })),
    }));
  });
}

/** Analytics on a page: the test flag, plus the signals that must stop it. */
interface StatsOpts {
  gpc?: boolean;
  dnt?: boolean;
  optOut?: boolean;
}

/** A silent WAV of `sec` seconds (8 kHz, 8-bit mono), served for every recording when a test plays one. */
function silentWav(sec: number): Buffer {
  const n = 8000 * sec;
  const b = Buffer.alloc(44 + n, 128);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(8000, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write("data", 36);
  b.writeUInt32LE(n, 40);
  return b;
}

async function open(
  path: string,
  opts: { js?: boolean; dark?: boolean; width?: number; os?: "light" | "dark"; csp?: boolean; stats?: StatsOpts; media?: string } = {},
): Promise<Page> {
  const context = await browser.newContext({
    javaScriptEnabled: opts.js ?? true,
    colorScheme: opts.os ?? "light",
    ...(opts.csp ? { extraHTTPHeaders: { "x-test-csp": "1" } } : {}),
    viewport: { width: opts.width ?? 1100, height: 900 },
  });
  // Dark is opt-in (the shared theme cookie), not the OS setting.
  if (opts.dark) await context.addCookies([{ name: "emunas_theme", value: "dark", url: origin }]);
  if (opts.stats) {
    const s = opts.stats;
    await context.addInitScript((sig: StatsOpts) => {
      (window as unknown as { __emunasStatsTest: boolean }).__emunasStatsTest = true;
      if (sig.gpc) Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true });
      if (sig.dnt) Object.defineProperty(Navigator.prototype, "doNotTrack", { get: () => "1" });
    }, s);
    if (s.optOut) await context.addCookies([{ name: OPT_OUT_COOKIE, value: "1", url: origin }]);
  }
  if (opts.media) {
    const wav = silentWav(2);
    await context.route(`${opts.media}/**`, (r) => r.fulfill({ status: 200, contentType: "audio/wav", body: wav }));
  }
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("requestfailed", (r) => {
    // the sample's media host does not exist; preload="none" means nothing should request it
    errors.push(`request failed: ${r.url()}`);
  });
  await page.goto(origin + path, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  (page as Page & { errors?: string[] }).errors = errors;
  return page;
}
const errorsOf = (page: Page) => (page as Page & { errors?: string[] }).errors ?? [];

describe.each(EDS)("sample page, %s edition", (ed) => {
  const path = `/${ed}/shell-sample/`;

  it("renders with the edition's lang and dir, nav, switch and both voices", async () => {
    const page = await open(path);
    expect(await page.getAttribute("html", "lang")).toBe(ed);
    expect(await page.getAttribute("html", "dir")).toBe(dirOf(ed));
    expect(await page.locator(".site-nav a").count()).toBe(5);
    expect(await page.locator("h1").count()).toBe(1);
    expect(await page.locator("audio[preload=none]").count()).toBe(2);
    expect(await page.locator(".voice-catalog").count()).toBeGreaterThan(0);
    expect(await page.locator(".voice-notes .notes-label").count()).toBe(1);
    expect(await page.locator("blockquote, q").count()).toBe(0);

    // Yiddish and Hebrew: the nav starts at the right edge; English: at the left.
    const nav = await page.locator(".site-nav li").first().boundingBox();
    const last = await page.locator(".site-nav li").last().boundingBox();
    expect(nav && last).toBeTruthy();
    if (dirOf(ed) === "rtl") expect(nav!.x).toBeGreaterThan(last!.x);
    else expect(nav!.x).toBeLessThan(last!.x);

    // Header, breadcrumb, main and footer share one column.
    const boxes = await page.$$eval(".site-header, .breadcrumb, main, .site-footer", (els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return [Math.round(r.left), Math.round(r.right)];
      }),
    );
    expect(new Set(boxes.map((b) => b.join(","))).size, JSON.stringify(boxes)).toBe(1);

    // The body face is the self-hosted one.
    const family = await page.evaluate(() => getComputedStyle(document.querySelector("main p")!).fontFamily);
    expect(family).toContain(isHebrewScriptEdition(ed) ? "Frank Ruhl Libre" : "Source Serif 4");

    await page.screenshot({ path: join(shotDir, `shell-sample-${ed}.png`), fullPage: true });
    await page.context().close();
    const narrow = await open(path, { width: 375 });
    const overflow = await narrow.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await narrow.screenshot({ path: join(shotDir, `shell-sample-${ed}-mobile.png`), fullPage: true });
    expect(errorsOf(narrow)).toEqual([]);
    await narrow.context().close();
  });

  it("has zero axe violations (light and dark)", async () => {
    for (const dark of [false, true]) {
      const page = await open(path, { dark });
      expect(await page.getAttribute("html", "data-theme")).toBe(dark ? "dark" : null);
      expect(await page.locator(".theme-switch").isVisible()).toBe(true);
      const violations = await axe(page);
      expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
      if (dark) await page.screenshot({ path: join(shotDir, `shell-sample-${ed}-dark.png`), fullPage: true });
      expect(errorsOf(page)).toEqual([]);
      await page.context().close();
    }
  });

  it("print media hides nav, edition and theme switches, breadcrumb and player; times stay as text", async () => {
    const page = await open(path);
    await page.emulateMedia({ media: "print" });
    const display = (sel: string) =>
      page.$$eval(sel, (els) => els.map((e) => getComputedStyle(e).display));
    for (const sel of [".site-nav", ".edition-switch", ".theme-switch", ".breadcrumb", ".listen", "audio", ".skip-link", ".footer-links"]) {
      const values = await display(sel);
      expect(values.length, sel).toBeGreaterThan(0);
      expect(new Set(values), sel).toEqual(new Set(["none"]));
    }
    expect(await display("main")).toEqual(["block"]);
    expect(await display(".print-source")).toEqual(["block"]);
    const [timeColor, bodyColor, bg] = await page.evaluate(() => [
      getComputedStyle(document.querySelector("a.time")!).color,
      getComputedStyle(document.body).color,
      getComputedStyle(document.documentElement).backgroundColor,
    ]);
    expect(timeColor).toBe(bodyColor);
    expect(bg).toBe("rgb(255, 255, 255)");
    await page.screenshot({ path: join(shotDir, `shell-sample-${ed}-print.png`), fullPage: true });
    const pdf = await page.pdf({ format: "A4" });
    expect(pdf.byteLength).toBeGreaterThan(1000);
    await page.context().close();
  });
});

describe("edition switch", () => {
  it("keeps the path without script", async () => {
    const page = await open("/en/shell-sample/#s2", { js: false });
    const hrefs = await page.$$eval("a[data-edition-switch]", (as) => as.map((a) => a.getAttribute("href")));
    // header: every other edition; footer: "this page in …" for each
    expect(hrefs).toEqual(["/yi/shell-sample/", "/he/shell-sample/", "/yi/shell-sample/", "/he/shell-sample/"]);
    // the no-JS time link opens the media file at the recording-local time, fractional seconds kept
    expect(await page.locator("#s2 a.time").getAttribute("href")).toBe(
      "https://media.example.org/Sample%20Folder/Part%202.mp3#t=269.5",
    );
    await page.context().close();
  });

  it("keeps path and hash with script, also after the hash changes", async () => {
    const page = await open("/en/shell-sample/#s2");
    expect(await page.locator(".edition-switch a[hreflang=yi]").getAttribute("href")).toBe("/yi/shell-sample/#s2");
    expect(await page.locator(".edition-switch a[hreflang=he]").getAttribute("href")).toBe("/he/shell-sample/#s2");

    await page.evaluate(() => (location.hash = "#t=754"));
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".edition-switch a")].every((a) => a.getAttribute("href")?.endsWith("#t=754")),
    );

    // a hash set by replaceState (no hashchange event) is picked up on activation
    await page.evaluate(() => history.replaceState(null, "", "#s1"));
    await page.locator(".edition-switch a[hreflang=yi]").click();
    await page.waitForURL(`${origin}/yi/shell-sample/#s1`);
    expect(await page.getAttribute("html", "lang")).toBe("yi");
    expect(await page.locator("#s1").count()).toBe(1);

    // and back again from the footer link
    await page.evaluate(() => (location.hash = "#s0"));
    await page.locator(".footer-links a[data-edition-switch][hreflang=en]").click();
    await page.waitForURL(`${origin}/en/shell-sample/#s0`);

    // and to the Hebrew edition
    await page.evaluate(() => (location.hash = "#s2"));
    await page.locator(".edition-switch a[hreflang=he]").click();
    await page.waitForURL(`${origin}/he/shell-sample/#s2`);
    expect(await page.getAttribute("html", "lang")).toBe("he");
    expect(await page.getAttribute("html", "dir")).toBe("rtl");
    expect(errorsOf(page)).toEqual([]);
    await page.context().close();
  });
});

const rgb = (hex: string): string => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};
const pageBackground = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);

describe("colour theme", () => {
  it("is light paper by default, even when the OS prefers dark", async () => {
    const page = await open("/en/shell-sample/", { os: "dark" });
    expect(await page.getAttribute("html", "data-theme")).toBeNull();
    expect(await pageBackground(page)).toBe(rgb(colors.light.paper));
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("light");
    await page.context().close();
  });

  it("keeps the switch hidden without script", async () => {
    const page = await open("/en/shell-sample/", { js: false });
    expect(await page.locator(".theme-switch").count()).toBe(1);
    expect(await page.locator(".theme-switch").isHidden()).toBe(true);
    await page.context().close();
  });

  it.each(["en", "yi"] as const)("switches to dark and back, stored in the shared cookie (%s)", async (ed) => {
    const page = await open(`/${ed}/shell-sample/`);
    const pressed = () =>
      page.$$eval(".theme-switch button", (bs) => bs.map((b) => [b.dataset["themeValue"], b.getAttribute("aria-pressed")]));
    const cookie = async () => (await page.context().cookies()).find((c) => c.name === "emunas_theme");
    const dark = page.locator('.theme-switch button[data-theme-value="dark"]');
    const light = page.locator('.theme-switch button[data-theme-value="light"]');

    expect(await page.locator(".theme-switch").isVisible()).toBe(true);
    expect(await pressed()).toEqual([["light", "true"], ["dark", "false"]]);
    expect(await cookie()).toBeUndefined();

    await dark.click();
    expect(await page.getAttribute("html", "data-theme")).toBe("dark");
    expect(await pressed()).toEqual([["light", "false"], ["dark", "true"]]);
    expect(await pageBackground(page)).toBe(rgb(colors.dark.paper));
    const saved = await cookie();
    expect(saved?.value).toBe("dark");
    expect(saved?.path).toBe("/");
    expect(saved?.sameSite).toBe("Lax");
    // host-only on 127.0.0.1; about a year
    expect(saved?.domain).toBe("127.0.0.1");
    expect(saved!.expires - Date.now() / 1000).toBeGreaterThan(364 * 86400);

    await page.reload({ waitUntil: "load" });
    expect(await page.getAttribute("html", "data-theme")).toBe("dark");
    expect(await pressed()).toEqual([["light", "false"], ["dark", "true"]]);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: join(shotDir, `theme-${ed}-dark.png`), fullPage: true });

    await light.click();
    expect(await page.getAttribute("html", "data-theme")).toBeNull();
    expect((await cookie())?.value).toBe("light");
    await page.reload({ waitUntil: "load" });
    expect(await page.getAttribute("html", "data-theme")).toBeNull();
    expect(await pressed()).toEqual([["light", "true"], ["dark", "false"]]);
    expect(errorsOf(page)).toEqual([]);
    await page.context().close();
  });

  it("follows a choice made elsewhere when the page is shown again", async () => {
    const page = await open("/en/shell-sample/");
    await page.context().addCookies([{ name: "emunas_theme", value: "dark", url: origin }]);
    await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    expect(await page.getAttribute("html", "data-theme")).toBe("dark");
    expect(await page.getAttribute('.theme-switch button[data-theme-value="dark"]', "aria-pressed")).toBe("true");
    await page.context().close();
  });

  it("runs the init script under the production CSP", async () => {
    const page = await open("/en/shell-sample/", { dark: true, csp: true });
    expect(await page.getAttribute("html", "data-theme")).toBe("dark");
    expect(await page.locator(".theme-switch").isVisible()).toBe(true);
    expect(errorsOf(page).filter((e) => /Content Security Policy/i.test(e))).toEqual([]);
    await page.context().close();
  });

  it("is the only inline script in the build, and its hash is in public/_headers", () => {
    const html = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = join(dir, e.name);
        return e.isDirectory() ? html(p) : e.name.endsWith(".html") ? [p] : [];
      });
    const files = html(outDir);
    expect(files.length).toBeGreaterThan(10);
    const hashes = new Set<string>();
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const inline = [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
        .filter(([, attrs = ""]) => !/\bsrc=/.test(attrs) && !/type="?application\/(ld\+)?json/.test(attrs))
        .map(([, , body = ""]) => body);
      expect(inline, file).toEqual([THEME_INIT_SCRIPT]);
      hashes.add(createHash("sha256").update(inline[0] ?? "").digest("base64"));
    }
    expect(hashes.size).toBe(1);
    expect(headersTemplate).toContain(`'sha256-${[...hashes][0]}'`);
  });
});

describe("axe harness", () => {
  it("does report violations (guard against a silent checker)", async () => {
    const page = await open("/en/shell-sample/");
    await page.evaluate(() => {
      const img = document.createElement("img");
      img.src = "/favicon.svg";
      document.querySelector("main")!.append(img);
    });
    expect((await axe(page)).map((v) => v.id)).toContain("image-alt");
    await page.context().close();
  });
});

describe("root edition chooser", () => {
  it("offers every edition, Yiddish and Hebrew on the right, with zero axe violations", async () => {
    const page = await open("/");
    const yi = await page.locator("#chooser-yi").boundingBox();
    const he = await page.locator("#chooser-he").boundingBox();
    const en = await page.locator("#chooser-en").boundingBox();
    expect(yi!.x).toBeGreaterThan(en!.x);
    expect(he!.x).toBeGreaterThan(en!.x);
    for (const ed of EDS) expect(await page.locator(`a[href="/${ed}/"]`).count(), ed).toBeGreaterThan(0);
    expect(await axe(page)).toEqual([]);
    await page.screenshot({ path: join(shotDir, "root-chooser.png"), fullPage: true });
    await page.context().close();
  });
});

// ------------------------------------------------------------------ analytics (stats test build)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const collects = (from: number) => beacons.slice(from).filter((b) => b.method === "GET" && b.path === COLLECT_PATH);
/** Every event POSTed since `from`, each batch checked against the schema as Library's. */
function eventsSince(from: number): Record<string, unknown>[] {
  return beacons
    .slice(from)
    .filter((b) => b.method === "POST" && b.path === EVENT_PATH)
    .flatMap((b) => {
      const raw = JSON.parse(b.body) as { ev: unknown[] };
      const parsed = parseBatch("library", b.body);
      expect(parsed?.ev.length, b.body).toBe(raw.ev.length);
      return raw.ev as Record<string, unknown>[];
    });
}
/** Sends what the page's tracker holds, as leaving the page would. */
const hide = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
async function close(page: Page): Promise<void> {
  await page.context().close();
  await sleep(200);
}

describe("analytics", () => {
  it("counts a pageview as library with a clean path, and a visit event with it", async () => {
    const mark = beacons.length;
    const page = await open("/en/shell-sample/?q=private+words&utm_source=x#t=5", { stats: {} });
    await expect.poll(() => collects(mark).length, { timeout: 10_000 }).toBe(1);
    const c = collects(mark)[0]!;
    expect(c.query.get("sid")).toBe("library");
    expect(c.query.get("p")).toBe("/en/shell-sample/");
    expect(beacons.slice(mark).filter((b) => b.path === CACHE_PATH).map((b) => b.query.get("sid"))).toEqual(["library"]);
    expect(await page.evaluate((k) => localStorage.getItem(k), VISIT_KEY)).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await hide(page);
    await expect.poll(() => eventsSince(mark).length, { timeout: 5000 }).toBeGreaterThan(0);
    expect(eventsSince(mark)).toEqual([{ n: "visit", p: "/en/shell-sample/", d: true, w: true, m: true, since: "first" }]);
    // nothing the reader typed or the query string travels
    for (const b of beacons.slice(mark)) expect(`${b.query.toString()} ${b.body}`).not.toMatch(/private|words/);

    // the same browser again today: counted, but not a new visitor
    const again = beacons.length;
    await page.reload({ waitUntil: "load" });
    await expect.poll(() => collects(again).length, { timeout: 10_000 }).toBe(1);
    await hide(page);
    await expect.poll(() => eventsSince(again).length, { timeout: 5000 }).toBeGreaterThan(0);
    expect(eventsSince(again)).toEqual([{ n: "visit", p: "/en/shell-sample/", d: false, w: false, m: false, since: "today" }]);
    expect(errorsOf(page)).toEqual([]);
    await close(page);
  });

  it.each([
    ["Global Privacy Control", { gpc: true }],
    ["Do Not Track", { dnt: true }],
    ["the opt-out cookie", { optOut: true }],
  ] as const)("sends nothing with %s", async (_, signal) => {
    const mark = beacons.length;
    const page = await open("/yi/shell-sample/", { stats: signal });
    await sleep(1000);
    await page.locator(".edition-switch a[hreflang=he]").click();
    await page.waitForURL(`${origin}/he/shell-sample/`);
    await sleep(1000);
    await hide(page);
    await sleep(300);
    expect(beacons.slice(mark)).toEqual([]);
    expect(await page.evaluate((k) => localStorage.getItem(k), VISIT_KEY)).toBeNull();
    await close(page);
  });

  it("sends nothing from a page without the test flag (the test build is quiet by default)", async () => {
    const mark = beacons.length;
    const page = await open("/he/shell-sample/");
    await sleep(1000);
    await hide(page);
    await sleep(300);
    expect(beacons.slice(mark)).toEqual([]);
    await close(page);
  });

  it("counts the edition switch as ui_switch, with where it was clicked", async () => {
    const mark = beacons.length;
    const page = await open("/en/shell-sample/", { stats: {} });
    await expect.poll(() => collects(mark).length, { timeout: 10_000 }).toBe(1);
    await page.locator(".edition-switch a[hreflang=yi]").click();
    await page.waitForURL(`${origin}/yi/shell-sample/`);
    await expect.poll(() => eventsSince(mark).some((e) => e["n"] === "ui_switch"), { timeout: 5000 }).toBe(true);
    expect(eventsSince(mark).filter((e) => e["n"] === "ui_switch")).toEqual([
      { n: "ui_switch", p: "/en/shell-sample/", from: "en", to: "yi", at: "header" },
    ]);
    await expect.poll(() => collects(mark).map((c) => c.query.get("p")), { timeout: 10_000 }).toEqual(["/en/shell-sample/", "/yi/shell-sample/"]);
    expect(errorsOf(page)).toEqual([]);
    await close(page);
  });

  it("counts the root chooser and the 404 page (under the missing address)", async () => {
    const mark = beacons.length;
    const root = await open("/", { stats: {} });
    await expect.poll(() => collects(mark).map((c) => c.query.get("p")), { timeout: 10_000 }).toEqual(["/"]);
    expect(errorsOf(root)).toEqual([]);
    await close(root);
    const missing = beacons.length;
    const page = await open("/en/no-such-page/", { stats: {} });
    expect(await page.locator("#not-found-en").count()).toBe(1);
    await expect.poll(() => collects(missing).map((c) => [c.query.get("sid"), c.query.get("p")]), { timeout: 10_000 }).toEqual([
      ["library", "/en/no-such-page/"],
    ]);
    await close(page);
  });

  /** The first built shiur page whose HTML matches `re`, in edition `ed`. */
  function shiurPage(ed: string, re: RegExp): { path: string; html: string } {
    const dir = join(outDir, ed, "shiur");
    for (const id of readdirSync(dir).sort()) {
      const file = join(dir, id, "index.html");
      if (!existsSync(file)) continue;
      const html = readFileSync(file, "utf8");
      if (re.test(html)) return { path: `/${ed}/shiur/${id}/`, html };
    }
    throw new Error(`no ${ed} shiur page matches ${re}`);
  }

  it("counts listening, the improved-audio switch and a download on a shiur page", async () => {
    // One recording with an improved copy.
    const { path, html } = shiurPage("en", /data-cleaned="[^"]+"/);
    expect(html.match(/<audio class="listen-audio"/g)).toHaveLength(1);
    const rec = /<audio class="listen-audio"[^>]*data-rec="([^"]+)"/.exec(html)![1]!;
    const media = new URL(/data-original="([^"]+)"/.exec(html)![1]!).origin;
    const mark = beacons.length;
    const page = await open(path, { stats: {}, media });
    await expect.poll(() => collects(mark).length, { timeout: 10_000 }).toBe(1);

    await page.locator(".listen-version button").click();
    await page.locator("audio.listen-audio").evaluate((a: HTMLAudioElement) => a.play());
    await page.waitForFunction(() => document.querySelector<HTMLAudioElement>("audio.listen-audio")?.ended === true, undefined, { timeout: 10_000 });
    // The download link (its navigation stopped: the test only needs the click).
    await page.evaluate(() => {
      document.addEventListener("click", (e) => e.preventDefault(), { capture: true });
      document.querySelector<HTMLAnchorElement>(".track a.download")!.click();
    });
    await hide(page);
    await expect.poll(() => eventsSince(mark).some((e) => e["n"] === "download"), { timeout: 5000 }).toBe(true);
    const ev = eventsSince(mark).filter((e) => e["n"] !== "visit");
    const p = path;
    expect(ev.filter((e) => e["n"] !== "listen_milestone")).toEqual([
      { n: "audio_version", p, to: "c" },
      { n: "play_start", p, id: rec, version: "c", resume: false },
      { n: "listen_end", p, id: rec },
      { n: "download", p, id: rec, version: "c" },
    ]);
    // Seconds actually heard of 2: at least the first milestones, each once.
    const pcts = ev.filter((e) => e["n"] === "listen_milestone").map((e) => e["pct"]);
    expect(pcts.slice(0, 2)).toEqual([25, 50]);
    expect(new Set(pcts).size).toBe(pcts.length);
    for (const e of ev) expect(e["id"] ?? rec).toBe(rec);
    await close(page);
  });

  it("counts opening the read-along view once", async () => {
    const { path } = shiurPage("yi", /<details class="transcript"/);
    const mark = beacons.length;
    const page = await open(path, { stats: {} });
    await expect.poll(() => collects(mark).length, { timeout: 10_000 }).toBe(1);
    const summary = page.locator("details.transcript > summary");
    await summary.click();
    await summary.click();
    await summary.click();
    await hide(page);
    await expect.poll(() => eventsSince(mark).some((e) => e["n"] === "transcript_open"), { timeout: 5000 }).toBe(true);
    expect(eventsSince(mark).filter((e) => e["n"] !== "visit")).toEqual([{ n: "transcript_open", p: path }]);
    await close(page);
  });

  it("runs under the production CSP (connect-src 'self')", async () => {
    expect(csp).toMatch(/connect-src 'self';/);
    const mark = beacons.length;
    const page = await open("/he/shell-sample/", { csp: true, stats: {} });
    await expect.poll(() => collects(mark).length, { timeout: 10_000 }).toBe(1);
    await hide(page);
    await expect.poll(() => eventsSince(mark).length, { timeout: 5000 }).toBe(1);
    expect(errorsOf(page)).toEqual([]);
    await close(page);
  });

  it("links to the Privacy page on the home site from the footer, away from the dedication", async () => {
    const page = await open("/he/shell-sample/", { js: false });
    const links = page.locator(".site-footer .footer-links a");
    expect(await links.last().getAttribute("href")).toMatch(/\/he\/privacy\/$/);
    expect(await page.locator(".site-footer > :last-child").getAttribute("class")).not.toContain("footer-links");
    await page.context().close();
  });

  describe("bundle", () => {
    const astro = () => join(outDir, "_astro");
    const js = () => readdirSync(astro()).filter((f) => f.endsWith(".js"));
    const br = (f: string) => brotliCompressSync(readFileSync(join(astro(), f)), { params: { [zc.BROTLI_PARAM_QUALITY]: 11 } }).length;
    const one = (pred: (name: string, text: string) => boolean, what: string): string => {
      const found = js().filter((f) => pred(f, readFileSync(join(astro(), f), "utf8")));
      expect(found, what).toHaveLength(1);
      return found[0]!;
    };
    const log = (what: string, f: string) => console.log(`[quiet analytics] ${what} ${f}: ${br(f)} B brotli`);

    it("keeps the listening statistics in their own chunk within 1.5 KB brotli", () => {
      const f = one((n) => n.startsWith("listen-stats."), "listen-stats chunk");
      log("listen-stats", f);
      expect(br(f)).toBeLessThanOrEqual(1.5 * 1024);
    });

    it("keeps the Counterscale tracker in its own chunk within 1.5 KB brotli", () => {
      const f = one((_, t) => t.includes("XMLHttpRequest") && t.includes("/cache"), "tracker chunk");
      log("tracker", f);
      expect(br(f)).toBeLessThanOrEqual(1.5 * 1024);
    });

    it("keeps the stats glue every page loads, with the shared chunk it imports, within 3.5 KB brotli", () => {
      // The shared chunk with the gate, the event queue, the pageview starter and the click glue,
      // and what it imports. Rollup moves small shared modules (the UI language tables) between
      // the glue and Vite's preload-helper chunk as the site's scripts change, so the two are
      // measured together: both load on every page.
      const f = one((_, t) => t.includes(OPT_OUT_COOKIE), "stats glue chunk");
      log("stats glue", f);
      const base = one((n) => n.startsWith("Base.astro"), "Base glue");
      expect(readFileSync(join(astro(), base), "utf8")).toContain(f);
      const imports = [...readFileSync(join(astro(), f), "utf8").matchAll(/from\s*"\.\/([^"]+\.js)"/g)].map((m) => m[1]!);
      for (const i of imports) log("stats glue imports", i);
      const total = [f, ...imports].reduce((n, x) => n + br(x), 0);
      expect(br(f), "needs the tree-shakable @emunas/analytics schema (cs-plan T4 report)").toBeLessThanOrEqual(2.75 * 1024);
      expect(total).toBeLessThanOrEqual(3.5 * 1024);
    });

    it("keeps this week's script within 2.25 KB, the spoken-language control within 0.75 KB and the week-stats chunk within 1 KB brotli", () => {
      // An entry's own script with the chunks only it and its siblings import; the stats glue and
      // Vite's preload helper are shared with every page and counted above.
      const shared = (f: string) => f.startsWith("Base.astro") || f.startsWith("preload-helper") || readFileSync(join(astro(), f), "utf8").includes(OPT_OUT_COOKIE);
      const own = (entry: string) => {
        const imports = [...readFileSync(join(astro(), entry), "utf8").matchAll(/from\s*"\.\/([^"]+\.js)"/g)].map((m) => m[1]!).filter((f) => !shared(f));
        const total = [entry, ...imports].reduce((n, f) => n + br(f), 0);
        console.log(`[quiet analytics] ${entry} with its own imports (${imports.join(", ") || "none"}): ${total} B brotli`);
        return total;
      };
      // The title page: the visitor's day (`showVisitorDay`, @emunas/calendar/week-client) and the player, with its resume store.
      const week = one((n) => n.startsWith("ThisWeek.astro"), "this week entry");
      expect(own(week)).toBeLessThanOrEqual(2.25 * 1024);
      expect(readFileSync(join(astro(), week), "utf8")).toContain("week-stats.");
      const spoken = one((n) => n.startsWith("SpokenPref.astro"), "spoken-language control entry");
      expect(own(spoken)).toBeLessThanOrEqual(0.75 * 1024);
      const stats = one((n) => n.startsWith("week-stats."), "week-stats chunk");
      log("week-stats", stats);
      expect(br(stats)).toBeLessThanOrEqual(1024);
    });

    it("keeps the player entry within 6 KB and the search glue within 3 KB brotli with analytics on", () => {
      const player = one((n) => n.startsWith("ShiurPage.astro"), "shiur page entry");
      log("player entry", player);
      expect(br(player)).toBeLessThanOrEqual(6 * 1024);
      const search = readFileSync(join(outDir, "en", "search", "index.html"), "utf8");
      const glue = [...search.matchAll(/<script[^>]*\ssrc="\/_astro\/([^"]+)"/g)]
        .map((m) => m[1]!)
        .filter((s) => !s.includes("Base.astro") && !s.includes("SpokenPref.astro"));
      expect(glue).toHaveLength(1);
      log("search glue", glue[0]!);
      expect(br(glue[0]!)).toBeLessThanOrEqual(3 * 1024);
    });
  });
});
