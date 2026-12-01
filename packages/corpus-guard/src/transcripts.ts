/**
 * Transcript access for the leak check. This package and
 * packages/corpus/src/transcript-gate.ts are the only places allowed to read
 * the transcript folder (integration-plan §0.3). Nothing read here is ever
 * written anywhere: transcripts become interned token ids in memory and are
 * compared, and reports carry ids and lengths only.
 *
 * Every version of a recording's transcript counts. Beside the transcripts
 * folder (data/transcripts) the guard also reads:
 *   - `transcripts-whisper/<id>.json`: the Whisper transcript a Sofer one replaced
 *     (scripts/align-sofer.ts), so text written from it stays caught;
 *   - `sofer/raw/<id>.json`: the raw Sofer response (`text`, else `timestamps[].word`).
 * A recording's tokens are all versions joined with BREAK. Apart from this file,
 * no site, package or worker source names data/sofer/ or transcripts-whisper/
 * (test/transcript-versions.test.ts here; packages/config/test/repo-literals.test.ts
 * and the ESLint SOFER_LITERAL_REGEXES in packages/config/eslint.config.js).
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { concatWithBreaks, type Vocabulary } from "./shingles.ts";
import { tokenize } from "./tokenize.ts";

/** Default location relative to the repo root (CLI default; CI passes it explicitly). */
export const DEFAULT_TRANSCRIPTS_DIR = "data/transcripts";

/** Other transcript versions, relative to the parent of the transcripts folder. */
export const EXTRA_TRANSCRIPT_DIRS = ["transcripts-whisper", "sofer/raw"] as const;

const RECORDING_ID = /^[a-z0-9][a-z0-9-]*$/;

/** The EXTRA_TRANSCRIPT_DIRS beside `dir` that exist (data/transcripts -> data/transcripts-whisper, data/sofer/raw). */
export function extraTranscriptDirs(dir: string): string[] {
  const own = resolve(dir);
  return EXTRA_TRANSCRIPT_DIRS.map((d) => join(dirname(own), d)).filter((d) => d !== own && existsSync(d));
}

/** Text of any transcript version: compact segments, or a raw Sofer response (`text`, else `timestamps[].word`). */
export function transcriptTexts(json: unknown): string[] {
  const segs = segmentTexts(json);
  if (segs.length || typeof json !== "object" || json === null) return segs;
  const { text, timestamps } = json as { text?: unknown; timestamps?: unknown };
  if (typeof text === "string" && text.trim()) return [text.replace(/<[^>]*>/g, " ")];
  if (!Array.isArray(timestamps)) return [];
  const words: string[] = [];
  for (const t of timestamps) {
    const w = typeof t === "object" && t !== null ? (t as { word?: unknown }).word : undefined;
    if (typeof w === "string") words.push(w);
  }
  return words.length ? [words.join(" ")] : [];
}

function readTokens(file: string, vocab: Vocabulary): Int32Array | null {
  if (!existsSync(file)) return null;
  try {
    const json: unknown = JSON.parse(readFileSync(file, "utf8"));
    const ids: number[] = [];
    for (const text of transcriptTexts(json)) for (const t of tokenize(text)) ids.push(vocab.intern(t));
    return Int32Array.from(ids);
  } catch {
    return null;
  }
}

/** Segment texts of one compact transcript file, tolerant of `[start, end, text]` tuples and `{ text }` objects. */
export function segmentTexts(json: unknown): string[] {
  if (typeof json !== "object" || json === null) return [];
  const segs = (json as { segments?: unknown }).segments;
  if (!Array.isArray(segs)) return [];
  const out: string[] = [];
  for (const s of segs) {
    if (Array.isArray(s)) {
      const t = s[2];
      if (typeof t === "string") out.push(t);
    } else if (typeof s === "object" && s !== null) {
      const t = (s as { text?: unknown }).text;
      if (typeof t === "string") out.push(t);
    }
  }
  return out;
}

export interface TranscriptStoreOptions {
  cacheLimit?: number;
  /** Other transcript-version folders read alongside `dir`. Default: `extraTranscriptDirs(dir)`. */
  extraDirs?: readonly string[];
}

export class TranscriptStore {
  readonly dir: string;
  /** Other transcript-version folders, also compared (see the file comment). */
  readonly extraDirs: readonly string[];
  readonly vocab: Vocabulary;
  private readonly cache = new Map<string, Int32Array | null>();
  private readonly cacheLimit: number;

  constructor(dir: string, vocab: Vocabulary, opts: TranscriptStoreOptions = {}) {
    this.dir = dir;
    this.extraDirs = opts.extraDirs ?? extraTranscriptDirs(dir);
    this.vocab = vocab;
    this.cacheLimit = opts.cacheLimit ?? 0;
  }

  /** Recording ids that have a transcript file (any version). */
  listRecordingIds(): string[] {
    const ids = new Set<string>();
    for (const d of [this.dir, ...this.extraDirs]) {
      if (!existsSync(d)) continue;
      for (const f of readdirSync(d)) {
        if (!f.endsWith(".json")) continue;
        const id = f.slice(0, -".json".length);
        if (RECORDING_ID.test(id)) ids.add(id);
      }
    }
    return [...ids].sort();
  }

  /**
   * Token ids of one recording, segments joined in order (a run may cross a
   * segment boundary: ASR segment cuts are arbitrary), then BREAK and each
   * other version of it. Null when no version is readable.
   */
  tokens(recordingId: string): Int32Array | null {
    if (!RECORDING_ID.test(recordingId)) return null;
    const hit = this.cache.get(recordingId);
    if (hit !== undefined) return hit;
    const parts: Int32Array[] = [];
    for (const d of [this.dir, ...this.extraDirs]) {
      const t = readTokens(join(d, `${recordingId}.json`), this.vocab);
      if (t) parts.push(t);
    }
    const result = parts.length === 0 ? null : parts.length === 1 ? parts[0]! : concatWithBreaks(parts);
    if (this.cacheLimit > 0) {
      if (this.cache.size >= this.cacheLimit) {
        const first = this.cache.keys().next();
        if (!first.done) this.cache.delete(first.value);
      }
      this.cache.set(recordingId, result);
    }
    return result;
  }

  /** Token stream of several recordings with BREAK between them; ids of missing recordings are returned separately. */
  stream(recordingIds: readonly string[]): { tokens: Int32Array; missing: string[] } {
    const parts: Int32Array[] = [];
    const missing: string[] = [];
    for (const id of recordingIds) {
      const t = this.tokens(id);
      if (t === null) missing.push(id);
      else parts.push(t);
    }
    return { tokens: concatWithBreaks(parts), missing };
  }
}
