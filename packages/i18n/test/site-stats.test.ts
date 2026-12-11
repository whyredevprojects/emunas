import { describe, expect, it } from "vitest";
import { PRIVACY_SECTIONS, SITE_STATS_COPY, UI_LANGS, siteStatsLabel, type SiteStatsKey, type UiLang } from "../src/index.ts";

const KEYS = Object.keys(SITE_STATS_COPY.en) as SiteStatsKey[];
const all = (lang: UiLang) => KEYS.map((k) => siteStatsLabel(k, lang)).join("\n");

describe("privacy copy", () => {
  it("has every key, non-empty, in every language", () => {
    for (const lang of UI_LANGS) {
      expect(Object.keys(SITE_STATS_COPY[lang]).sort()).toEqual([...KEYS].sort());
      for (const k of KEYS) expect(siteStatsLabel(k, lang).trim(), `${lang} ${k}`).not.toBe("");
    }
  });
  it("lays out every key once: sections, then the page, control and footer link", () => {
    const inSections = PRIVACY_SECTIONS.flatMap((s) => [s.heading, ...s.paragraphs]);
    const outside: SiteStatsKey[] = [
      "title",
      "description",
      "intro",
      "optOut.turnOff",
      "optOut.turnOn",
      "optOut.statusCounted",
      "optOut.statusOff",
      "optOut.statusSignal",
      "optOut.blocked",
      "optOut.noScript",
      "footerLink",
    ];
    expect([...inSections, ...outside].sort()).toEqual([...KEYS].sort());
    expect(new Set(PRIVACY_SECTIONS.map((s) => s.id)).size).toBe(PRIVACY_SECTIONS.length);
  });
  it("says what the code does (English)", () => {
    expect(siteStatsLabel("counted.search", "en")).toContain("What you type in search is never recorded.");
    expect(KEYS).not.toContain("searchNote");
    expect(siteStatsLabel("footerLink", "en")).toBe("Privacy");
    const text = all("en");
    expect(text).not.toMatch(/searches are recorded|most frequent searches/i);
    expect(text).toMatch(/three months/);
    expect(text).toMatch(/Do Not Track/);
    expect(text).toMatch(/Global Privacy Control/);
    expect(text).toMatch(/IP address is never stored/);
    expect(text).toMatch(/date of your last visit/);
    expect(text).toMatch(/No cookies are used for counting/);
    expect(text).toMatch(/Library/);
    expect(text).toMatch(/Analyze/);
  });
  it("uses the brand names in Hebrew and Yiddish", () => {
    for (const lang of ["he", "yi"] as const) {
      expect(siteStatsLabel("intro", lang)).toContain("עיון");
      expect(siteStatsLabel("intro", lang)).toContain("ספריה");
    }
  });
  it("never says transcript, never names him as the Rav, and has no nikud", () => {
    for (const lang of UI_LANGS) {
      const text = all(lang);
      expect(text).not.toMatch(/transcri|תמלול|תמליל/i);
      expect(text).not.toMatch(/\bthe Rav\b|\bthe Rov\b|שליט"א|שליט״א/);
      expect(text).not.toMatch(/[\u0591-\u05BD\u05BF-\u05C7]/); // nikud and cantillation; the maqaf (U+05BE) is fine
    }
  });
});
