/**
 * The Transcript tab (read-along view; docs/sites/transcript-view-design.md). The room loads `TranscriptTab.tsx` lazily; the build-side emitter is `emit.server.ts` (Node only;
 * used by data-build, never by the client).
 */
export { TranscriptTab } from "./TranscriptTab.tsx";
export { useTranscripts, loadTranscripts, configureTranscriptFetch, type TranscriptsState } from "./use-transcripts.ts";
export { useFollow } from "./use-follow.ts";
export { TRANSCRIPT_TAB, hasTranscriptText, parsePublicTranscript, transcriptPath, type PublicTranscriptFile } from "./contract.ts";
export { transcriptT } from "./strings.ts";
