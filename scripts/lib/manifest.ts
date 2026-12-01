// Production manifest: data/derived/manifest.json, one entry per in-scope shiur.
// Written by scripts/batch.ts only. One entry per line so git diffs stay small.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export const SHIURIM_DIR = "data/derived/shiurim";
export const MANIFEST_PATH = "data/derived/manifest.json";
export const USAGE_PATH = "data/derived/usage.tsv";
export const AUDITS_DIR = "data/derived/audits";

export type Status = "pending" | "in_progress" | "done" | "failed" | "needs_review";
export const STATUSES: Status[] = ["pending", "in_progress", "done", "failed", "needs_review"];

export interface ValidatorSummary {
  extraction: { errors: number; warnings: number } | null; // null = file missing
  writeup: { errors: number; warnings: number } | null;
  /** First few errors (or the reason the shiur was not accepted). */
  firstErrors: string[];
  sections?: number;
  sources?: number;
  budget?: number;
  wordsEn?: number;
  wordsYi?: number;
}

export interface ManifestEntry {
  shiurId: string;
  lang: "yi" | "en";
  durationSec: number;
  /** Global processing order (languages interleaved proportionally); batch:next takes the lowest pending. */
  order: number;
  status: Status;
  /** Failed validation rounds so far (batch:finalize); 2 -> failed. */
  attempts: number;
  promptVersion: { p4: string | null; p4b: string | null } | null;
  model: string | null;
  validator: ValidatorSummary | null;
  /** batch id + agent group number of the latest batch:next that picked it. */
  batch: string | null;
  group: number | null;
  startedAt: string | null;
  updatedAt: string;
  note: string | null;
  /** ASR provenance of the shiur's transcript(s), refreshed by batch:init and batch:next. */
  asr?: AsrInfo;
}

export interface AsrInfo {
  /** Distinct "model" or "model/mode" labels over the shiur's transcripts, e.g. "ivrit-ai/yi-whisper-large-v3-ct2/careful". */
  models: string[];
  /** True when every transcript of the shiur meets one of config/asr-policy.json's alternatives for its language. */
  redone: boolean;
}

/** One acceptable kind of transcript. Every field given must match; `modelPrefix` matches the start of `model`. */
export interface AsrRequirement {
  model?: string | null;
  mode?: string | null;
  modelPrefix?: string;
}

/**
 * Per-language transcript requirement from config/asr-policy.json: an array of alternatives (any one
 * matching is enough). null or missing = any transcript is fine. Anything else is an error.
 */
export function asrPolicy(lang: string, path = "config/asr-policy.json"): AsrRequirement[] | null {
  if (!existsSync(path)) return null;
  const p = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const r = p[lang];
  if (r === undefined || r === null) return null;
  if (!Array.isArray(r) || !r.length || !r.every((x) => !!x && typeof x === "object" && !Array.isArray(x))) {
    throw new Error(`${path}: "${lang}" must be null or a non-empty array of requirements`);
  }
  return r as AsrRequirement[];
}

/** True when a transcript's model/mode meets one requirement. */
export function meetsAsrRequirement(t: { model?: string | null; mode?: string | null }, req: AsrRequirement): boolean {
  if (req.model !== undefined && (t.model ?? null) !== req.model) return false;
  if (req.mode !== undefined && (t.mode ?? null) !== req.mode) return false;
  if (req.modelPrefix !== undefined && !(t.model ?? "").startsWith(req.modelPrefix)) return false;
  return true;
}

/** ASR provenance from the committed compact transcripts (data/transcripts/<recordingId>.json).
 * `redone` is true when every transcript meets one of the language's alternatives in config/asr-policy.json. */
export function transcriptAsr(recordingIds: string[], lang = "yi", dir = "data/transcripts", policyPath = "config/asr-policy.json"): AsrInfo {
  const alts = asrPolicy(lang, policyPath);
  const labels = new Set<string>();
  let redone = recordingIds.length > 0;
  for (const id of recordingIds) {
    const p = `${dir}/${id}.json`;
    if (!existsSync(p)) continue; // untranscribed part: ignore (ingest guarantees at least one transcript)
    const t = JSON.parse(readFileSync(p, "utf8")) as { model?: string | null; mode?: string | null };
    labels.add(`${t.model ?? "unknown"}${t.mode ? `/${t.mode}` : ""}`);
    if (alts && !alts.some((req) => meetsAsrRequirement(t, req))) redone = false;
  }
  if (!labels.size) redone = false;
  return { models: [...labels].sort(), redone };
}

export interface Manifest {
  version: 1;
  updatedAt: string;
  entries: ManifestEntry[]; // sorted by order
}

export function loadManifest(path = MANIFEST_PATH): Manifest {
  if (!existsSync(path)) throw new Error(`${path} missing; run npm run batch:init`);
  const m = JSON.parse(readFileSync(path, "utf8")) as Manifest;
  m.entries.sort((a, b) => a.order - b.order);
  return m;
}

export function saveManifest(m: Manifest, path = MANIFEST_PATH): void {
  m.updatedAt = new Date().toISOString();
  m.entries.sort((a, b) => a.order - b.order);
  const lines = m.entries.map((e) => `  ${JSON.stringify(e)}`);
  writeFileSync(path, `{"version":${m.version},"updatedAt":${JSON.stringify(m.updatedAt)},"entries":[\n${lines.join(",\n")}\n]}\n`);
}
