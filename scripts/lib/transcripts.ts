// Read the committed transcripts (data/transcripts/<recordingId>.json) for ingest.
// The repo is the only source of transcripts; nothing here touches R2.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CompactTranscript } from "../../src/types.js";

export const TRANSCRIPTS_DIR = "data/transcripts";
/** Where scripts/align-sofer.ts keeps the Whisper transcript a Sofer one replaced (beside TRANSCRIPTS_DIR). */
export const WHISPER_DIR_NAME = "transcripts-whisper";

/** What ingest needs from one transcript. */
export interface TranscriptInfo {
  duration: number;
  model: string;
  /**
   * sha1 of the joined segment text, whitespace collapsed; null when there is no text. Ingest compares
   * it across recordings to find undeclared duplicates, so readTranscripts takes it from the Whisper
   * transcript when a Sofer one replaced it (see there).
   */
  textHash: string | null;
  textLen: number;
}

/** Segment text joined with spaces and whitespace collapsed: the text the duplicate check hashes. */
export function transcriptText(segments: CompactTranscript["segments"]): string {
  return segments.map((s) => s[2]).join(" ").replace(/\s+/g, " ").trim();
}

export function transcriptInfo(t: CompactTranscript): TranscriptInfo {
  const norm = transcriptText(t.segments);
  return {
    duration: Math.round(t.duration * 100) / 100,
    model: t.model,
    textHash: norm.length ? createHash("sha1").update(norm).digest("hex") : null,
    textLen: norm.length,
  };
}

/**
 * Transcript info for each audio recording that has a transcript file, keyed by audio key.
 * Throws when a transcript file has no recording among `audio`, or when its `recordingId` or `key`
 * does not match the recording's id and audio key.
 *
 * `textHash` and `textLen` come from `whisperDir/<id>.json` when that file exists (the Whisper
 * transcript scripts/align-sofer.ts set aside when a Sofer transcript replaced it), else from the
 * current transcript. Ingest marks a recording `duplicateOf` another when their hashes are equal,
 * and every recording was first transcribed by Whisper: if a Sofer conversion changed the kept
 * recording's hash, its duplicate (still Whisper) would no longer match and would come back into
 * scope. Duration and model always come from the current transcript.
 */
export function readTranscripts(dir: string, audio: { id: string; audioKey: string }[], whisperDir = join(dirname(dir), WHISPER_DIR_NAME)): Map<string, TranscriptInfo> {
  const byId = new Map(audio.map((a) => [a.id, a.audioKey]));
  const out = new Map<string, TranscriptInfo>();
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : [];
  for (const f of files) {
    const id = f.slice(0, -5);
    const path = join(dir, f);
    const audioKey = byId.get(id);
    if (audioKey === undefined) throw new Error(`transcript ${path} has no audio file in the bucket`);
    const t = JSON.parse(readFileSync(path, "utf8")) as CompactTranscript;
    if (t.recordingId !== id) throw new Error(`${path}: recordingId ${JSON.stringify(t.recordingId)} does not match the file name`);
    if (t.key !== audioKey) throw new Error(`${path}: key ${JSON.stringify(t.key)} is not the audio key ${JSON.stringify(audioKey)}`);
    if (typeof t.duration !== "number" || typeof t.model !== "string" || !Array.isArray(t.segments)) {
      throw new Error(`${path}: needs duration, model and segments[]`);
    }
    const info = transcriptInfo(t);
    const wPath = join(whisperDir, f);
    if (existsSync(wPath)) {
      const w = JSON.parse(readFileSync(wPath, "utf8")) as CompactTranscript;
      if (!Array.isArray(w.segments)) throw new Error(`${wPath}: needs segments[]`);
      const { textHash, textLen } = transcriptInfo(w);
      Object.assign(info, { textHash, textLen });
    }
    out.set(audioKey, info);
  }
  return out;
}
