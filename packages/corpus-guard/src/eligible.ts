/**
 * Which public transcript files the post-pass may accept (integration-plan §0.3, C17, §4; W5.2).
 *
 * A shipped `…/transcript/<recordingId>.json` is accepted only when ALL hold:
 *   1. the guard has the transcripts folder (`data/transcripts`) and `<recordingId>.json` there is a
 *      valid compact transcript of that recording whose model starts with "sofer.ai/" (Whisper or
 *      any other model is never eligible);
 *   2. site-policy/transcript-exclusions.json does not list the recording;
 *   3. the file has exactly the public shape written by the transcript gate
 *      (packages/corpus/src/transcript-gate.ts): `{ schemaVersion: 1, recordingId, lang, cues, gaps }`,
 *      its `recordingId` equals the file name, and every field equals what the gate writes from the
 *      current source (`publicProjection`), so an edited, stale or hand-made file is rejected.
 * Everything else, including every other file of the same build, is scanned as before.
 *
 * The projection is reimplemented here because this package does not depend on @emunas/corpus;
 * the cross-package tests in both sites build with the gate and check with this module.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const RECORDING_ID = /^[a-z0-9][a-z0-9-]*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PUBLIC_KEYS = ["cues", "gaps", "lang", "recordingId", "schemaVersion"];
const EXCLUSION_KEYS = ["excludedAt", "excludedBy", "reason"];
/** Only Sofer transcripts are published (same rule as the gate's APPROVABLE_MODEL_PREFIX). */
export const APPROVABLE_MODEL_PREFIX = "sofer.ai/";

export interface TranscriptSources {
  /** The compact transcripts (`data/transcripts`); null: nothing can be checked, every file is rejected. */
  transcriptsDir: string | null;
  /** Recording ids listed in transcript-exclusions.json. */
  excluded: ReadonlySet<string>;
}

export type TranscriptRejection =
  | "no-sources"
  | "excluded"
  | "not-eligible"
  | "not-json"
  | "bad-shape"
  | "id-mismatch"
  | "content-mismatch";

export const NO_TRANSCRIPTS: TranscriptSources = { transcriptsDir: null, excluded: new Set() };

/** The public file as the gate writes it (field order as written). */
export interface PublicTranscript {
  schemaVersion: 1;
  recordingId: string;
  lang: string | null;
  cues: [number, number, string][];
  gaps: [number, number][];
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

const strOrNull = (x: unknown): x is string | null => x === null || typeof x === "string";
const isNum = (x: unknown): x is number => typeof x === "number";
const nonEmpty = (x: unknown): boolean => typeof x === "string" && x.trim() !== "";

/**
 * Reads `<siteDir>/transcript-exclusions.json`: `{ <recordingId>: { reason, excludedBy, excludedAt } }`.
 * A missing file excludes nothing; anything malformed is an error (a typo must not silently publish
 * an excluded transcript).
 */
export function readTranscriptExclusions(siteDir: string): Set<string> {
  const file = join(siteDir, "transcript-exclusions.json");
  const out = new Set<string>();
  if (!existsSync(file)) return out;
  const json: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(json)) throw new Error(`${file}: expected { <recordingId>: { reason, excludedBy, excludedAt } }`);
  for (const [id, e] of Object.entries(json)) {
    const ok =
      RECORDING_ID.test(id) &&
      isRecord(e) &&
      Object.keys(e).sort().join() === EXCLUSION_KEYS.join() &&
      nonEmpty(e["reason"]) &&
      nonEmpty(e["excludedBy"]) &&
      typeof e["excludedAt"] === "string" &&
      DATE.test(e["excludedAt"]);
    if (!ok) throw new Error(`${file}: entry ${JSON.stringify(id)} must be { reason, excludedBy, excludedAt: "YYYY-MM-DD" }`);
    out.add(id);
  }
  return out;
}

export interface SourcesOptions {
  /** The compact transcripts folder; null/absent: every transcript file is rejected. */
  transcriptsDir?: string | null;
}

export function readTranscriptSources(siteDir: string, opts: SourcesOptions = {}): TranscriptSources {
  return { transcriptsDir: opts.transcriptsDir ?? null, excluded: readTranscriptExclusions(siteDir) };
}

/** Same as the gate's `publicGaps`: word counts dropped, clamped to `[0, duration]`, sorted, merged. */
function publicGaps(raw: readonly (readonly [number, number, number])[], duration: number): [number, number][] {
  const max = Number.isFinite(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY;
  const spans: [number, number][] = [];
  for (const [a, b] of raw) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const start = Math.max(0, Math.min(a, max));
    const end = Math.max(0, Math.min(b, max));
    if (end > start) spans.push([start, end]);
  }
  spans.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: [number, number][] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else out.push([s[0], s[1]]);
  }
  return out;
}

function tuples(x: unknown, n: number, lastIsString: boolean): unknown[][] | null {
  if (!Array.isArray(x)) return null;
  for (const t of x) {
    if (!Array.isArray(t) || t.length !== n) return null;
    for (let i = 0; i < n; i++) {
      const ok = i === n - 1 && lastIsString ? typeof t[i] === "string" : isNum(t[i]);
      if (!ok) return null;
    }
  }
  return x as unknown[][];
}

/**
 * What the gate publishes for `recordingId` from `<transcriptsDir>/<recordingId>.json`, or null when
 * the source is missing, malformed, of another recording or not a Sofer.ai transcript. Exclusions
 * are not consulted here.
 */
export function publicProjection(transcriptsDir: string, recordingId: string): PublicTranscript | null {
  if (!RECORDING_ID.test(recordingId)) return null;
  const file = join(transcriptsDir, `${recordingId}.json`);
  if (!existsSync(file)) return null;
  let t: unknown;
  try {
    t = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (!isRecord(t) || t["recordingId"] !== recordingId) return null;
  const model = t["model"];
  if (typeof model !== "string" || !model.startsWith(APPROVABLE_MODEL_PREFIX)) return null;
  const lang = t["language"];
  const duration = t["duration"];
  if (!strOrNull(lang) || !isNum(duration)) return null;
  const segments = tuples(t["segments"], 3, true) as [number, number, string][] | null;
  if (!segments) return null;
  let rawGaps: [number, number, number][] = [];
  const alignment = t["alignment"];
  if (alignment !== undefined) {
    if (!isRecord(alignment)) return null;
    const checks = alignment["checks"];
    if (checks !== undefined) {
      if (!isRecord(checks)) return null;
      if (checks["soferGaps"] !== undefined) {
        const g = tuples(checks["soferGaps"], 3, false) as [number, number, number][] | null;
        if (!g) return null;
        rawGaps = g;
      }
    }
  }
  const cues: [number, number, string][] = [];
  for (const [start, end, text] of segments) {
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean === "" || !(start >= 0) || !(end >= start)) continue;
    cues.push([start, end, clean]);
  }
  return { schemaVersion: 1, recordingId, lang, cues, gaps: publicGaps(rawGaps, duration) };
}

/** Why a shipped transcript file must not ship, or null when it is accepted. */
export function checkTranscriptFile(recordingId: string, raw: string, sources: TranscriptSources): TranscriptRejection | null {
  if (!sources.transcriptsDir) return "no-sources";
  if (sources.excluded.has(recordingId)) return "excluded";
  const expected = publicProjection(sources.transcriptsDir, recordingId);
  if (!expected) return "not-eligible";
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return "not-json";
  }
  if (!isRecord(body)) return "bad-shape";
  const keys = Object.keys(body).sort();
  if (keys.length !== PUBLIC_KEYS.length || keys.some((k, i) => k !== PUBLIC_KEYS[i])) return "bad-shape";
  if (body["schemaVersion"] !== 1 || !strOrNull(body["lang"])) return "bad-shape";
  const cues = tuples(body["cues"], 3, true);
  const gaps = tuples(body["gaps"], 2, false);
  if (!cues || !gaps) return "bad-shape";
  for (const c of [...cues, ...gaps]) if (!((c[0] as number) >= 0) || !((c[1] as number) >= 0)) return "bad-shape";
  if (body["recordingId"] !== recordingId) return "id-mismatch";
  for (const k of ["lang", "cues", "gaps"] as const) {
    if (JSON.stringify(body[k]) !== JSON.stringify(expected[k])) return "content-mismatch";
  }
  return null;
}
