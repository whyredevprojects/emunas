/**
 * The home site on a real build (`astro build` into a temporary directory, hosts from
 * EMUNAS_DOMAIN): every page exists in every interface language (`UI_LANGS`) at its path, with
 * `<html lang dir>`, the language switch and a complete hreflang set; every page ends with the
 * dedication alone in its footer, is self-canonical on the apex, follows the naming and CSP rules,
 * and links only /files/ paths in the manifest. The home page has "This week" (shiurim to play,
 * by the language rule, with the days around the build day carried for the visitor's day) and a
 * search field for the Library.
 *
 * The build reads a corpus built here from the repository's data (packages/corpus/src/cli.ts into a
 * temporary directory, so the test needs no prior `corpus:build`), on a pinned build day.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WEEK_DAYS_AFTER, WEEK_DAYS_BEFORE, addIsoDays } from "@emunas/calendar/week";
import type { IndexRow } from "@emunas/corpus/public";
import { PRIVACY_SECTIONS, UI_DIR, UI_ENDONYM, UI_LANGS, languageName, otherUiLangs, siteStatsLabel } from "@emunas/i18n";
import { THEME_INIT_SCRIPT } from "@emunas/tokens";
import { DEDICATION } from "../src/components/dedication.ts";
import { useT } from "../src/i18n/index.ts";
import { checkFiles } from "../src/lib/check-files.ts";
import { DOWNLOADER_FILES, DOWNLOADER_SUMS, guiFile } from "../src/lib/downloader.ts";
import { HOME_DEFAULT_LANG, HOME_PRIVACY_PAGE, homePath } from "@emunas/links";
import { shiurLangsFor } from "../src/lib/this-week.ts";
import { OG_LOCALE, PAGES, SITEMAP_PATHS } from "../src/lib/seo.ts";
import { astroBuild } from "./astro-build.ts";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = join(app, "src", "data", "legacy-files.json");
const repo = join(app, "..", "..");
const DOMAIN = "example.org";
const MEDIA = "https://media.example.org";
/** Thursday 9 Kislev 5787: the window runs to Sunday, when the parsha turns from Vayeitzei to Vayishlach. */
const BUILD_DATE = "2026-11-19";

let work = "";
let dist = "";
let statsDist = "";
let corpus = "";

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "home-build-"));
  corpus = join(work, "corpus");
  const c = spawnSync(join(repo, "node_modules", ".bin", "tsx"), [join(repo, "packages", "corpus", "src", "cli.ts"), "--out", corpus, "--media-origin", MEDIA], {
    cwd: repo,
    env: { ...process.env, INIT_CWD: repo },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (c.status !== 0) throw new Error(`corpus:build failed:\n${c.stdout.slice(-4000)}\n${c.stderr.slice(-4000)}`);
  const env = { EMUNAS_DOMAIN: DOMAIN, EMUNAS_DEPLOY: "", CI: "", EMUNAS_CORPUS_DIR: corpus, EMUNAS_BUILD_DATE: BUILD_DATE };
  dist = join(work, "dist");
  const b = astroBuild(app, dist, env);
  if (b.status !== 0) throw new Error(`astro build failed:\n${b.stdout.slice(-4000)}\n${b.stderr.slice(-4000)}`);
  // The same site with analytics on, same-origin (what a deploy build gets).
  statsDist = join(work, "dist-stats");
  const s = astroBuild(app, statsDist, { ...env, EMUNAS_STATS_URL: "/_e" });
  if (s.status !== 0) throw new Error(`astro build (stats) failed:\n${s.stdout.slice(-4000)}\n${s.stderr.slice(-4000)}`);
}, 600_000);

afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function htmlFiles(): string[] {
  return walk(dist)
    .filter((f) => f.endsWith(".html"))
    .map((f) => relative(dist, f).split(sep).join("/"))
    .sort();
}

const read = (f: string) => readFileSync(join(dist, f), "utf8");
const pathOf = (f: string) => (f === "index.html" ? "/" : `/${f.replace(/index\.html$/, "")}`);
const fileOf = (p: string) => `${p.slice(1)}index.html`;

describe("the built home site", () => {
  it("builds every page in every language at its path, and one 404", () => {
    const want = ["404.html", ...UI_LANGS.flatMap((l) => PAGES.map((p) => fileOf(homePath(l, p))))].sort();
    expect(htmlFiles()).toEqual(want);
    expect(htmlFiles()).toContain("index.html");
    expect(htmlFiles()).toContain("he/about/index.html");
    expect(htmlFiles()).toContain("yi/index.html");
  });

  it("has no /en/ prefix and no redirect pages", () => {
    expect(existsSync(join(dist, HOME_DEFAULT_LANG))).toBe(false);
    for (const f of htmlFiles()) expect(read(f), f).not.toMatch(/http-equiv="refresh"/i);
  });

  it("sets <html lang dir> from the page language", () => {
    for (const lang of UI_LANGS) {
      for (const p of PAGES) {
        const f = fileOf(homePath(lang, p));
        expect(read(f), f).toMatch(new RegExp(`<html lang="${lang}" dir="${UI_DIR[lang]}"`));
      }
    }
    expect(read("he/index.html")).toMatch(/<html lang="he" dir="rtl"/);
    expect(read("yi/index.html")).toMatch(/<html lang="yi" dir="rtl"/);
    expect(read("index.html")).toMatch(/<html lang="en" dir="ltr"/);
  });

  it("links the same page in every other language from the switch, as plain links", () => {
    for (const lang of UI_LANGS) {
      for (const p of PAGES) {
        const f = fileOf(homePath(lang, p));
        const html = read(f);
        const sw = /<p class="lang-switch">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
        const links = [...sw.matchAll(/<a href="([^"]+)" hreflang="([^"]+)" lang="([^"]+)" dir="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => m.slice(1));
        expect(links, f).toEqual(otherUiLangs(lang).map((o) => [homePath(o, p), o, o, UI_DIR[o], UI_ENDONYM[o]]));
        for (const o of otherUiLangs(lang)) {
          expect(html, f).toContain(`<a href="${homePath(o, p)}" hreflang="${o}" data-lang-switch>${useT(lang)("footer.inLanguage", { language: languageName(o, lang) })}</a>`);
        }
      }
    }
  });

  it("has a complete hreflang set and og:locale on every page", () => {
    for (const lang of UI_LANGS) {
      for (const p of PAGES) {
        const f = fileOf(homePath(lang, p));
        const html = read(f);
        const alts = [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map((m) => [m[1], m[2]]);
        expect(alts, f).toEqual([
          ...UI_LANGS.map((l) => [l, `https://${DOMAIN}${homePath(l, p)}`]),
          ["x-default", `https://${DOMAIN}${homePath(HOME_DEFAULT_LANG, p)}`],
        ]);
        expect(html, f).toContain(`<meta property="og:locale" content="${OG_LOCALE[lang]}">`);
      }
    }
  });

  it("ends every page's footer with the dedication, alone, in Hebrew", () => {
    const bad: string[] = [];
    for (const f of htmlFiles()) {
      const html = read(f);
      if (html.split(DEDICATION).length - 1 !== 1) bad.push(`${f}: not exactly once`);
      const footer = /<footer class="site-foot"[^>]*>([\s\S]*?)<\/footer>/u.exec(html)?.[1] ?? "";
      const last = /<p\b([^>]*)>([^<]*)<\/p>\s*$/u.exec(footer);
      if (!last || last[2] !== DEDICATION) bad.push(`${f}: not the footer's last line`);
      else if (!/lang="he"/.test(last[1] ?? "") || !/dir="rtl"/.test(last[1] ?? "")) bad.push(`${f}: not lang="he" dir="rtl"`);
      const after = html.slice(html.lastIndexOf("</footer>") + "</footer>".length).replace(/\s+/g, "");
      if (after !== "</body></html>") bad.push(`${f}: content after the footer`);
    }
    expect(bad).toEqual([]);
  });

  it("is self-canonical on the apex; 404 is noindex", () => {
    for (const f of htmlFiles()) {
      const html = read(f);
      if (f === "404.html") {
        expect(html).toContain('<meta name="robots" content="noindex">');
        expect(html).not.toContain('rel="canonical"');
        continue;
      }
      expect(html, f).toContain(`<link rel="canonical" href="https://${DOMAIN}${pathOf(f)}">`);
      expect(html, f).not.toContain('name="robots"');
      expect(html.match(/<h1\b/g), f).toHaveLength(1);
      expect(html, f).toMatch(/<meta name="description" content="[^"]{40,}">/);
    }
  });

  it("lists every page but 404 in the sitemap, and robots.txt names it", () => {
    const pages = htmlFiles().filter((f) => f !== "404.html").map(pathOf).sort();
    expect([...SITEMAP_PATHS].sort()).toEqual(pages);
    const xml = read("sitemap.xml");
    for (const p of pages) expect(xml).toContain(`<loc>https://${DOMAIN}${p}</loc>`);
    expect(read("robots.txt")).toContain(`Sitemap: https://${DOMAIN}/sitemap.xml`);
  });

  it("links Library and Analyze in the page's language, and their other editions beside", () => {
    for (const lang of UI_LANGS) {
      const html = read(fileOf(homePath(lang, "/")));
      expect(html).toContain(`<a class="pill pill--ink" href="https://library.${DOMAIN}/${lang}/">`);
      expect(html).toContain(`<a class="pill" href="https://analyze.${DOMAIN}/${lang}/">`);
      for (const o of otherUiLangs(lang)) {
        expect(html).toContain(`<a href="https://library.${DOMAIN}/${o}/" lang="${o}" dir="${UI_DIR[o]}" hreflang="${o}">${UI_ENDONYM[o]}</a>`);
        expect(html).toContain(`<a href="https://analyze.${DOMAIN}/${o}/" lang="${o}" dir="${UI_DIR[o]}" hreflang="${o}">${UI_ENDONYM[o]}</a>`);
      }
    }
  });

  it("shows each page's copy in its own language", () => {
    for (const lang of UI_LANGS) {
      const t = useT(lang);
      const html = read(fileOf(homePath(lang, "/")));
      expect(html).toContain(`<h1 id="h1">${t("home.h1")}</h1>`);
      expect(html).toContain(`<title>${t("site.homeTitle").replace(/"/g, "&quot;")}</title>`);
    }
    // No placeholder left unfilled anywhere.
    for (const f of htmlFiles()) expect(read(f).replace(/<script[\s\S]*?<\/script>/g, ""), f).not.toMatch(/\{[A-Za-z_]+\}/);
  });

  it("marks the English essay and sefer titles English on a page in another language", () => {
    for (const lang of otherUiLangs(HOME_DEFAULT_LANG)) {
      const essays = read(fileOf(homePath(lang, "/essays/")));
      expect(essays).toMatch(/<a href="\/files\/essays\/noach\.pdf" lang="en" dir="ltr">/);
      expect(essays).toContain(useT(lang)("note.inEnglish"));
      expect(read(fileOf(homePath(lang, "/sefarim/")))).toMatch(/<li lang="en" dir="ltr"> ?<span class="bt">/);
    }
    expect(read("essays/index.html")).toMatch(/<a href="\/files\/essays\/noach\.pdf">/);
  });

  it("puts the Library first and emphasized, Analyze second", () => {
    const html = read("index.html");
    expect(html).toMatch(/<a class="pill pill--ink" href="https:\/\/library\.[^"]+">Library /);
    expect(html).toMatch(/<a class="pill" href="https:\/\/analyze\.[^"]+">Analyze /);
    expect(html).toMatch(/class="door door--library door--primary"[\s\S]*class="door door--listen"/);
  });

  it("follows the naming rules and never mentions transcripts", () => {
    // שליט"א in any quote form (in HTML `&quot;`); not the word שליטה, "dominion"
    const shlita = /shlit|שליט(?:["״'׳]|&quot;)א/i;
    // The shiurim's own titles and summaries (This week's cards and their templates) name other
    // people, "the Rav of Sanz", "דער רבונו של עולם": only the site's copy is held to "the Rav".
    const generated = /<template\b[\s\S]*?<\/template>|<h3 class="wk-title"[^>]*>[\s\S]*?<\/h3>|<p class="wk-summary"[^>]*>[\s\S]*?<\/p>/g;
    let cardTexts = 0;
    for (const f of htmlFiles()) {
      const html = read(f);
      const copy = html.replace(generated, " ").replace(/<[^>]+>/g, " ");
      expect(copy, f).not.toMatch(/\bthe Ro?v\b|דער רב(?![א-ת])|(?<![א-ת])הרב(?![א-ת])|transcri|\bASR\b|תמלול|תמליל/i);
      expect(copy, f).not.toMatch(shlita);
      for (const m of html.match(generated) ?? []) {
        cardTexts++;
        expect(m.replace(/<[^>]+>/g, " "), f).not.toMatch(shlita);
        expect(m, f).not.toMatch(/transcri|\bASR\b|תמלול|תמליל/i);
      }
    }
    expect(cardTexts).toBeGreaterThan(0);
  });

  it("loads nothing from outside the site and has no inline styles or scripts but the theme init", () => {
    const init = `<script>${THEME_INIT_SCRIPT}</script>`;
    for (const f of htmlFiles()) {
      const html = read(f);
      expect(html, f).not.toMatch(/<link(?![^>]*rel="(?:canonical|alternate)")[^>]+href="https?:/);
      // Exactly one inline script, the colour-theme init, byte for byte (the CSP allows its hash),
      // in <head> before any stylesheet.
      expect(html.split(init).length - 1, f).toBe(1);
      expect(html.indexOf(init), f).toBeLessThan(html.indexOf('rel="stylesheet"'));
      expect(html.replace(init, ""), f).not.toMatch(/<script\b(?![^>]*\bsrc=)/);
      expect(html, f).not.toMatch(/<style\b/);
      expect(html, f).not.toMatch(/\sstyle=/);
      expect(html, f).not.toMatch(/fonts\.googleapis|fonts\.gstatic/);
    }
  });

  it("links only /files/ paths that are in the manifest, including every essay", () => {
    const r = checkFiles(dist, manifest);
    expect(r.missing).toEqual([]);
    const essays = read("essays/index.html");
    const manifestEssays = (JSON.parse(readFileSync(manifest, "utf8")) as { kind: string; path: string }[]).filter((x) => x.kind === "essay");
    for (const e of manifestEssays) expect(essays, e.path).toContain(`href="${e.path}"`);
  });
});

describe("the home page: masthead and search", () => {
  const page = (lang: (typeof UI_LANGS)[number]) => read(fileOf(homePath(lang, "/")));

  it("opens with the portrait, the name and the lede; the introduction is on /about/", () => {
    for (const lang of UI_LANGS) {
      const html = page(lang);
      const t = useT(lang);
      const mast = /<section class="mast"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
      expect(mast, lang).toMatch(/<img class="mast-portrait" src="\/files\/images\/portrait\.jpg" alt="[^"]+" width="150" height="150" decoding="async">/);
      expect(mast, lang).not.toContain("loading=");
      expect(mast.indexOf("mast-portrait"), lang).toBeLessThan(mast.indexOf("<h1"));
      expect(mast, lang).toContain(esc(t("home.lede")));
      expect(mast, lang).toMatch(/<p class="mast-phone">[^<]*<a href="tel:\+16469929900" dir="ltr">646\.992\.9900<\/a>/);
      // the quote is a band further down, not in the masthead
      expect(mast, lang).not.toContain(esc(t("home.quote")));
      expect(html, lang).toContain(`<figure class="quote-band">`);
      expect(html, lang).not.toContain("dropcap");
      expect(read(fileOf(homePath(lang, "/about/"))), lang).toContain(`<p class="dropcap">${esc(t("about.intro"))}</p>`);
    }
  });

  it("has a search field that searches the Library in the page's language", () => {
    for (const lang of UI_LANGS) {
      const html = page(lang);
      const form = /<form class="search"[^>]*>[\s\S]*?<\/form>/.exec(html)?.[0] ?? "";
      expect(form, lang).toContain(`role="search" method="get" action="https://library.${DOMAIN}/${lang}/search/"`);
      expect(form, lang).toMatch(/<input id="home-q" type="search" name="q"/);
      expect(form, lang).toMatch(/<label class="vh" for="home-q">[^<]+<\/label>/);
      expect(form, lang).toMatch(/<button type="submit">[^<]+<\/button>/);
    }
  });

  it("teases three sefarim and links the whole shelf", () => {
    for (const lang of UI_LANGS) {
      const html = page(lang);
      const shelf = /<ul class="shelf shelf--row">([\s\S]*?)<\/ul>/.exec(html)?.[1] ?? "";
      expect(shelf.match(/<li/g), lang).toHaveLength(3);
      expect(html, lang).toContain(`href="${homePath(lang, "/sefarim/")}"`);
    }
  });
});

describe("the home page: This week", () => {
  const page = (lang: (typeof UI_LANGS)[number]) => read(fileOf(homePath(lang, "/")));
  const section = (html: string) => /<section class="wk"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
  const grid = (html: string) => {
    const s = section(html);
    return s.slice(s.indexOf("data-week-grid"), s.indexOf("<template"));
  };
  const cards = (html: string) => [...html.matchAll(/<article class="wk-card" data-occasion="([^"]+)" data-kind="([^"]+)" data-shiur="([^"]+)" data-lang="([^"]+)">([\s\S]*?)<\/article>/g)];
  const rows = () => new Map((JSON.parse(readFileSync(join(corpus, "index.json"), "utf8")) as { shiurim: IndexRow[] }).shiurim.map((r) => [r.id, r]));

  it("is built for the build day and shown as such without script", () => {
    for (const lang of UI_LANGS) {
      const s = section(page(lang));
      expect(s, lang).toContain(`data-this-week data-week-date="${BUILD_DATE}"`);
      const today = new RegExp(`<p data-day="${BUILD_DATE}" data-blocks="([^"]*)"`).exec(s)?.[1] ?? "";
      expect(today, lang).toBe("parsha:vayeitzei zman:yud-tes-kislev:2026-11-29:soon");
      expect([...new Set(cards(grid(s)).map((c) => c[1]))], lang).toEqual(["vayeitzei", "yud-tes-kislev"]);
      // at most three cards: the parsha per language, one for the zman
      expect(cards(grid(s)).length, lang).toBeLessThanOrEqual(3);
      expect(cards(grid(s)).filter((c) => c[2] === "zman").length, lang).toBe(1);
      // the Hebrew date is shown by the script only for the visitor's own day
      expect(s, lang).toMatch(/<p class="wk-date" data-week-lead hidden>/);
      expect(s, lang).not.toMatch(/<section class="wk"[^>]*\shidden/);
    }
  });

  it("carries every day of the window and every block it names as a template", () => {
    for (const lang of UI_LANGS) {
      const s = section(page(lang));
      const days = [...s.matchAll(/<p data-day="([^"]+)" data-blocks="([^"]*)" data-seasons(?:="([^"]*)")?>/g)];
      const want = Array.from({ length: WEEK_DAYS_BEFORE + 1 + WEEK_DAYS_AFTER }, (_, i) => addIsoDays(BUILD_DATE, i - WEEK_DAYS_BEFORE));
      expect(days.map((d) => d[1]), lang).toEqual(want);
      const keys = new Set(days.flatMap((d) => `${d[2]} ${d[3] ?? ""}`.split(" ").filter(Boolean)));
      // the day before, Yud-Tes Kislev is eleven days off: a link line, not a card
      expect(days[0]![3], lang).toBe("zman:yud-tes-kislev:2026-11-29:next");
      // Sunday is Vayishlach's week
      expect(keys.has("parsha:vayishlach"), lang).toBe(true);
      for (const k of keys) expect(s, `${lang} ${k}`).toContain(`<template data-week-block="${k}">`);
    }
  });

  it("plays the page language's shiurim and Yiddish ones: English and Yiddish in English, Yiddish in Yiddish and Hebrew", () => {
    const all = rows();
    expect(shiurLangsFor("en")).toEqual(["en", "yi"]);
    expect(shiurLangsFor("yi")).toEqual(["yi"]);
    expect(shiurLangsFor("he")).toEqual(["yi"]);
    for (const lang of UI_LANGS) {
      const s = section(page(lang));
      const cs = cards(s);
      expect(cs.length, lang).toBeGreaterThan(0);
      const byOccasion = new Map<string, string[]>();
      for (const c of cs) {
        const key = `${c[1]}|${s.slice(0, c.index).lastIndexOf("<template")}`;
        byOccasion.set(key, [...(byOccasion.get(key) ?? []), c[4]!]);
        expect(shiurLangsFor(lang), `${lang} ${c[3]}`).toContain(c[4]);
        expect(all.get(c[3]!)?.lang, c[3]).toBe(c[4]);
      }
      // at most one card per spoken language per occasion
      for (const [k, ls] of byOccasion) expect(new Set(ls).size, `${lang} ${k}`).toBe(ls.length);
    }
    // the English page has both languages where the occasion has both
    const en = cards(grid(page("en")));
    expect(en.filter((c) => c[1] === "vayeitzei").map((c) => c[4]).sort()).toEqual(["en", "yi"]);
    expect(cards(grid(page("he"))).map((c) => c[4])).toEqual(["yi", "yi"]);
  });

  it("gives each card a native player for the first recording and the shiur in the Library and Analyze", () => {
    const all = rows();
    for (const lang of UI_LANGS) {
      for (const c of cards(section(page(lang)))) {
        const body = c[5]!;
        const id = c[3]!;
        const rec = all.get(id)!.recordingIds[0]!;
        expect(body, id).toMatch(new RegExp(`<audio class="wk-audio" controls preload="none" src="${MEDIA.replace(/\./g, "\\.")}/[^"]+\\.mp3" data-rec="${rec}"`));
        // the player is named by the shiur's title alone
        const unescape = (x: string) => x.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
        const title = unescape(/<h3 class="wk-title"[^>]*>([^<]+)<\/h3>/.exec(body)?.[1] ?? "");
        expect(unescape(/<audio [^>]*aria-label="([^"]*)"/.exec(body)?.[1] ?? ""), id).toBe(title);
        expect(body, id).toContain(`<a href="https://library.${DOMAIN}/${lang}/shiur/${id}/">${esc(useT(lang)("week.openLibrary"))}</a>`);
        expect(body, id).toMatch(new RegExp(`<a href="https://analyze\\.${DOMAIN.replace(".", "\\.")}/${lang}/[^"]*${id}[^"]*">`));
        expect(body, id).toMatch(/<h3 class="wk-title"[^>]*>[^<]+<\/h3>/);
        expect(body, id).toContain(languageName(c[4] as "en" | "yi", lang));
      }
    }
  });

  it("marks a title or summary in another language than the page's", () => {
    let hebrewTitles = 0;
    for (const c of cards(section(page("en")))) {
      const title = /<h3 class="wk-title"[^>]*>([^<]+)<\/h3>/.exec(c[5]!)?.[1] ?? "";
      if (!/[A-Za-z]/.test(title)) {
        hebrewTitles++;
        expect(c[5], c[3]).toContain('<h3 class="wk-title" lang="yi" dir="rtl">');
      }
      const summary = /<p class="wk-summary"([^>]*)>/.exec(c[5]!)?.[1];
      if (summary !== undefined && c[4] === "en") expect(summary, c[3]).toBe("");
    }
    expect(hebrewTitles).toBeGreaterThan(0);
  });

  it("picks the same shiurim on every build", () => {
    const again = join(work, "dist-again");
    const b = astroBuild(app, again, { EMUNAS_DOMAIN: DOMAIN, EMUNAS_DEPLOY: "", CI: "", EMUNAS_CORPUS_DIR: corpus, EMUNAS_BUILD_DATE: BUILD_DATE });
    expect(b.status).toBe(0);
    for (const lang of UI_LANGS) {
      const f = fileOf(homePath(lang, "/"));
      expect(section(readFileSync(join(again, f), "utf8")), lang).toBe(section(read(f)));
    }
  }, 300_000);
});

/** Text as Astro writes it into HTML. */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

describe("the Privacy page", () => {
  const html = (lang: (typeof UI_LANGS)[number]) => read(fileOf(homePath(lang, HOME_PRIVACY_PAGE)));

  it("has every section in order, in the page's language", () => {
    for (const lang of UI_LANGS) {
      const page = html(lang);
      const ids = [...page.matchAll(/<h2 id="([^"]+)">([^<]*)<\/h2>/g)].map((m) => [m[1], m[2]]);
      const want = PRIVACY_SECTIONS.map((sec) => [sec.id, siteStatsLabel(sec.heading, lang)]);
      expect(ids.filter(([id]) => PRIVACY_SECTIONS.some((sec) => sec.id === id)), lang).toEqual(want);
      for (const sec of PRIVACY_SECTIONS) {
        for (const p of sec.paragraphs) expect(page, `${lang} ${p}`).toContain(`<p>${esc(siteStatsLabel(p, lang))}</p>`);
      }
      expect(page).toContain(`<h1>${esc(siteStatsLabel("title", lang))}</h1>`);
    }
  });

  it("has the opt-out toggle hidden until its script runs, a status line, and a noscript line", () => {
    for (const lang of UI_LANGS) {
      const page = html(lang);
      expect(page, lang).toMatch(/<div class="opt-out" data-opt-out data-messages="[^"]+" hidden>/);
      expect(page, lang).toMatch(/<button type="button" class="button opt-out-toggle" aria-pressed="false" aria-describedby="opt-out-status">/);
      expect(page, lang).toContain(esc(siteStatsLabel("optOut.turnOff", lang)));
      expect(page, lang).toContain('<p id="opt-out-status" class="opt-out-status" role="status"></p>');
      expect(page, lang).toContain(`<noscript><p class="opt-out-status">${esc(siteStatsLabel("optOut.noScript", lang))}</p></noscript>`);
      // The script is bundled (an external module), inside <main>.
      const main = /<main[^>]*>([\s\S]*?)<\/main>/.exec(page)?.[1] ?? "";
      expect(main, lang).toMatch(/<script type="module" src="\/_astro\/[^"]+\.js"><\/script>/);
    }
  });

  it("is linked from every page's footer list, not from the header", () => {
    for (const f of htmlFiles()) {
      const page = read(f);
      const lang = (/<html lang="([^"]+)"/.exec(page)?.[1] ?? HOME_DEFAULT_LANG) as (typeof UI_LANGS)[number];
      const link = `<a href="${homePath(lang, HOME_PRIVACY_PAGE)}">${esc(siteStatsLabel("footerLink", lang))}</a>`;
      const footerNav = /<nav aria-labelledby="f-site">([\s\S]*?)<\/nav>/.exec(page)?.[1] ?? "";
      expect(footerNav, f).toContain(`<li>${link}</li>`);
      const primary = /<nav class="primary"[^>]*>([\s\S]*?)<\/nav>/.exec(page)?.[1] ?? "";
      expect(primary, f).toContain("<li>");
      expect(primary, f).not.toContain(HOME_PRIVACY_PAGE);
    }
  });
});

describe("the Download page", () => {
  const page = (lang: (typeof UI_LANGS)[number]) => read(fileOf(homePath(lang, "/download/")));

  it("is complete without script: both big buttons, every file and the checksums, nothing filled in", () => {
    for (const lang of UI_LANGS) {
      const html = page(lang);
      const get = /<section class="get"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
      expect(get, lang).toContain(`<a class="get-btn" href="${guiFile("windows").path}" data-file="${guiFile("windows").path}">`);
      expect(get, lang).toContain(`<a class="get-btn" href="${guiFile("mac-apple").path}" data-file="${guiFile("mac-apple").path}">`);
      expect(get, lang).toContain(`href="${guiFile("mac-intel").path}"`);
      expect(get, lang).not.toContain("data-match");
      // what the script shows is hidden until then
      for (const m of get.matchAll(/<[^>]*(?:data-size|data-version|data-note|data-arm-other|class="get-yours")[^>]*>/g)) expect(m[0], lang).toMatch(/\shidden[\s>]/);
      for (const f of DOWNLOADER_FILES) expect(html, `${lang} ${f.name}`).toContain(`<a class="dlbtn" href="${f.path}">`);
      expect(html, lang).toContain(`href="${DOWNLOADER_SUMS.path}"`);
      expect(html, lang).not.toMatch(/<details class="howto"[^>]*\sopen/);
    }
  });

  it("is linked from the header, the footer and the home page", () => {
    for (const lang of UI_LANGS) {
      const t = useT(lang);
      const href = `href="${homePath(lang, "/download/")}"`;
      expect(page(lang), lang).toContain(`<a ${href} aria-current="page">${t("nav.download")}</a>`);
      expect(page(lang), lang).toContain(`<a ${href}>${t("footer.downloader")}</a>`);
      expect(read(fileOf(homePath(lang, "/"))), lang).toContain(`<a ${href}>${t("home.downloaderLink")}</a>`);
    }
  });
});

describe("analytics in the build", () => {
  const scripts = (dir: string) =>
    walk(join(dir, "_astro"))
      .filter((f) => f.endsWith(".js"))
      .map((f) => readFileSync(f, "utf8"));

  it("ships no pageview code without a stats target", () => {
    for (const js of scripts(dist)) {
      expect(js).not.toContain("/collect");
      expect(js).not.toContain("/_e");
      expect(js).not.toMatch(/counterscale/i);
    }
  });

  it("ships the tracker and the /_e target with one, still without inline scripts", () => {
    const all = scripts(statsDist).join("\n");
    expect(all).toMatch(/[`"']\/_e[`"']/);
    expect(all).toContain("/collect");
    expect(all).toContain("/event");
    const init = `<script>${THEME_INIT_SCRIPT}</script>`;
    for (const f of htmlFiles()) {
      const html = readFileSync(join(statsDist, f), "utf8");
      expect(html.replace(init, ""), f).not.toMatch(/<script\b(?![^>]*\bsrc=)/);
    }
  });
});

describe("checkFiles", () => {
  it("reports a /files/ link that is not in the manifest", () => {
    const d = join(work, "fake");
    mkdirSync(d, { recursive: true });
    writeFileSync(
      join(d, "index.html"),
      '<a href="/files/essays/noach.pdf">ok</a><a href="/files/downloader/latest/shiurim-downloader-windows.exe">ok</a><a href="/files/essays/nope.pdf">bad</a><a href="/files/downloader/latest/other.exe">bad</a>',
    );
    expect(checkFiles(d, manifest).missing).toEqual(["/files/downloader/latest/other.exe (in index.html)", "/files/essays/nope.pdf (in index.html)"]);
  });

  it("fails when the manifest is missing", () => {
    expect(() => checkFiles(dist, join(work, "no-such.json"))).toThrow(/missing/);
  });
});
