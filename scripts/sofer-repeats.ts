// Tally Sofer.ai's back-to-back repeats over every Sofer transcript, so the owner can decide how to
// show them once more of the catalog is transcribed. A phrase looped 3+ times in a row usually means
// the sound was too poor to make out (Sofer.ai fills the stretch with what it last heard); at 5+ it
// almost always does. Nothing acts on this yet: it is tracking only.
//
//   npm run sofer:repeats            # writes data/sofer/repeats-report.json and prints the summary
//
// Reads alignment.checks.soferRepeats from data/transcripts/<id>.json (written by sofer:align).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CompactTranscript } from "../src/types.js";

const ROOT = join(import.meta.dirname, "..");
const DIR = join(ROOT, "data/transcripts");
const OUT = join(ROOT, "data/sofer/repeats-report.json");

interface RepeatRow {
  recordingId: string;
  start: number;
  end: number;
  words: number;
  count: number;
  phrase: string;
}

const rows: RepeatRow[] = [];
let recordings = 0;
let seconds = 0;
const withRepeats = new Set<string>();
for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
  const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as CompactTranscript;
  if (!t.model.startsWith("sofer.ai/")) continue;
  recordings++;
  seconds += t.duration;
  for (const [start, end, phrase, count] of t.alignment?.checks.soferRepeats ?? []) {
    rows.push({ recordingId: t.recordingId, start, end, words: phrase.split(/\s+/).filter(Boolean).length, count, phrase });
    withRepeats.add(t.recordingId);
  }
}
rows.sort((a, b) => b.count - a.count || a.recordingId.localeCompare(b.recordingId) || a.start - b.start);

const atLeast = (n: number) => rows.filter((r) => r.count >= n).length;
const recsAtLeast = (n: number) => new Set(rows.filter((r) => r.count >= n).map((r) => r.recordingId)).size;
const summary = {
  recordings,
  hours: Math.round((seconds / 3600) * 100) / 100,
  repeats: { "3+": atLeast(3), "4+": atLeast(4), "5+": atLeast(5) },
  recordingsWithRepeats: { "3+": recsAtLeast(3), "4+": recsAtLeast(4), "5+": recsAtLeast(5) },
};
writeFileSync(OUT, `${JSON.stringify({ summary, rows }, null, 1)}\n`);

console.log(`Sofer transcripts: ${summary.recordings} recordings, ${summary.hours} h`);
console.log(`back-to-back repeats  3+: ${summary.repeats["3+"]} (in ${summary.recordingsWithRepeats["3+"]} recordings)`);
console.log(`                      4+: ${summary.repeats["4+"]} (in ${summary.recordingsWithRepeats["4+"]} recordings)`);
console.log(`                      5+: ${summary.repeats["5+"]} (in ${summary.recordingsWithRepeats["5+"]} recordings)`);
for (const r of rows.slice(0, 20)) {
  const mm = `${Math.floor(r.start / 60)}:${String(Math.floor(r.start % 60)).padStart(2, "0")}`;
  console.log(`  x${r.count}  ${r.words}w  ${r.recordingId} ${mm}`);
}
console.log(`wrote ${OUT}`);
