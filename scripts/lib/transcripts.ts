// Read the committed transcripts (data/transcripts/<recordingId>.json) for ingest.
// The repo is the only source of transcripts; nothing here touches R2.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CompactTranscript } from "../../src/types.js";

export const TRANSCRIPTS_DIR = "data/transcripts";

/** What ingest needs from one transcript. */
export interface TranscriptInfo {
  duration: number;
  model: string;
  /** sha1 of the joined segment text, whitespace collapsed; null when there is no text. */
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
 */
export function readTranscripts(dir: string, audio: { id: string; audioKey: string }[]): Map<string, TranscriptInfo> {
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
    out.set(audioKey, transcriptInfo(t));
  }
  return out;
}
