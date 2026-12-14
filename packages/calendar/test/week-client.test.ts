/** The "this week" swap in the browser (src/week-client.ts). */
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { dayToShow, localIsoDay, parseBlocks, showVisitorDay, type WeekDay } from "../src/week-client.ts";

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
