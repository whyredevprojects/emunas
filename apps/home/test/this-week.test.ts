/**
 * "This week" on the home page, its pure parts (lib/this-week.ts) on a small synthetic corpus: the
 * language rule, the stable pick, playable recordings only, and the blocks of a day. The real-data
 * page is checked in site.build.test.ts.
 */
import { calendar } from "@emunas/calendar";
import type { OccasionShiurRef, OccasionsFile } from "@emunas/corpus/aggregate";
import type { IndexRow } from "@emunas/corpus/public";
import { productionHosts } from "@emunas/links";
import { describe, expect, it } from "vitest";
import type { HomeCorpus } from "../src/lib/corpus.ts";
import { compareForPick, homeWeek, homeWeekDay, pickCards, shiurLangsFor } from "../src/lib/this-week.ts";

const hosts = productionHosts("example.org");
const ONE = { en: "x", yi: "x" };

function row(id: string, lang: "en" | "yi", over: Partial<IndexRow> = {}): IndexRow {
  return {
    id,
    rev: "r",
    lang,
    category: "shiur",
    status: "full",
    catalog: { titleOriginal: lang === "yi" ? "פרשת ויצא" : `Title ${id}` },
    parsha: null,
    zman: null,
    perek: null,
    years: [5750],
    series: null,
    duration: 3600,
    recordingIds: [`${id}-1`],
    oneLiner: ONE,
    counts: { chapters: 0, sources: 0, stories: 0, questions: 0, insights: 0 },
    ...over,
  } as IndexRow;
}

const ref = (r: IndexRow): OccasionShiurRef => ({ id: r.id, lang: r.lang, years: r.years, raw: "", audience: null });

function corpus(rows: IndexRow[], occasions: Partial<OccasionsFile> = {}, unplayable: string[] = []): HomeCorpus {
  const audio = Object.fromEntries(
    rows.flatMap((r) => r.recordingIds).map((id) => [
      id,
      unplayable.includes(id)
        ? { canonicalId: id, size: 0, playable: false, url: null, cleanedUrl: null }
        : { canonicalId: id, size: 1, playable: true, url: `https://media.example.org/${id}.mp3`, cleanedUrl: null },
    ]),
  );
  return {
    dir: "",
    build: {} as HomeCorpus["build"],
    index: { schemaVersion: 4, sections: [], series: [], shiurim: rows, gaps: [] },
    occasions: { parshiyos: [], zmanim: [], other: [], excluded: { uncataloguedGuesses: 0 }, ...occasions },
    audio: audio as HomeCorpus["audio"],
  };
}

describe("shiurLangsFor", () => {
  it("plays the page language's shiurim when there are any, and Yiddish", () => {
    expect(shiurLangsFor("en")).toEqual(["en", "yi"]);
    expect(shiurLangsFor("yi")).toEqual(["yi"]);
    expect(shiurLangsFor("he")).toEqual(["yi"]);
  });
});

describe("pickCards", () => {
  it("picks one shiur per language: with notes and a one-liner first, then the latest year, then the id", () => {
    const rows = [
      row("a", "yi", { years: [5760], oneLiner: null }),
      row("b", "yi", { years: [5740] }),
      row("c", "yi", { years: [5745] }),
      row("d", "en", { status: "catalog-only", years: [5770] }),
      row("e", "en", { years: [5730] }),
    ];
    const c = corpus(rows);
    expect([...rows].sort(compareForPick).map((r) => r.id)).toEqual(["c", "b", "e", "d", "a"]);
    expect(pickCards(rows.map(ref), c, "en", hosts).map((x) => x.id)).toEqual(["e", "c"]);
    expect(pickCards(rows.map(ref), c, "he", hosts).map((x) => x.id)).toEqual(["c"]);
    expect(pickCards(rows.filter((r) => r.lang === "yi").map(ref), c, "en", hosts).map((x) => x.id)).toEqual(["c"]);
  });

  it("skips a shiur whose first recording does not play, and links both sites in the page's edition", () => {
    const rows = [row("a", "yi", { years: [5760] }), row("b", "yi", { years: [5700], recordingIds: ["b-1", "b-2"] })];
    const [card] = pickCards(rows.map(ref), corpus(rows, {}, ["a-1"]), "he", hosts);
    expect(card).toMatchObject({
      id: "b",
      parts: 2,
      recordingId: "b-1",
      audioUrl: "https://media.example.org/b-1.mp3",
      libraryHref: "https://library.example.org/he/shiur/b/",
    });
    expect(card!.analyzeHref.startsWith("https://analyze.example.org/he/")).toBe(true);
    // a Yiddish title on the English page is marked Yiddish, right to left
    const [en] = pickCards(rows.map(ref), corpus(rows, {}, ["a-1"]), "en", hosts);
    expect(en!.titleAttrs).toEqual({ lang: "yi", dir: "rtl" });
    expect(en!.oneLiner).toMatchObject({ text: "x", lang: "en" });
  });
});

describe("homeWeekDay and homeWeek", () => {
  const p1 = row("p1", "yi");
  const z1 = row("z1", "en");
  const occasions: Partial<OccasionsFile> = {
    parshiyos: [{ key: "vayeitzei", order: 7, chumash: "bereishis", he: "ויצא", yi: "ויצא", en: "Vayeitzei", parts: null, count: 1, shiurim: [ref(p1)] }],
    zmanim: [{ key: "yud-tes-kislev", order: 1, he: "י\"ט כסלו", yi: "י\"ט כסלו", en: "Yud-Tes Kislev", count: 1, shiurim: [ref(z1)], subs: [] }],
  };
  const c = corpus([p1, z1], occasions);

  it("shows the parsha and the zman now or next, each with its cards", () => {
    const blocks = homeWeekDay(c, "en", "2026-11-19", hosts, calendar);
    expect(blocks.map(([k]) => k)).toEqual(["parsha:vayeitzei", "zman:yud-tes-kislev:2026-11-29:soon"]);
    expect(blocks[1]![1]).toMatchObject({ label: "Yud-Tes Kislev", href: "https://library.example.org/en/calendar/zman/yud-tes-kislev/", startDay: { day: "19", month: "Kislev" }, oneDay: true });
    // the Yiddish page has no English shiur to show for the zman: the block is left out
    expect(homeWeekDay(c, "yi", "2026-11-19", hosts, calendar).map(([k]) => k)).toEqual(["parsha:vayeitzei"]);
  });

  it("carries the window around the build day, with the Hebrew date of each day", () => {
    const w = homeWeek(c, "he", "2026-11-19", hosts, calendar);
    expect(w.days.map((d) => d.date)).toEqual(["2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"]);
    expect(w.today.hebrewDate).toBe("ט' כסלו תשפ\"ז");
    expect(w.days.at(-1)!.blocks).toEqual([]);
    expect([...w.blocks.keys()]).toEqual(["parsha:vayeitzei"]);
  });
});
