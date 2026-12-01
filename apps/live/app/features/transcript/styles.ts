/** Typed access to `Transcript.module.css` (pattern of `listening-room/styles.ts`; the tab's test checks the list). */
import raw from "./Transcript.module.css";

export const TRANSCRIPT_CLASSES = [
  "back",
  "clock",
  "current",
  "flow",
  "frame",
  "gap",
  "heading",
  "muted",
  "note",
  "paragraph",
  "part",
  "partTitle",
  "phrase",
  "retry",
  "scroller",
  "text",
  "time",
  "view",
] as const;

export type TranscriptClass = (typeof TRANSCRIPT_CLASSES)[number];

export const transcriptStyles: Readonly<Record<TranscriptClass, string>> = Object.fromEntries(
  TRANSCRIPT_CLASSES.map((k) => [k, (raw as Readonly<Record<string, string | undefined>>)[k] ?? k]),
) as Record<TranscriptClass, string>;
