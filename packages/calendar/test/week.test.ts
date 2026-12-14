/**
 * The shared "this week" model (src/week.ts) and its browser swap (src/week-client.ts), on a small
 * synthetic collection over the committed table. Library's and home's own tests check what each
 * site makes of it on the real data.
 */
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { calendar, createCalendar } from "../src/index.ts";
import {
  addIsoDays,
  buildDate,
  hebrewDateLabel,
  hebrewDayParts,
  parshaBlockKey,
  seasonBlockKey,
  WEEK_DAYS_AFTER,
  WEEK_DAYS_BEFORE,
  weekOccasions,
  weekWindow,
  zmanBlockKey,
} from "../src/week.ts";
import { dayToShow, localIsoDay, parseBlocks, showVisitorDay, type WeekDay } from "../src/week-client.ts";

type Ref = { readonly id: string };
const refs = (...ids: string[]): Ref[] => ids.map((id) => ({ id }));
const zman = (key: string, ...ids: string[]) => ({ key, count: ids.length, shiurim: refs(...ids), subs: [] });
const source = {
  parshiyos: [
    { key: "vayeitzei", shiurim: refs("p1", "p2") },
    { key: "vayishlach", shiurim: [] as Ref[] },
    { key: "matos-masei", shiurim: [] as Ref[] },
    { key: "matos", shiurim: refs("m1") },
    { key: "masei", shiurim: refs("m2") },
  ],
  zmanim: [
    zman("yud-tes-kislev", "y1"),
    { key: "chanukah", count: 2, shiurim: refs("c1"), subs: [{ shiurim: refs("c2") }] },
    zman("kislev", "k1"),
    zman("purim", "pu1"),
    zman("adar", "a1"),
  ],
};

describe("build day", () => {
  it("takes the build date from EMUNAS_BUILD_DATE, else today in New York", () => {
    expect(buildDate({ EMUNAS_BUILD_DATE: "2027-03-01" }, new Date("2026-11-15T12:00:00Z"))).toBe("2027-03-01");
    expect(buildDate({ EMUNAS_BUILD_DATE: "soon" }, new Date("2026-11-16T04:30:00Z"))).toBe("2026-11-15");
    expect(buildDate({}, new Date("2026-11-16T05:30:00Z"))).toBe("2026-11-16");
    // EDT: midnight is 04:00 UTC
    expect(buildDate({}, new Date("2026-07-01T03:59:00Z"))).toBe("2026-06-30");
    expect(buildDate({}, new Date("2026-07-01T04:01:00Z"))).toBe("2026-07-01");
  });

  it("adds civil days across month and year ends", () => {
    expect(addIsoDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addIsoDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addIsoDays("2027-03-14", 3)).toBe("2027-03-17");
  });
});

describe("weekOccasions", () => {
  it("names the parsha of the week and, after a gap, the next zman with shiurim", () => {
    // Sunday 5 Kislev 5787: Vayeitzei; Yud-Tes Kislev is 14 days off, so it is "next".
    const w = weekOccasions(source, "2026-11-15", calendar);
    expect(w.parsha?.occasion.key).toBe("vayeitzei");
    expect(w.parsha?.refs.map((r) => r.id)).toEqual(["p1", "p2"]);
    expect(w.zmanim.map((z) => [z.occasion.key, z.when, z.hit.start])).toEqual([["yud-tes-kislev", "next", "2026-11-29"]]);
    // Kislev is a long window in progress: a season, not a block
    expect(w.seasons.map((s) => s.occasion.key)).toEqual(["kislev"]);
  });

  it("shows no parsha without shiurim, and a combined parsha through its parts", () => {
    expect(weekOccasions(source, "2026-11-22", calendar).parsha).toBeNull();
    const combined = calendar.table.shabbosos.find((s) => s[1] === "matos-masei");
    expect(combined).toBeDefined();
    const w = weekOccasions(source, combined![0], calendar);
    expect(w.parsha?.occasion.key).toBe("matos-masei");
    expect(w.parsha?.refs.map((r) => r.id)).toEqual(["m1", "m2"]);
  });

  it("keeps a zman while it is on, with the shiurim under its sub-headings after its own", () => {
    const start = calendar.occasionWindows("chanukah")[0]!.start;
    const z = weekOccasions(source, start, calendar).zmanim[0]!;
    expect(z).toMatchObject({ when: "now", hit: { key: "chanukah", active: true } });
    expect(z.refs.map((r) => r.id)).toEqual(["c1", "c2"]);
  });

  it("degrades to nothing past the end of the table", () => {
    const empty = createCalendar({ ...calendar.table, shabbosos: [], occasions: [], months: [] } as typeof calendar.table);
    expect(weekOccasions(source, "2026-11-15", empty)).toEqual({ date: "2026-11-15", parsha: null, zmanim: [], seasons: [] });
  });
});

describe("weekWindow", () => {
  it("carries the days around the build day, each block once, each day its own list", () => {
    const w = weekWindow("2026-11-19", (d) => {
      const o = weekOccasions(source, d, calendar);
      return {
        info: { label: hebrewDateLabel(calendar, d, "en") },
        blocks: [
          ...(o.parsha ? [[parshaBlockKey(o.parsha.occasion.key), o.parsha.occasion.key] as const] : []),
          ...o.zmanim.map((z) => [zmanBlockKey(z.occasion.key, z.hit.start, z.when), z.occasion.key] as const),
        ],
        seasons: o.seasons.map((s) => [seasonBlockKey(s.occasion.key, s.hit.start, s.hit.active), s.occasion.key] as const),
      };
    });
    expect(w.days).toHaveLength(WEEK_DAYS_BEFORE + 1 + WEEK_DAYS_AFTER);
    expect(w.days.map((d) => d.date)).toEqual(["2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"]);
    expect(w.today).toMatchObject({ date: "2026-11-19", label: "9 Kislev 5787" });
    expect(w.days[0]!.blocks).toEqual(["parsha:vayeitzei", "zman:yud-tes-kislev:2026-11-29:next"]);
    expect(w.today.blocks).toEqual(["parsha:vayeitzei", "zman:yud-tes-kislev:2026-11-29:soon"]);
    // Sunday: Vayishlach has no shiurim here
    expect(w.days.at(-1)!.blocks).toEqual(["zman:yud-tes-kislev:2026-11-29:soon"]);
    expect([...w.blocks.keys()].sort()).toEqual(["parsha:vayeitzei", "zman:yud-tes-kislev:2026-11-29:next", "zman:yud-tes-kislev:2026-11-29:soon"]);
    expect(w.today.seasons).toEqual(["season:kislev:2026-11-11:now"]);
    expect(w.seasons.get("season:kislev:2026-11-11:now")).toBe("kislev");
  });
});

describe("Hebrew dates in a language", () => {
  it("writes the day and month in the language's script", () => {
    expect(hebrewDayParts(calendar, "2026-11-29", "en")).toEqual({ day: "19", month: "Kislev" });
    expect(hebrewDayParts(calendar, "2026-11-29", "yi")).toEqual({ day: "י\"ט", month: "כסלו" });
    expect(hebrewDateLabel(calendar, "2026-11-15", "he")).toBe("ה' כסלו תשפ\"ז");
    expect(hebrewDateLabel(calendar, "1990-01-01", "en")).toBeNull();
  });
});

// ------------------------------------------------------------------ the browser side

describe("localIsoDay", () => {
  it("reads the local civil day, padded", () => {
    expect(localIsoDay(new Date(2026, 10, 16, 0, 0, 1))).toBe("2026-11-16");
    expect(localIsoDay(new Date(2026, 10, 15, 23, 59, 59))).toBe("2026-11-15");
    expect(localIsoDay(new Date(2027, 0, 5, 12))).toBe("2027-01-05");
  });
});

describe("parseBlocks", () => {
  it("splits on spaces and drops empties", () => {
    expect(parseBlocks("parsha:vayeitzei zman:chanukah:2026-12-05:next")).toEqual(["parsha:vayeitzei", "zman:chanukah:2026-12-05:next"]);
    expect(parseBlocks("")).toEqual([]);
    expect(parseBlocks(undefined)).toEqual([]);
  });
});

describe("dayToShow", () => {
  const sun: WeekDay = { lead: "… as of 13 Kislev 5787.", blocks: ["parsha:vayishlach", "zman:chanukah:2026-12-05:next"], seasons: ["season:kislev:2026-11-11"] };
  const days = new Map<string, WeekDay>([
    ["2026-11-21", { lead: "… as of 12 Kislev 5787.", blocks: ["parsha:vayeitzei", "zman:chanukah:2026-12-05:next"], seasons: ["season:kislev:2026-11-11"] }],
    ["2026-11-22", sun],
    ["2026-11-23", { lead: "", blocks: [], seasons: [] }],
  ]);
  const carried = new Set(["parsha:vayeitzei", "parsha:vayishlach", "zman:chanukah:2026-12-05:next", "season:kislev:2026-11-11"]);

  it("swaps to the visitor's day when the page shows another", () => {
    expect(dayToShow(days, "2026-11-21", "2026-11-22", carried)).toBe(sun);
  });

  it("leaves the page as built for the shown day, a day outside the window or an empty day", () => {
    expect(dayToShow(days, "2026-11-22", "2026-11-22", carried)).toBeNull();
    expect(dayToShow(days, "2026-11-21", "2026-12-01", carried)).toBeNull();
    expect(dayToShow(days, "2026-11-21", "2026-11-23", carried)).toBeNull();
  });

  it("leaves the page as built when a block is not carried", () => {
    expect(dayToShow(days, "2026-11-21", "2026-11-22", new Set(["parsha:vayishlach"]))).toBeNull();
    // a season link counts like a block
    expect(dayToShow(days, "2026-11-21", "2026-11-22", new Set(["parsha:vayishlach", "zman:chanukah:2026-12-05:next"]))).toBeNull();
  });
});

describe("showVisitorDay", () => {
  const page = (seasonsLine: boolean, seasons = "") => {
    document.body.innerHTML = `
      <section data-this-week data-week-date="2026-11-21">
        <p data-week-lead>as of 12 Kislev</p>
        <div data-week-grid><p>A</p></div>
        ${seasonsLine ? '<div data-week-seasons-line hidden><ul data-week-seasons></ul></div>' : ""}
        <template data-week-days>
          <p data-day="2026-11-21" data-blocks="a" data-seasons="">as of 12 Kislev</p>
          <p data-day="2026-11-22" data-blocks="b" data-seasons="${seasons}">as of 13 Kislev</p>
        </template>
        <template data-week-block="a"><p>A</p></template>
        <template data-week-block="b"><p>B</p></template>
        <template data-week-block="s"><li>S</li></template>
      </section>`;
    return document.querySelector<HTMLElement>("[data-this-week]")!;
  };

  it("swaps in the visitor's day, its lead and its season links", () => {
    const root = page(true, "s");
    expect(showVisitorDay(document, new Date(2026, 10, 22, 9))).toBe(true);
    expect(root.querySelector("[data-week-grid]")!.textContent).toBe("B");
    expect(root.querySelector("[data-week-lead]")!.textContent).toBe("as of 13 Kislev");
    expect(root.querySelector("[data-week-seasons]")!.textContent).toBe("S");
    expect(root.querySelector<HTMLElement>("[data-week-seasons-line]")!.hidden).toBe(false);
    expect(root.dataset["weekDate"]).toBe("2026-11-22");
  });

  it("works without a season line (home), and leaves the page as built when the day needs one", () => {
    const root = page(false);
    expect(showVisitorDay(document, new Date(2026, 10, 22, 9))).toBe(true);
    expect(root.querySelector("[data-week-grid]")!.textContent).toBe("B");
    const withSeason = page(false, "s");
    expect(showVisitorDay(document, new Date(2026, 10, 22, 9))).toBe(false);
    expect(withSeason.querySelector("[data-week-grid]")!.textContent).toBe("A");
  });

  it("leaves the built day outside the window", () => {
    const root = page(true);
    expect(showVisitorDay(document, new Date(2026, 11, 22, 9))).toBe(false);
    expect(root.dataset["weekDate"]).toBe("2026-11-21");
  });
});
