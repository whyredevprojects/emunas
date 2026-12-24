// Time the Tanya classes to the lines of the text: writes packages/app-data/tanya-timings.json.
//
//   npm run tanya:timings -- --text <seforim_offline checkout>
//   python3 scripts/tanya-timings-audio.py        (then corrects the start times against the audio)
//
// The line ids are seforim_offline's, which never change. The output holds ids and times only,
// never words of a transcript. See docs/tanya-timings.md.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { CompactTranscript } from "../src/types.js";
import { matchLine, soundsOfText, speechOf } from "./lib/line-match.js";
import { SHIURIM_DIR } from "./lib/manifest.js";
import type { PilotMeta } from "./lib/pilot.js";
import { TRANSCRIPTS_DIR } from "./lib/transcripts.js";

const OUT = "packages/app-data/tanya-timings.json";
const PARTS = ["part-i-likkutei-amarim-compilers-foreword", "part-i-likkutei-amarim"];

/** Chance matches of unrelated chapters reach the thirties; hand-checked matches from 36 up were right. */
const MIN_SCORE = 36;
/** A chapter other than the catalog's counts as learned when its clear matches add up to this. */
const CLEAR_SCORE = 45;
const CHAPTER_SCORE = 150;
/** A class that reads fewer lines has nothing to follow: the mark would rest on one line for most of it. */
const MIN_LINES = 5;
/** Matches of a line within this many seconds of each other are one reading. */
const SAME_READING_SEC = 5;

interface Line { id: string; chapter: number; sounds: string }
interface Reading { line: Line; start: number; end: number; score: number; from: number }

/** Chapter numbers in a catalog perek such as `ב`, `ו-ז`, `י"ז וי"ח`; 0 for the foreword. */
export function perekNumbers(perek: string | null): number[] {
  if (!perek) return [];
  if (perek === "הקדמה") return [0];
  const value: Readonly<Record<string, number>> = { א: 1, ב: 2, ג: 3, ד: 4, ה: 5, ו: 6, ז: 7, ח: 8, ט: 9, י: 10, כ: 20, ל: 30, מ: 40, נ: 50 };
  return perek.split(/[\s\-־–]+/).map((p) => {
    const letters = p.replace(/[^א-ת]/g, "").replace(/^ו(?=.)/, "");
    return [...letters].reduce((n, c) => n + (value[c] ?? 0), 0);
  });
}

function readLines(textDir: string): Line[] {
  return PARTS.flatMap((part, p) => {
    const file = JSON.parse(readFileSync(join(textDir, "lib/books/tanya", `${part}.json`), "utf8")) as {
      sections: { number: number; lines: { id: string; text: string }[] }[];
    };
    return file.sections.flatMap((s) =>
      s.lines.map((l) => ({ id: l.id, chapter: p === 0 ? 0 : s.number, sounds: soundsOfText(l.text) })),
    );
  });
}

function readingsOf(transcript: CompactTranscript, perek: string | null, lines: readonly Line[]): Reading[] {
  const speech = speechOf(transcript.segments);
  const named = perekNumbers(perek);
  // Where the catalog is wrong it is by a chapter, so only the neighbours are tried.
  const near = named.length === 0 ? lines : lines.filter((l) => named.some((c) => Math.abs(c - l.chapter) <= 2));
  const all = near.flatMap((line) =>
    matchLine(line.sounds, speech.sounds, MIN_SCORE).map((m) => ({
      line, score: m.score, from: m.from, start: speech.times[m.start]!, end: speech.times[m.end - 1]!,
    })),
  );
  const clear = new Map<number, number>();
  for (const r of all) if (r.score >= CLEAR_SCORE) clear.set(r.line.chapter, (clear.get(r.line.chapter) ?? 0) + r.score);
  const learned = new Set([...clear].filter(([c, s]) => s >= CHAPTER_SCORE || named.includes(c)).map(([c]) => c));

  // The same words can be in two lines: the better match has the moment.
  const kept: Reading[] = [];
  for (const r of all.filter((x) => learned.has(x.line.chapter)).sort((a, b) => b.score - a.score)) {
    if (kept.every((k) => r.end <= k.start + 0.5 || r.start >= k.end - 0.5)) kept.push(r);
  }
  kept.sort((a, b) => a.start - b.start);
  const merged: Reading[] = [];
  for (const r of kept) {
    const last = merged.at(-1);
    if (last && last.line === r.line && r.from >= last.from && r.start - last.end <= SAME_READING_SEC) {
      last.end = Math.max(last.end, r.end);
      last.score = Math.max(last.score, r.score);
    } else merged.push({ ...r });
  }
  return merged;
}

const round = (n: number) => Math.round(n * 100) / 100;

function main(): void {
  const { values } = parseArgs({ options: { text: { type: "string" } } });
  if (!values.text || !existsSync(join(values.text, "lib/books/tanya"))) {
    console.error("usage: npm run tanya:timings -- --text <seforim_offline checkout>");
    process.exit(2);
  }
  const lines = readLines(values.text);
  const classes = [];
  let short = 0;
  for (const id of readdirSync(SHIURIM_DIR).filter((d) => /-tanya-/.test(d)).sort()) {
    const meta = JSON.parse(readFileSync(join(SHIURIM_DIR, id, "meta.json"), "utf8")) as PilotMeta;
    if (meta.recordings.length !== 1) throw new Error(`${id}: expected one recording`);
    const recordingId = meta.recordings[0]!.recording.id;
    const transcript = JSON.parse(readFileSync(join(TRANSCRIPTS_DIR, `${recordingId}.json`), "utf8")) as CompactTranscript;
    const readings = readingsOf(transcript, meta.shiur.perek, lines);
    if (new Set(readings.map((r) => r.line.id)).size < MIN_LINES) {
      short++;
      continue;
    }
    classes.push({
      id,
      lines: readings.map((r) => ({
        line: r.line.id,
        chapter: r.line.chapter,
        start: round(r.start),
        end: round(r.end),
        // Playing from a line should start where its beginning is read, not in its middle.
        confidence: r.from <= 8 ? 1 : 0.5,
        // For the audio step: which words of the line it opens with, as an offset into its sounds.
        from: r.from,
      })),
    });
    console.log(`${id}: chapters ${[...new Set(readings.map((r) => r.line.chapter))].join(", ")}; ${readings.length} readings`);
  }
  writeFileSync(OUT, `{"version":1,"classes":[\n${classes.map((c) => JSON.stringify(c)).join(",\n")}\n]}\n`);
  console.log(`${classes.length} classes timed; ${short} read fewer than ${MIN_LINES} lines`);
}

if (process.argv[1]?.endsWith("tanya-timings.ts")) main();
