/**
 * The room's one seam into the Text tab. With EMUNAS_TRANSCRIPT_VIEW off the client build loads this
 * module as `export const transcriptPanel = null` (`transcriptViewPlugin`, app/config/feature-flags.ts),
 * so nothing below is part of the default bundle. Unit tests load it as is; the room still hides
 * the tab there because `TRANSCRIPT_VIEW` is false.
 */
import type { UiLang } from "@emunas/i18n";
import type { JSX } from "react";
import type { RoomContext } from "../listening-room/context.ts";
import { TRANSCRIPT_TAB, hasTranscriptText } from "./contract.ts";
import { transcriptT } from "./strings.ts";
import { TranscriptTab } from "./TranscriptTab.tsx";

export interface TranscriptPanel {
  /** The tab id (`?tab=` value). */
  tab: typeof TRANSCRIPT_TAB;
  /** Whether the shiur file marks a recording as having text. */
  has(shiur: RoomContext["shiur"]): boolean;
  label(ui: UiLang): string;
  Panel(props: { room: RoomContext }): JSX.Element;
}

export const transcriptPanel: TranscriptPanel | null = {
  tab: TRANSCRIPT_TAB,
  has: hasTranscriptText,
  label: (ui) => transcriptT(ui)("tx.tab"),
  Panel: TranscriptTab,
};
