/**
 * The read-along view's pure core, shared by Analyze and Library (docs/sites/transcript-view-design.md
 * §2, §7 "Contract"). Browser-safe: no Node imports, no dependencies.
 *
 * Input is a public transcript file as the transcript gate writes it
 * (`packages/corpus/src/transcript-gate.ts`, `toPublicTranscript`) and the sites serve it:
 * Analyze at `/data/transcript/<recordingId>.json`, Library at `/transcript/<recordingId>.json`.
 * Times in the file are recording-local seconds; everything this module returns is shiur-global
 * (the recording's `offset` added).
 */

export type TranscriptQuality = "reviewed" | "high-asr";

/** The public file. `lang` may be null: the consumer then falls back to the shiur's language. */
export interface PublicTranscriptFile {
  schemaVersion: 1;
  recordingId: string;
  quality: TranscriptQuality;
  lang: string | null;
  /** 16 hex digits identifying the approved transcription. */
  version: string;
  /** `[start, end, text]`, recording-local seconds. */
  cues: [number, number, string][];
  /** `[start, end]` stretches with no text: recording-local, sorted, merged, clamped. */
  gaps: [number, number][];
}

/** Seconds of lead-in before a phrase when playing from it (times are good to 1 to 3 s). */
export const PLAY_LEAD_SEC = 1.5;

/** A paragraph closes after a sentence-ending phrase once it is at least this long. */
export const PARAGRAPH_MIN_SEC = 30;
/** A paragraph never runs longer than this: the next phrase starts a new one. */
export const PARAGRAPH_MAX_SEC = 75;

const PUBLIC_KEYS = ["cues", "gaps", "lang", "quality", "recordingId", "schemaVersion", "version"];
const VERSION = /^[0-9a-f]{16}$/;
const SENTENCE_END = /[.?!׃]["'”’»)\]]*$/;

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const seconds = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;

/**
 * Validates a fetched body against the public shape (the same keys the guard accepts) and checks
 * that it is the file of `recordingId`. Returns null on any mismatch; never throws.
 */
export function parsePublicTranscript(body: unknown, recordingId: string): PublicTranscriptFile | null {
  if (!isRecord(body)) return null;
  const keys = Object.keys(body).sort();
  if (keys.length !== PUBLIC_KEYS.length || keys.some((k, i) => k !== PUBLIC_KEYS[i])) return null;
  if (body["schemaVersion"] !== 1 || body["recordingId"] !== recordingId) return null;
  const quality = body["quality"];
  if (quality !== "reviewed" && quality !== "high-asr") return null;
  const lang = body["lang"];
  if (lang !== null && typeof lang !== "string") return null;
  const version = body["version"];
  if (typeof version !== "string" || !VERSION.test(version)) return null;
  const rawCues = body["cues"];
  const rawGaps = body["gaps"];
  if (!Array.isArray(rawCues) || !Array.isArray(rawGaps)) return null;
  const cues: [number, number, string][] = [];
  for (const c of rawCues as unknown[]) {
    if (!Array.isArray(c) || c.length !== 3) return null;
    const [s, e, t] = c as unknown[];
    if (!seconds(s) || !seconds(e) || typeof t !== "string") return null;
    cues.push([s, e, t]);
  }
  const gaps: [number, number][] = [];
  for (const g of rawGaps as unknown[]) {
    if (!Array.isArray(g) || g.length !== 2) return null;
    const [s, e] = g as unknown[];
    if (!seconds(s) || !seconds(e)) return null;
    gaps.push([s, e]);
  }
  return { schemaVersion: 1, recordingId, quality, lang, version, cues, gaps };
}

export interface ViewCue {
  /** Shiur-global start. */
  t: number;
  /** Shiur-global end. */
  end: number;
  text: string;
}

export interface ViewParagraph {
  /** Shiur-global start: the first phrase's start, or the gap's start for a trailing gap. */
  start: number;
  /** The phrases, in order. Empty only for the last paragraph when a flagged gap follows the last phrase. */
  cues: ViewCue[];
  /** A flagged gap (shiur-global) right before this paragraph's first phrase, or null. */
  gapBefore: [number, number] | null;
}

/**
 * Groups a recording's phrases into paragraphs (§2 "Layout"). A new paragraph starts:
 *   - after a phrase that ends a sentence (`.`, `?`, `!`, `׃`) once the paragraph is 30 s long;
 *   - before a phrase that would start 75 s or more after the paragraph's start;
 *   - at every flagged gap (the gap is attached as `gapBefore`; several gaps between the same two
 *     phrases are joined into one span).
 * Each call covers one recording, so a recording boundary always starts a new paragraph.
 */
export function transcriptParagraphs(file: Pick<PublicTranscriptFile, "cues" | "gaps">, offset: number): ViewParagraph[] {
  const gaps = [...file.gaps].sort((a, b) => a[0] - b[0]);
  const out: ViewParagraph[] = [];
  let cur: ViewParagraph | null = null;
  let breakAfter = false;
  let gi = 0;
  for (const [s, e, text] of file.cues) {
    let gap: [number, number] | null = null;
    while (gi < gaps.length && gaps[gi]![0] <= s) {
      const [gs, ge] = gaps[gi]!;
      gap = gap ? [gap[0], Math.max(gap[1], ge)] : [gs, ge];
      gi++;
    }
    const t = s + offset;
    if (!cur || breakAfter || gap || t - cur.start >= PARAGRAPH_MAX_SEC) {
      cur = { start: t, cues: [], gapBefore: gap ? [gap[0] + offset, gap[1] + offset] : null };
      out.push(cur);
    }
    cur.cues.push({ t, end: e + offset, text });
    breakAfter = SENTENCE_END.test(text.trimEnd()) && e + offset - cur.start >= PARAGRAPH_MIN_SEC;
  }
  if (gi < gaps.length) {
    const rest = gaps.slice(gi);
    const span: [number, number] = [rest[0]![0] + offset, Math.max(...rest.map((g) => g[1])) + offset];
    out.push({ start: span[0], cues: [], gapBefore: span });
  }
  return out;
}

/**
 * Index of the active phrase: the last one whose start is at or before `now` (so it stays lit
 * through pauses), or -1 before the first. `starts` must be sorted ascending.
 */
export function activeCueIndex(starts: readonly number[], now: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid]! <= now) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}
