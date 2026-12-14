/**
 * The shared "this week" model (src/week.ts), on a small synthetic collection over the committed
 * table (its browser swap: week-client.test.ts). Library's and home's own tests check what each
 * site makes of it on the real data.
 */
import { describe, expect, it } from "vitest";
import { calendar, createCalendar } from "../src/index.ts";
import {
  addIsoDays,
  buildDate,
  hebrewDateLabel,
  hebrewDayParts,
  occasionLabel,
  parshaBlockKey,
  seasonBlockKey,
  WEEK_DAYS_AFTER,
  WEEK_DAYS_BEFORE,
  weekOccasions,
  weekWindow,
  zmanBlockKey,
  zmanStartDay,
} from "../src/week.ts";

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

  it("spells the months the Ashkenazi way, as the sites do (Teves, Shevat)", () => {
    expect(hebrewDateLabel(calendar, "2026-12-14", "en")).toBe("4 Teves 5787");
    expect(hebrewDayParts(calendar, "2027-01-23", "en")).toEqual({ day: "15", month: "Shevat" });
  });
});

describe("occasion labels and start days", () => {
  it("names an occasion in the language, and gives no start day its name already says", () => {
    const tu = { en: "Tu BiShvat", yi: "ט\"ו בשבט", he: "ט\"ו בשבט" };
    expect(occasionLabel(tu, "yi")).toBe("ט\"ו בשבט");
    expect(zmanStartDay(calendar, "2027-01-23", "en", tu.en)).toEqual({ day: "15", month: "Shevat" });
    expect(zmanStartDay(calendar, "2027-01-23", "he", tu.he)).toBeNull();
    expect(zmanStartDay(calendar, "2026-11-29", "en", "Yud-Tes Kislev")).toBeNull();
    expect(zmanStartDay(calendar, "2026-12-05", "he", "חנוכה")).toEqual({ day: "כ\"ה", month: "כסלו" });
  });
});
