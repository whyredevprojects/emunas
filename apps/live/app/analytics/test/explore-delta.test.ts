import { describe, expect, it } from "vitest";
import { DEFAULT_STATE, type ExploreState } from "../../features/explore/url.ts";
import { MAX_FILTER_EVENTS, exploreDelta } from "../explore-delta.ts";

const st = (patch: Partial<ExploreState>): ExploreState => ({ ...DEFAULT_STATE, ...patch });
const sets = (s: ExploreState["filters"]["sets"]): ExploreState => st({ filters: { sets: s, year: null } });

describe("exploreDelta", () => {
  it("adds and removes values per facet, with the value as key", () => {
    expect(exploreDelta(sets({}), sets({ topic: ["emunah"] }))).toEqual([
      { name: "explore_filter", props: { facet: "topic", op: "add", key: "emunah" } },
    ]);
    expect(exploreDelta(sets({ topic: ["emunah", "bitachon"] }), sets({ topic: ["emunah"] }))).toEqual([
      { name: "explore_filter", props: { facet: "topic", op: "remove", key: "bitachon" } },
    ]);
  });

  it("clears a facet with several values as one event", () => {
    expect(exploreDelta(sets({ person: ["a", "b"] }), sets({}))).toEqual([{ name: "explore_filter", props: { facet: "person", op: "clear" } }]);
  });

  it("drops a key that is not a safe id (it is never free text on the wire)", () => {
    expect(exploreDelta(sets({}), sets({ concept: ["תורה-לשמה"] }))).toEqual([{ name: "explore_filter", props: { facet: "concept", op: "add" } }]);
  });

  it("treats a year range as one value", () => {
    const y = (from: number, to: number) => st({ filters: { sets: {}, year: { kind: "range", from, to } } });
    expect(exploreDelta(y(5770, 5780), y(5770, 5790))).toEqual([
      { name: "explore_filter", props: { facet: "year", op: "add", key: "5770-5790" } },
      { name: "explore_filter", props: { facet: "year", op: "remove", key: "5770-5780" } },
    ]);
  });

  it("reports a view, lens or unit change once, with the new state", () => {
    expect(exploreDelta(st({}), st({ view: "browse", lens: "luach" }))).toEqual([
      { name: "explore_view", props: { view: "browse", lens: "luach", unit: "shiurim" } },
    ]);
    expect(exploreDelta(st({ sort: "catalog" }), st({ sort: "year" }))).toEqual([]);
  });

  it("caps the filter events of one change", () => {
    const many = Array.from({ length: 12 }, (_, i) => `t${i}`);
    expect(exploreDelta(sets({}), sets({ topic: many }))).toHaveLength(MAX_FILTER_EVENTS);
  });
});
