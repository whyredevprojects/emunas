/**
 * The room's one seam into the Transcript tab. Only the descriptor, the strings and the loading line
 * are in the room's bundle; the view itself (`TranscriptTab.tsx`) is a lazy chunk fetched when the tab
 * is first shown.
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

export const transcriptPanel: TranscriptPanel = {
  tab: TRANSCRIPT_TAB,
  has: hasTranscriptText,
  label: (ui) => transcriptT(ui)("tx.tab"),
  Panel,
};
