// Time Sofer.ai transcripts and swap them in for the Whisper ones (logic: scripts/lib/align.ts).
//
//   npm run sofer:align -- [recordingId ...] [--dry-run]
//
// Inputs: data/sofer/raw/<recordingId>.json (the raw get-transcription response) and the Whisper
// compact transcript. The first time a recording is aligned, its Whisper file is moved from
// data/transcripts/ to data/transcripts-whisper/ and is read from there on every later run, so the
// run can be repeated. The result replaces data/transcripts/<recordingId>.json.
//
// A file whose checks have errors (non-monotonic, out of bounds, segment > 30 s) is not written and
// the run exits 1. Warnings (speech rate, end gap, unanchored time = needs the MMS pass) are
// listed and stored in alignment.checks. Sofer gaps (Whisper words with no Sofer counterpart) and
// Sofer repeats (a phrase looped 3+ times) are warnings too. --dry-run aligns and reports without moving or writing.
//
// Owner-verified fixes to the Sofer text live in data/sofer/corrections.json
// ([{recordingId, find, replace, near, note}]); they are applied before aligning and recorded in
// alignment.corrections. One whose `find` does not occur exactly once within ±20 s of `near` fails the file.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CompactTranscript } from "../src/types.js";
import { alignSofer, formatCompact, type AlignResult, type SoferCorrection, type SoferRaw } from "./lib/align.js";

const RAW_DIR = "data/sofer/raw";
const TR_DIR = "data/transcripts";
const WHISPER_DIR = "data/transcripts-whisper";
const CORRECTIONS_PATH = "data/sofer/corrections.json";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
let ids = args.filter((a) => !a.startsWith("--"));
if (!ids.length) {
  if (!existsSync(RAW_DIR)) {
    console.error(`${RAW_DIR} does not exist`);
    process.exit(1);
  }
  ids = readdirSync(RAW_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -5))
    .sort();
}

const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;
const corrections = existsSync(CORRECTIONS_PATH) ? readJson<SoferCorrection[]>(CORRECTIONS_PATH) : [];

interface Row {
  id: string;
  status: string;
  cols: string[];
  notes: string[];
}
const rows: Row[] = [];
let failed = 0;

for (const id of ids) {
  const rawPath = join(RAW_DIR, `${id}.json`);
  const trPath = join(TR_DIR, `${id}.json`);
  const wPath = join(WHISPER_DIR, `${id}.json`);
  const fail = (msg: string): void => {
    failed++;
    rows.push({ id, status: "ERROR", cols: [], notes: [msg] });
  };
  if (!existsSync(rawPath)) {
    fail(`${rawPath} missing`);
    continue;
  }
  const raw = readJson<SoferRaw>(rawPath);
  if (raw.info?.status && raw.info.status !== "COMPLETED") {
    fail(`Sofer status ${raw.info.status}`);
    continue;
  }
  if (typeof raw.text !== "string" || !raw.text.trim()) {
    fail("raw has no text");
    continue;
  }
  const backedUp = existsSync(wPath);
  const whisperPath = backedUp ? wPath : trPath;
  if (!existsSync(whisperPath)) {
    fail(`no Whisper transcript (${trPath})`);
    continue;
  }
  const whisper = readJson<CompactTranscript>(whisperPath);
  if (whisper.model.startsWith("sofer.ai/")) {
    fail(`${whisperPath} is already a Sofer transcript and ${wPath} is missing`);
    continue;
  }

  const t0 = performance.now();
  let res: AlignResult;
  try {
    res = alignSofer(raw, whisper, corrections.filter((c) => c.recordingId === id));
  } catch (e) {
    fail((e as Error).message);
    continue;
  }
  const ms = Math.round(performance.now() - t0);
  const al = res.transcript.alignment!;
  const c = al.checks;
  const cols = [
    al.method,
    String(res.words.length),
    String(res.transcript.segments.length),
    al.anchoredShare.toFixed(3),
    c.maxSegmentSec.toFixed(1),
    c.endGapSec.toFixed(1),
    String(c.fastSegments),
    String(c.slowStretches.length),
    c.unanchoredSec.toFixed(0),
    c.longestSpanSec.toFixed(0),
    String(c.soferGaps.length),
    String(c.soferRepeats.length),
    `${ms}`,
  ];
  if (!res.ok) {
    failed++;
    rows.push({ id, status: "ERROR", cols, notes: [...c.errors, ...c.warnings] });
    continue;
  }
  if (!dryRun) {
    if (!backedUp) {
      mkdirSync(WHISPER_DIR, { recursive: true });
      renameSync(trPath, wPath);
    }
    const tmp = `${trPath}.tmp`;
    writeFileSync(tmp, formatCompact(res.transcript));
    renameSync(tmp, trPath);
  }
  rows.push({ id, status: c.needsAudioAlignment ? "MMS" : c.warnings.length ? "warn" : "ok", cols, notes: c.warnings });
}

const head = ["recording", "status", "method", "words", "segs", "anchored", "maxSeg", "endGap", "fast", "slow", "unanchS", "maxSpan", "gaps", "repeats", "ms"];
const table = rows.map((r) => [r.id, r.status, ...r.cols]);
const widths = head.map((h, k) => Math.max(h.length, ...table.map((t) => (t[k] ?? "").length)));
const line = (cells: string[]): string => cells.map((x, k) => (k < 2 ? x.padEnd(widths[k]!) : x.padStart(widths[k]!))).join("  ");
console.log(line(head));
for (const r of rows) {
  console.log(line([r.id, r.status, ...r.cols]));
  for (const n of r.notes) console.log(`    - ${n}`);
}
const mms = rows.filter((r) => r.status === "MMS").length;
console.log(
  `\n${rows.length} file(s): ${rows.length - failed} aligned${dryRun ? " (dry run, nothing written)" : ""}, ${failed} error(s), ${mms} need the audio-alignment (MMS) pass`,
);
if (failed) process.exit(1);
