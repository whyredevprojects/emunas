// @vitest-environment jsdom
/**
 * The spoken-language preference (lib/spoken.ts, scripts/spoken-pref.ts, SpokenPref.astro,
 * the filter rules in styles/quiet.css): the pure helpers and the script on a small page. The
 * control and note markup: spoken-components.test.ts.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AUDIO_FILTERS, EVENTS } from "@emunas/analytics";
import { SOURCE_LANGS } from "@emunas/i18n";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SPOKEN_PREF, SPOKEN_PREFS, SPOKEN_PREF_KEY, langsOf, mixesLangs, parseSpokenPref, preferredLang, weekRowIds } from "../src/lib/spoken.ts";
import { SPOKEN_PREF_EVENT } from "../src/lib/spoken.ts";
import { applySpokenPref, currentSpokenPref, initSpokenPref } from "../src/scripts/spoken-pref.ts";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("the stored choice", () => {
  it("has the values of the shared audio filter, All first, then Yiddish and English", () => {
    expect([...SPOKEN_PREFS].sort()).toEqual([...AUDIO_FILTERS].sort());
    expect(SPOKEN_PREFS[0]).toBe(DEFAULT_SPOKEN_PREF);
    expect(SPOKEN_PREFS.slice(1).sort()).toEqual([...SOURCE_LANGS].sort());
    expect(SPOKEN_PREF_KEY).toBe("emunas.spokenLang");
  });

  it("reads a stored value defensively", () => {
    expect(parseSpokenPref("yi")).toBe("yi");
    expect(parseSpokenPref("en")).toBe("en");
    expect(parseSpokenPref("both")).toBe("both");
    for (const v of [null, undefined, "", "he", "EN", 3, {}]) expect(parseSpokenPref(v)).toBe("both");
  });

  it("is counted as lang_filter, Library only, with the choice as its one enum prop", () => {
    expect(EVENTS.lang_filter.sites).toEqual(["library"]);
    expect(EVENTS.lang_filter.props).toEqual({ audio: { t: "enum", values: AUDIO_FILTERS, col: "k1" } });
  });
});

describe("list helpers", () => {
  it("names the languages of a list, sorted", () => {
    expect(langsOf([{ lang: "yi" }, { lang: "en" }, { lang: "yi" }])).toBe("en yi");
    expect(langsOf([{ lang: "yi" }])).toBe("yi");
    expect(langsOf([])).toBe("");
    expect(mixesLangs([{ lang: "yi" }, { lang: "en" }])).toBe(true);
    expect(mixesLangs([{ lang: "en" }, { lang: "en" }])).toBe(false);
  });

  it("prefers English only in the English edition", () => {
    expect(preferredLang("en")).toBe("en");
    expect(preferredLang("yi")).toBeNull();
    expect(preferredLang("he")).toBeNull();
  });

  it("keeps up to the limit per language for this week, English first in the English edition", () => {
    const refs = [
      { id: "y1", lang: "yi" },
      { id: "y2", lang: "yi" },
      { id: "e1", lang: "en" },
      { id: "y3", lang: "yi" },
      { id: "e2", lang: "en" },
      { id: "y4", lang: "yi" },
    ];
    expect(weekRowIds(refs, "en", 3)).toEqual(["e1", "e2", "y1", "y2", "y3"]);
    expect(weekRowIds(refs, "yi", 3)).toEqual(["y1", "y2", "e1", "y3", "e2"]);
    expect(weekRowIds(refs, "he", 3)).toEqual(["y1", "y2", "e1", "y3", "e2"]);
    // the first `limit` of the year order are always kept, in that order, outside the English edition
    expect(weekRowIds(refs, "yi", 3).slice(0, 3)).toEqual(refs.slice(0, 3).map((r) => r.id));
    expect(weekRowIds([], "en", 5)).toEqual([]);
  });
});

describe("the filter rules", () => {
  const css = readFileSync(join(app, "src/styles/quiet.css"), "utf8");
  it("has a block of rules for every spoken language", () => {
    for (const l of SOURCE_LANGS) {
      expect(css).toContain(`:root[data-lang-pref="${l}"] [data-langs] > [data-lang]:not([data-lang="${l}"]):not([data-playing])`);
      expect(css).toContain(`:root[data-lang-pref="${l}"] [data-langs] > tbody > [data-lang]:not([data-lang="${l}"]):not([data-playing])`);
      expect(css).toContain(`:root[data-lang-pref="${l}"] [data-langs]:not([data-langs~="${l}"]):not(:has(> [data-playing])) ~ .lang-empty[data-for="${l}"]`);
      expect(css).toContain(`:root[data-lang-pref="${l}"] [data-pref-only="${l}"]`);
    }
    expect(css).toContain(":root:not([data-lang-pref]) [data-langs] > [data-extra]:not([data-playing])");
    // the choice is for the screen: the filter rules are inside `@media not print`
    const screen = css.slice(css.indexOf("@media not print"));
    expect(screen).toContain(':root[data-lang-pref="yi"] [data-langs] > [data-lang]');
  });
});

describe("the script", () => {
  const page = (): void => {
    document.body.innerHTML = `
      <div class="spoken-pref" data-spoken-pref hidden>
        <button type="button" data-lang-set="both" aria-pressed="true">All</button>
        <button type="button" data-lang-set="yi" aria-pressed="false">Yiddish</button>
        <button type="button" data-lang-set="en" aria-pressed="false">English</button>
      </div>
      <ul data-langs="yi"><li data-lang="yi">a</li></ul>
      <p class="lang-empty" data-for="en">None in English. <button type="button" data-lang-set="both">Show all</button></p>`;
  };
  const pressed = () => [...document.querySelectorAll<HTMLButtonElement>("[data-spoken-pref] button")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset["langSet"]);
  afterEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset["langPref"];
    document.body.innerHTML = "";
  });

  it("shows the control and applies the stored choice", () => {
    page();
    localStorage.setItem(SPOKEN_PREF_KEY, "en");
    let events = 0;
    document.addEventListener(SPOKEN_PREF_EVENT, () => events++);
    initSpokenPref(document, window);
    expect(document.querySelector<HTMLElement>("[data-spoken-pref]")!.hidden).toBe(false);
    expect(document.documentElement.dataset["langPref"]).toBe("en");
    expect(currentSpokenPref(document)).toBe("en");
    expect(pressed()).toEqual(["en"]);
    expect(events).toBe(1);
  });

  it("leaves the page at All with nothing (or garbage) stored", () => {
    page();
    localStorage.setItem(SPOKEN_PREF_KEY, "fr");
    initSpokenPref(document, window);
    expect(document.documentElement.hasAttribute("data-lang-pref")).toBe(false);
    expect(currentSpokenPref(document)).toBe("both");
    expect(pressed()).toEqual(["both"]);
  });

  it("does nothing on a page without the control", () => {
    document.body.innerHTML = `<ul data-langs="yi"><li data-lang="yi">a</li></ul>`;
    localStorage.setItem(SPOKEN_PREF_KEY, "en");
    initSpokenPref(document, window);
    expect(document.documentElement.hasAttribute("data-lang-pref")).toBe(false);
  });

  it("stores and applies a click, and Show all goes back to All with focus on the control", () => {
    page();
    initSpokenPref(document, window);
    document.querySelector<HTMLButtonElement>('[data-spoken-pref] [data-lang-set="en"]')!.click();
    expect(localStorage.getItem(SPOKEN_PREF_KEY)).toBe("en");
    expect(document.documentElement.dataset["langPref"]).toBe("en");
    expect(pressed()).toEqual(["en"]);
    document.querySelector<HTMLButtonElement>(".lang-empty button")!.click();
    expect(localStorage.getItem(SPOKEN_PREF_KEY)).toBe("both");
    expect(document.documentElement.hasAttribute("data-lang-pref")).toBe(false);
    expect(pressed()).toEqual(["both"]);
    expect(document.activeElement).toBe(document.querySelector('[data-spoken-pref] [data-lang-set="both"]'));
  });

  it("applySpokenPref clears the attribute for All", () => {
    page();
    applySpokenPref(document, "yi");
    expect(document.documentElement.dataset["langPref"]).toBe("yi");
    applySpokenPref(document, "both");
    expect(document.documentElement.hasAttribute("data-lang-pref")).toBe(false);
  });
});
