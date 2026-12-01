/**
 * The one door (integration-plan §0.3, C17, §4 last bullet). The only build module allowed to
 * reference data/transcripts. A recording's transcript is published when ALL hold:
 *
 *   1. `data/transcripts/<recordingId>.json` is a valid compact transcript of that recording whose
 *      model starts with "sofer.ai/" (APPROVABLE_MODEL_PREFIX): Whisper or any other model is never
 *      eligible;
 *   2. the recording belongs to an in-scope shiur of the corpus (the caller passes those ids);
 *   3. the recording is not listed in `site-policy/transcript-exclusions.json`, the opt-out for a
 *      specific bad transcript.
 *
 * There is no other switch and no per-recording approval. `readEligibleTranscript` returns null
 * otherwise and never throws for a missing or malformed transcript; a malformed exclusions file is
 * fatal (a typo must not silently publish an excluded transcript).
 *
 * Three layers use it (W5.2):
 *   - `emitEligibleTranscripts` (called by corpus:build) writes `.corpus/transcript/<recordingId>.json`
 *     for eligible, in-scope recordings only, and removes every other file there;
 *   - `readPublishedTranscripts` is how the two sites read those files back. It re-checks that each
 *     file is still exactly what the gate would write now (the source is still Sofer.ai, the
 *     recording is not excluded, the content is unchanged), so a stale `.corpus/` never leaks;
 *   - `@emunas/corpus-guard` (src/eligible.ts) accepts a shipped `transcript/<id>.json` only when
 *     it equals the gate's projection of the current Sofer.ai source and the id is not excluded,
 *     and scans everything else as before.
 *
 * Search over transcript text stays off (owner decision O1): nothing in the search path
 * (search-core, Pagefind, D1, Vectorize) reads transcripts or these files.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import * as v from "valibot";

/** Env override of the `site-policy/` folder the gate and the sites read (tests, fixture builds). */
export const SITE_POLICY_ENV = "EMUNAS_SITE_POLICY_DIR";
/** Env override of the pipeline data folder (as in `build/read.ts`); transcripts are its `transcripts/`. */
export const DATA_DIR_ENV = "EMUNAS_DATA_DIR";
const SITE_POLICY = "site-policy";
const EXCLUSIONS_NAME = "transcript-exclusions.json";

/**
 * The repository root: the first directory, walking up from `from` (the working directory), that
 * holds `site-policy/`. Found from the working directory, not from this module's location, because
 * consumers bundle this module (Astro's prerender chunks) and its own path then says nothing about
 * the repo. Null when no such directory exists; the defaults below then name paths that do not
 * exist, so no transcript is found and nothing ships.
 */
export function findRepoRoot(from: string = process.cwd()): string | null {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, SITE_POLICY))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** `$EMUNAS_SITE_POLICY_DIR/transcript-exclusions.json`, else the repo's (`findRepoRoot`). */
export function defaultExclusionsFile(env: Env = process.env, from: string = process.cwd()): string {
  const policyDir = env[SITE_POLICY_ENV]?.trim();
  if (policyDir) return resolve(from, policyDir, EXCLUSIONS_NAME);
  return join(findRepoRoot(from) ?? resolve(from), SITE_POLICY, EXCLUSIONS_NAME);
}

/** `$EMUNAS_DATA_DIR/transcripts`, else the repo's `data/transcripts` (`findRepoRoot`). */
export function defaultTranscriptsDir(env: Env = process.env, from: string = process.cwd()): string {
  const dataDir = env[DATA_DIR_ENV]?.trim();
  if (dataDir) return resolve(from, dataDir, "transcripts");
  return join(findRepoRoot(from) ?? resolve(from), "data", "transcripts");
}

/** Folder name of the public transcript files, in `.corpus/` and in each site's output. */
export const PUBLIC_TRANSCRIPT_DIR = "transcript";
export const PUBLIC_TRANSCRIPT_SCHEMA = 1;

const RECORDING_ID = /^[a-z0-9][a-z0-9-]*$/;
/** Only Sofer transcripts are published (the guard's eligible.ts has the same rule). */
export const APPROVABLE_MODEL_PREFIX = "sofer.ai/";

export function approvableModel(model: string): boolean {
  return model.startsWith(APPROVABLE_MODEL_PREFIX);
}

type Env = Readonly<Record<string, string | undefined>>;

const NonEmpty = v.pipe(v.string(), v.trim(), v.minLength(1));

const ExclusionSchema = v.strictObject({
  reason: NonEmpty,
  excludedBy: NonEmpty,
  excludedAt: v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/)),
});

const ExclusionsSchema = v.record(v.pipe(v.string(), v.regex(RECORDING_ID)), ExclusionSchema);

const TranscriptSchema = v.object({
  recordingId: v.string(),
  model: v.string(),
  language: v.nullable(v.string()),
  duration: v.number(),
  segments: v.array(v.tuple([v.number(), v.number(), v.string()])),
  /** Only `checks.soferGaps` is read: `[start, end, wordCount]` stretches Sofer left without text. */
  alignment: v.exactOptional(
    v.looseObject({
      checks: v.exactOptional(
        v.looseObject({
          soferGaps: v.exactOptional(v.array(v.tuple([v.number(), v.number(), v.number()]))),
        }),
      ),
    }),
  ),
});

const Seconds = v.pipe(v.number(), v.minValue(0));

/** The public file shape. No pipeline field names (model, segments, …) appear in it. */
const PublicTranscriptSchema = v.strictObject({
  schemaVersion: v.literal(1),
  recordingId: v.pipe(v.string(), v.regex(RECORDING_ID)),
  lang: v.nullable(v.string()),
  cues: v.array(v.tuple([Seconds, Seconds, v.string()])),
  gaps: v.array(v.tuple([Seconds, Seconds])),
});

export type TranscriptExclusion = v.InferOutput<typeof ExclusionSchema>;
export type EligibleTranscript = v.InferOutput<typeof TranscriptSchema>;
/**
 * `.corpus/transcript/<recordingId>.json` and the sites' `transcript/<recordingId>.json`.
 * `cues` are `[start, end, text]` in recording-local seconds; `gaps` are `[start, end]` stretches
 * with no text (sorted, merged, clamped to the duration; numbers only).
 */
export type PublicTranscriptFile = v.InferOutput<typeof PublicTranscriptSchema>;

export interface GateOptions {
  env?: Env;
  /** Override for tests. */
  exclusionsFile?: string;
  /** Override for tests. */
  transcriptsDir?: string;
}

function readJson(path: string): unknown {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * The excluded recordings, keyed by id. A missing file excludes nothing; a file that is not valid
 * JSON or does not have the shape `{ <recordingId>: { reason, excludedBy, excludedAt } }` throws.
 */
export function readExclusions(file: string): Record<string, TranscriptExclusion> {
  if (!existsSync(file)) return {};
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file}: not valid JSON`);
  }
  const r = v.safeParse(ExclusionsSchema, json);
  if (Array.isArray(json) || !r.success) throw new Error(`${file}: expected { <recordingId>: { reason, excludedBy, excludedAt: "YYYY-MM-DD" } }${r.success ? "" : ` (${v.summarize(r.issues)})`}`);
  return r.output;
}

function exclusionsFileOf(opts: GateOptions): string {
  return opts.exclusionsFile ?? defaultExclusionsFile(opts.env ?? process.env);
}

/**
 * The recording's compact transcript when it is publishable: a valid Sofer.ai transcript of this
 * recording that is not excluded. Otherwise null. Throws only for a malformed exclusions file.
 */
export function readEligibleTranscript(recordingId: string, opts: GateOptions = {}): EligibleTranscript | null {
  if (!RECORDING_ID.test(recordingId)) return null;
  if (Object.hasOwn(readExclusions(exclusionsFileOf(opts)), recordingId)) return null;
  return readSoferTranscript(recordingId, opts.transcriptsDir ?? defaultTranscriptsDir(opts.env ?? process.env));
}

function readSoferTranscript(recordingId: string, transcriptsDir: string): EligibleTranscript | null {
  const t = v.safeParse(TranscriptSchema, readJson(join(transcriptsDir, `${recordingId}.json`)));
  if (!t.success) return null;
  const tr = t.output;
  if (tr.recordingId !== recordingId || !approvableModel(tr.model)) return null;
  return tr;
}

/**
 * Sofer's flagged gaps as public `[start, end]` pairs: the word count is dropped, each stretch is
 * clamped to `[0, duration]`, empty ones are dropped, and overlapping or touching ones are merged.
 */
export function publicGaps(raw: readonly (readonly [number, number, number])[] | undefined, duration: number): [number, number][] {
  const max = Number.isFinite(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY;
  const spans: [number, number][] = [];
  for (const [a, b] of raw ?? []) {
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

/** The public projection of an eligible transcript (copies allowed fields only). */
export function toPublicTranscript(tr: EligibleTranscript): PublicTranscriptFile {
  const cues: [number, number, string][] = [];
  for (const [start, end, text] of tr.segments) {
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean === "" || !(start >= 0) || !(end >= start)) continue;
    cues.push([start, end, clean]);
  }
  return {
    schemaVersion: PUBLIC_TRANSCRIPT_SCHEMA,
    recordingId: tr.recordingId,
    lang: tr.language,
    cues,
    gaps: publicGaps(tr.alignment?.checks?.soferGaps, tr.duration),
  };
}

const publicText = (f: PublicTranscriptFile): string => `${JSON.stringify(f)}\n`;

export interface EmitOptions {
  /** `.corpus/` (the files go to `<outDir>/transcript/`). */
  outDir: string;
  /** Recordings of in-scope shiurim; only these are considered. */
  recordingIds: Iterable<string>;
  /** Pipeline data folder; transcripts are read from its `transcripts/` folder. Default: the repo's. */
  dataDir?: string;
  /** `site-policy/` folder holding transcript-exclusions.json. Default: the repo's. */
  policyDir?: string;
  env?: Env;
}

export interface EmitResult {
  /** Recording ids written (sorted). */
  emitted: string[];
  /** In-scope recordings with a Sofer.ai transcript that the exclusions file holds back (sorted). */
  excluded: string[];
  /** Stale entries removed from `<outDir>/transcript/`. */
  removed: string[];
}

/**
 * corpus:build step: writes `<outDir>/transcript/<recordingId>.json` for exactly the in-scope
 * recordings the gate publishes, and removes every other entry there (the folder itself when
 * nothing is published).
 */
export function emitEligibleTranscripts(opts: EmitOptions): EmitResult {
  const env = opts.env ?? process.env;
  const dir = join(opts.outDir, PUBLIC_TRANSCRIPT_DIR);
  const exclusions = readExclusions(opts.policyDir ? join(opts.policyDir, EXCLUSIONS_NAME) : defaultExclusionsFile(env));
  const transcriptsDir = opts.dataDir ? join(opts.dataDir, "transcripts") : defaultTranscriptsDir(env);
  const files = new Map<string, string>();
  const excluded: string[] = [];
  for (const id of [...new Set(opts.recordingIds)].sort()) {
    if (!RECORDING_ID.test(id)) continue;
    const tr = readSoferTranscript(id, transcriptsDir);
    if (!tr) continue;
    if (Object.hasOwn(exclusions, id)) {
      excluded.push(id);
      continue;
    }
    files.set(`${id}.json`, publicText(toPublicTranscript(tr)));
  }
  const removed: string[] = [];
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).sort()) {
      if (!files.has(f)) {
        rmSync(join(dir, f), { recursive: true, force: true });
        removed.push(f);
      }
    }
  }
  if (files.size === 0) {
    rmSync(dir, { recursive: true, force: true });
    return { emitted: [], excluded, removed };
  }
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of files) {
    const path = join(dir, name);
    if (existsSync(path) && readFileSync(path, "utf8") === text) continue;
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, text);
    renameSync(tmp, path);
  }
  return { emitted: [...files.keys()].map((f) => f.slice(0, -".json".length)), excluded, removed };
}

export interface PublishedOptions {
  env?: Env;
  /** Default: `defaultExclusionsFile` (`$EMUNAS_SITE_POLICY_DIR`'s, else the repo's site-policy file). */
  exclusionsFile?: string;
  /** Default: `defaultTranscriptsDir` (`$EMUNAS_DATA_DIR/transcripts`, else the repo's). */
  transcriptsDir?: string;
}

/**
 * Site-build side: the public transcript files in `<corpusDir>/transcript/` that may ship, keyed by
 * recording id. A file is returned only when it has the public shape, its name matches its
 * `recordingId`, the recording is not excluded, and its content equals what the gate would write
 * from the current Sofer.ai transcript.
 */
export function readPublishedTranscripts(corpusDir: string, opts: PublishedOptions = {}): Map<string, PublicTranscriptFile> {
  const out = new Map<string, PublicTranscriptFile>();
  const dir = join(corpusDir, PUBLIC_TRANSCRIPT_DIR);
  if (!existsSync(dir)) return out;
  const env = opts.env ?? process.env;
  const gate: GateOptions = {
    exclusionsFile: opts.exclusionsFile ?? defaultExclusionsFile(env),
    transcriptsDir: opts.transcriptsDir ?? defaultTranscriptsDir(env),
  };
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -".json".length);
    if (!RECORDING_ID.test(id)) continue;
    const raw = readJson(join(dir, name));
    const r = v.safeParse(PublicTranscriptSchema, raw);
    if (!r.success || r.output.recordingId !== id) continue;
    const tr = readEligibleTranscript(id, gate);
    if (!tr || JSON.stringify(raw) !== JSON.stringify(toPublicTranscript(tr))) continue;
    out.set(id, r.output);
  }
  return out;
}
