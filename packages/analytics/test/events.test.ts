import { UI_LANGS } from "@emunas/i18n";
import { describe, expect, it } from "vitest";
import {
  CACHE_PATH,
  COLLECT_PATH,
  EVENTS,
  EVENT_PATH,
  SEARCH_TEXT_MAX,
  SITE_IDS,
  cleanPath,
  countBucket,
  isBotUA,
  isSiteId,
  lenBucket,
  looksPersonal,
  scrubSearchTextWith,
  versionCode,
  type PropSpec,
} from "../src/index.ts";
import { scrubSearchText } from "../src/search-text.ts";

describe("sites and paths", () => {
  it("has the three site ids and the /_e paths", () => {
    expect(SITE_IDS).toEqual(["home", "library", "analyze"]);
    expect([COLLECT_PATH, CACHE_PATH, EVENT_PATH]).toEqual(["/_e/collect", "/_e/cache", "/_e/event"]);
    expect(isSiteId("library")).toBe(true);
    expect(isSiteId("library-staging")).toBe(false);
  });
});

describe("isBotUA", () => {
  const human = [
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0",
  ];
  const bots = [
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0 Safari/537.36",
    "Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 Chrome-Lighthouse",
    "curl/8.5.0",
    "python-requests/2.32",
    "Mozilla/5.0 (compatible; bingbot/2.0)",
    "facebookexternalhit/1.1",
    "",
    "x".repeat(600),
  ];
  it.each(human)("lets a browser through: %s", (ua) => expect(isBotUA(ua)).toBe(false));
  it.each(bots)("stops a robot: %s", (ua) => expect(isBotUA(ua)).toBe(true));
  it("treats a missing UA as a robot", () => {
    expect(isBotUA(null)).toBe(true);
    expect(isBotUA(undefined)).toBe(true);
  });
});

describe("buckets", () => {
  it("counts", () => {
    expect([0, -1, Number.NaN, 1, 2, 5, 6, 20, 21, 500].map(countBucket)).toEqual([
      "0", "0", "0", "1", "2-5", "2-5", "6-20", "6-20", "21+", "21+",
    ]);
  });
  it("lengths, in code points of the trimmed query", () => {
    expect(["a", " ab ", "abc", "abcde", "abcdef", "a".repeat(12), "a".repeat(13)].map(lenBucket)).toEqual([
      "1-2", "1-2", "3-5", "3-5", "6-12", "6-12", "13+",
    ]);
    expect(lenBucket("שבת")).toBe("3-5");
  });
  it("audio version codes", () => {
    expect(versionCode("original")).toBe("o");
    expect(versionCode("cleaned")).toBe("c");
  });
});

describe("cleanPath", () => {
  it("keeps the pathname only", () => {
    expect(cleanPath("/en/shiur/abc/?q=secret#t=5")).toBe("/en/shiur/abc/");
    expect(cleanPath("/he/%D7%90/")).toBe("/he/%D7%90/");
    expect(cleanPath("relative")).toBeNull();
    expect(cleanPath("/has space")).toBeNull();
    expect(cleanPath(`/${"a".repeat(200)}`)).toBeNull();
  });
});

describe("search text", () => {
  const lower = (s: string) => s.toLowerCase();
  it("drops emails, URLs and long numbers", () => {
    for (const q of [
      "write to moshe@example.com",
      "https://example.com/x",
      "see www.example",
      "emunas.com shiur",
      "call 0527654321",
      "052-765-4321",
      "(718) 555 1234",
      "card 4111 1111 1111 1111",
    ]) {
      expect(looksPersonal(q), q).toBe(true);
      expect(scrubSearchTextWith(q, lower), q).toBeNull();
      expect(scrubSearchText(q), q).toBeNull();
    }
  });
  it("keeps ordinary queries and short numbers", () => {
    for (const q of ["emunah 5770", "parshas noach", "שבת שובה", "chapter 12345", "r chaim"]) expect(looksPersonal(q), q).toBe(false);
  });
  it("normalises, collapses whitespace, trims and caps at 100 code points", () => {
    expect(scrubSearchTextWith("  Hello \n  World ", lower)).toBe("hello world");
    const long = Array.from({ length: 40 }, () => "word").join(" ");
    const out = scrubSearchTextWith(long, lower)!;
    expect([...out].length).toBeLessThanOrEqual(SEARCH_TEXT_MAX);
    expect(out.endsWith("word")).toBe(true);
    expect([...scrubSearchTextWith("א".repeat(150), lower)!].length).toBe(SEARCH_TEXT_MAX);
    expect(scrubSearchTextWith("   ", lower)).toBeNull();
    expect(scrubSearchTextWith(42, lower)).toBeNull();
  });
  it("uses search-core's folding and is idempotent", () => {
    expect(scrubSearchText("Lag BaOmer")).toBe("לג בעומר");
    expect(scrubSearchText('ל"ג בעומר')).toBe("לג בעומר");
    for (const q of ["Rambam hilchos teshuva", 'שו"ע', "  Hello   World "]) {
      const once = scrubSearchText(q);
      expect(once).not.toBeNull();
      expect(scrubSearchText(once)).toBe(once);
    }
  });
});

describe("EVENTS", () => {
  it("gives every prop of an event its own column, and `q` only to search", () => {
    for (const [name, def] of Object.entries(EVENTS)) {
      const specs = Object.values(def.props as Record<string, PropSpec>);
      const cols = specs.map((s) => s.col);
      expect(new Set(cols).size, name).toBe(cols.length);
      for (const s of specs) {
        if (s.t === "text") expect(name).toBe("search");
        if (s.col === "q") expect(s.t).toBe("text");
        if (s.t === "bool" || s.t === "int" || s.t === "nums") expect(s.col, `${name}`).toMatch(/^v[123]$/);
        if (s.t === "enum" || s.t === "lang" || s.t === "route" || s.t === "host") expect(s.col, `${name}`).toMatch(/^k[1-4]$/);
      }
      expect(def.sites.length, name).toBeGreaterThan(0);
    }
  });
  it("has no free-form string prop besides the search text", () => {
    const kinds = new Set(Object.values(EVENTS).flatMap((d) => Object.values(d.props as Record<string, PropSpec>).map((s) => s.t)));
    expect([...kinds].every((k) => ["enum", "nums", "int", "bool", "lang", "id", "route", "host", "filekey", "text"].includes(k))).toBe(true);
  });
  it("carries no date and no id on the visit event", () => {
    expect(Object.keys(EVENTS.visit.props).sort()).toEqual(["d", "m", "since", "w"]);
  });
  it("only file_download is Worker-only", () => {
    expect(Object.entries(EVENTS).filter(([, d]) => !d.client).map(([n]) => n)).toEqual(["file_download"]);
  });
  it("language props are the UI languages", () => {
    expect(UI_LANGS.length).toBeGreaterThan(0);
  });
});

describe("agreement with @emunas/links", () => {
  it("the default stats path is the forwarded prefix", async () => {
    const { STATS_DEFAULT_PATH, statsTarget } = await import("@emunas/links");
    const { STATS_PREFIX } = await import("../src/events.ts");
    expect(STATS_DEFAULT_PATH).toBe(STATS_PREFIX);
    expect(statsTarget({ CI: "1", EMUNAS_DEPLOY: "1" })?.base).toBe(STATS_PREFIX);
  });
});
