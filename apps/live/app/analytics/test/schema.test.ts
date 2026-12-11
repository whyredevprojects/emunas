/**
 * The app-specific value sets of `@emunas/analytics` (cs-plan 00-decisions D4) against Analyze's own
 * types, both ways: the package mirrors them so it never imports `apps/*`, and a change on either
 * side fails here (and in `tsc`, through the type checks below).
 */
import {
  AUDIO_FILTERS,
  EVENTS,
  EXPLORE_FACETS,
  EXPLORE_LENSES,
  EXPLORE_UNITS,
  EXPLORE_VIEWS,
  FEEDBACK_REASONS,
  SKIP_KINDS,
  TAB_IDS,
} from "@emunas/analytics";
import { describe, expect, it } from "vitest";
import { FEEDBACK_REASONS as LIVE_FEEDBACK_REASONS, type FeedbackReason } from "../../features/feedback/api.ts";
import { SET_FACETS, type FacetKey } from "../../features/explore/model.ts";
import { LENSES, UNITS, VIEWS, type Lens, type Unit, type View } from "../../features/explore/url.ts";
import type { TabId } from "../../features/listening-room/tabs.tsx";
import type { SkipKind } from "../../player-engine/types.ts";
import type { AudioFilter } from "../../shell/settings.ts";
import type { AnalyzeEvent } from "../index.ts";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const same = <A, B>(ok: Same<A, B>): Same<A, B> => ok;

describe("Analyze's value sets in the analytics schema", () => {
  it("are exactly Analyze's types", () => {
    expect(same<TabId, (typeof TAB_IDS)[number]>(true)).toBe(true);
    expect(same<FacetKey, (typeof EXPLORE_FACETS)[number]>(true)).toBe(true);
    expect(same<View, (typeof EXPLORE_VIEWS)[number]>(true)).toBe(true);
    expect(same<Lens, (typeof EXPLORE_LENSES)[number]>(true)).toBe(true);
    expect(same<Unit, (typeof EXPLORE_UNITS)[number]>(true)).toBe(true);
    expect(same<FeedbackReason, (typeof FEEDBACK_REASONS)[number]>(true)).toBe(true);
    expect(same<AudioFilter, (typeof AUDIO_FILTERS)[number]>(true)).toBe(true);
    // Every skip kind of the player can be sent (the package also lists "pause").
    const kinds: readonly (typeof SKIP_KINDS)[number][] = [] as SkipKind[];
    expect(kinds).toEqual([]);
  });

  it("hold the same values as Analyze's lists, in any order", () => {
    const sorted = (a: readonly string[]) => [...a].sort();
    expect(sorted(EXPLORE_FACETS)).toEqual(sorted([...SET_FACETS, "year"]));
    expect(sorted(EXPLORE_VIEWS)).toEqual(sorted(VIEWS));
    expect(sorted(EXPLORE_LENSES)).toEqual(sorted(LENSES));
    expect(sorted(EXPLORE_UNITS)).toEqual(sorted(UNITS));
    expect(sorted(FEEDBACK_REASONS)).toEqual(sorted(LIVE_FEEDBACK_REASONS));
  });

  it("lets Analyze send its events and nothing meant for another site", () => {
    const names: readonly AnalyzeEvent[] = [
      "play_start",
      "listen_milestone",
      "listen",
      "listen_end",
      "audio_version",
      "download",
      "timelink",
      "room_tab",
      "transcript_back",
      "search",
      "search_pick",
      "ui_switch",
      "lang_settings",
      "explore_filter",
      "explore_view",
      "skip_undo",
      "feedback",
      "shelf",
      "visit",
    ];
    for (const n of names) expect(EVENTS[n].sites as readonly string[]).toContain("analyze");
    // @ts-expect-error Library only
    const lib: AnalyzeEvent = "transcript_open";
    // @ts-expect-error written by the home Worker only
    const file: AnalyzeEvent = "file_download";
    expect([lib, file]).toHaveLength(2);
  });

  it("has no free-text prop on search: the query is never part of an event", () => {
    expect(Object.keys(EVENTS.search.props).sort()).toEqual(["filters", "mode", "qlen", "results", "script", "zero"]);
  });
});
