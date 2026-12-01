/**
 * The Transcript tab's contract (docs/sites/transcript-view-design.md §5, §7 "Contract"). The public file
 * `/data/transcript/<recordingId>.json` is a byte-for-byte copy of `.corpus/transcript/<recordingId>.json`
 * written by the transcript gate; its shape, the paragraph grouping and the active-phrase rule are the
 * shared, browser-safe module `@emunas/corpus/transcript-view`, re-exported here.
 *
 * `TRANSCRIPT_TAB` is the tab id (`?tab=transcript`); `?tab=` parsing in the room is generic
 * (`tabs.includes(value)`), so every tab gets it.
 */
export {
  PLAY_LEAD_SEC,
  activeCueIndex,
  parsePublicTranscript,
  transcriptParagraphs,
  type PublicTranscriptFile,
  type ViewCue,
  type ViewParagraph,
} from "@emunas/corpus/transcript-view";

export const TRANSCRIPT_TAB = "transcript" as const;

const RECORDING_ID = /^[a-z0-9][a-z0-9-]*$/;

/** Path of a recording's public file, or null for an id that is not a plain path segment. */
export function transcriptPath(recordingId: string): string | null {
  return RECORDING_ID.test(recordingId) ? `/data/transcript/${recordingId}.json` : null;
}

/** Whether the shiur file says any recording has text (stamped by the Live data build). */
export function hasTranscriptText(shiur: { recordings: readonly { transcript: { eligible: boolean } }[] }): boolean {
  return shiur.recordings.some((r) => r.transcript.eligible);
}
