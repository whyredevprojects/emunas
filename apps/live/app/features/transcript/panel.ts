/**
 * The room's one seam into the Transcript tab. With EMUNAS_TRANSCRIPT_VIEW off the client build loads this
 * module as `export const transcriptPanel = null` (`transcriptViewPlugin`, app/config/feature-flags.ts),
 * so nothing below is part of the default bundle (not even the lazy chunk). With the flag on, only the
 * descriptor, the strings and the loading line are in the room; the view itself (`TranscriptTab.tsx`)
 * is a lazy chunk fetched when the tab is first shown. Unit tests load it as is; the room still hides
 * the tab there because `TRANSCRIPT_VIEW` is false.
 */
import type { UiLang } from "@emunas/i18n";
import { Suspense, createElement, lazy, type JSX } from "react";
import type { RoomContext } from "../listening-room/context.ts";
import { TRANSCRIPT_TAB, hasTranscriptText } from "./contract.ts";
import { transcriptT } from "./strings.ts";
import { transcriptStyles as s } from "./styles.ts";

export interface TranscriptPanel {
  /** The tab id (`?tab=` value). */
  tab: typeof TRANSCRIPT_TAB;
  /** Whether the shiur file marks a recording as having text. */
  has(shiur: RoomContext["shiur"]): boolean;
  label(ui: UiLang): string;
  Panel(props: { room: RoomContext }): JSX.Element;
}

const LazyTab = lazy(() => import("./TranscriptTab.tsx").then((m) => ({ default: m.TranscriptTab })));

/** What the tab shows while its code loads: the same heading and loading line as `TranscriptTab`. */
function Loading({ ui }: { ui: UiLang }): JSX.Element {
  const t = transcriptT(ui);
  return createElement(
    "div",
    { className: s.view, "data-transcript-tab": "" },
    createElement("h3", { className: s.heading }, t("tx.heading")),
    createElement("p", { className: s.note, role: "status" }, t("tx.loading")),
  );
}

function Panel({ room }: { room: RoomContext }): JSX.Element {
  return createElement(Suspense, { fallback: createElement(Loading, { ui: room.ui }) }, createElement(LazyTab, { room }));
}

export const transcriptPanel: TranscriptPanel | null = {
  tab: TRANSCRIPT_TAB,
  has: hasTranscriptText,
  label: (ui) => transcriptT(ui)("tx.tab"),
  Panel,
};
