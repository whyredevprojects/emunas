/**
 * Explore's filter and view changes as events (cs-plan 03-analyze §2): `explore_filter` per value
 * added to or removed from a facet (`clear` when a facet with several values is emptied at once; a
 * year range is one value), and `explore_view` when the view, lens or unit changes. Pure. A value is
 * sent as `key` only when it is a safe id (corpus ids and bucket names are); never free text.
 */
import { isSafeId, type PropsOf } from "@emunas/analytics";
import { formatYear, type ExploreState } from "../features/explore/url.ts";
import { SET_FACETS } from "../features/explore/model.ts";

export type ExploreEvent =
  | { readonly name: "explore_filter"; readonly props: PropsOf<"explore_filter"> }
  | { readonly name: "explore_view"; readonly props: PropsOf<"explore_view"> };

/** Most `explore_filter` events for one change (a pasted URL can change many values at once). */
export const MAX_FILTER_EVENTS = 5;

type Facet = PropsOf<"explore_filter">["facet"];

function setDelta(facet: Facet, prev: readonly string[], next: readonly string[]): ExploreEvent[] {
  const before = new Set(prev);
  const after = new Set(next);
  if (after.size === 0 && before.size > 1) return [{ name: "explore_filter", props: { facet, op: "clear" } }];
  const out: ExploreEvent[] = [];
  const ev = (op: "add" | "remove", v: string): ExploreEvent => ({
    name: "explore_filter",
    props: isSafeId(v) ? { facet, op, key: v } : { facet, op },
  });
  for (const v of after) if (!before.has(v)) out.push(ev("add", v));
  for (const v of before) if (!after.has(v)) out.push(ev("remove", v));
  return out;
}

/** The events for a change from `prev` to `next`. */
export function exploreDelta(prev: ExploreState, next: ExploreState): ExploreEvent[] {
  const out: ExploreEvent[] = [];
  for (const facet of SET_FACETS) {
    out.push(...setDelta(facet, prev.filters.sets[facet] ?? [], next.filters.sets[facet] ?? []));
  }
  const year = (s: ExploreState): string[] => (s.filters.year === null ? [] : [formatYear(s.filters.year)]);
  out.push(...setDelta("year", year(prev), year(next)));
  const filters = out.slice(0, MAX_FILTER_EVENTS);
  if (prev.view !== next.view || prev.lens !== next.lens || prev.unit !== next.unit) {
    filters.push({ name: "explore_view", props: { view: next.view, lens: next.lens, unit: next.unit } });
  }
  return filters;
}
