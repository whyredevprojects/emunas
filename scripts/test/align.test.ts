// Tests for scripts/lib/align.ts without Sofer data:  npx tsx --test scripts/test/align.test.ts
//
// Synthetic Sofer responses are built at test time from real Whisper transcripts in data/transcripts:
// timings dropped, 5% of words deleted, spellings changed (nikud, final letters, ligatures), sentence
// punctuation added, a ~60 s stretch whose Whisper text is replaced by one long repetition-loop
// segment (so Sofer has 60 s of text with no Whisper counterpart), and one Whisper segment removed.
// The aligned segment starts are compared with the true Whisper times.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { CompactTranscript } from "../../src/types.js";
import { alignSofer, displayTokens, normWord, type SoferRaw } from "../lib/align.js";

const TR_DIR = "data/transcripts";
const FILES = [
  { id: "y-current-ey-bachurim-5769-32-nasoi", lang: "yi" },
  { id: "y-parsha-sefer-shemois-08-03-tetzaveh", lang: "yi" },
  { id: "y-sets-teffilah-21-a-tefilah", lang: "yi" },
  { id: "e-english-sets-emunah-english-01-emunah-english", lang: "en" },
];

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TO_FINAL: Record<string, string> = { "כ": "ך", "מ": "ם", "נ": "ן", "פ": "ף", "צ": "ץ" };
const FROM_FINAL: Record<string, string> = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };

function respell(w: string, r: () => number): string {
  const x = r();
  if (x < 0.35 && w.includes("א")) return w.replace("א", r() < 0.5 ? "אַ" : "אָ");
  if (x < 0.6) {
    const last = w.slice(-1);
    if (TO_FINAL[last]) return w.slice(0, -1) + TO_FINAL[last];
    if (FROM_FINAL[last]) return w.slice(0, -1) + FROM_FINAL[last];
  }
  if (x < 0.8 && /וו|יי/.test(w)) return w.replace("וו", "װ").replace("יי", "ײ");
  if (w.length > 3 && /\p{L}/u.test(w)) return w.slice(0, 1) + "ִ" + w.slice(1); // a nikud mark
  return w;
}

interface Synthetic {
  raw: SoferRaw;
  whisper: CompactTranscript;
  /** True start time of each Sofer display token. */
  truth: number[];
  /** True [start, end] of the stretch with no Whisper counterpart. */
  gap: [number, number];
}

export function synthesize(orig: CompactTranscript, seed = 1): Synthetic {
  const r = rng(seed);
  const segs = orig.segments;
  // ~60 s window from 40% of the way in, and one removed segment at ~70%.
  let w0 = Math.floor(segs.length * 0.4);
  while (w0 < segs.length && segs[w0]![1] - segs[w0]![0] > 15) w0++;
  let w1 = w0;
  while (w1 < segs.length - 1 && segs[w1]![1] - segs[w0]![0] < 60) w1++;
  let rm = Math.floor(segs.length * 0.7);
  while (rm < segs.length - 1 && (displayTokens(segs[rm]![2]).length < 4 || (rm >= w0 && rm <= w1))) rm++;

  const tokens: string[] = [];
  const truth: number[] = [];
  segs.forEach(([s, e, text]) => {
    const toks = displayTokens(text);
    const total = toks.reduce((a, t) => a + t.length + 1, 0) - 1;
    let pos = 0;
    toks.forEach((t, k) => {
      const start = s + ((e - s) * pos) / Math.max(1, total);
      pos += t.length + 1;
      if (r() < 0.05) return; // deleted word
      let w = orig.language === "yi" && r() < 0.25 ? respell(t, r) : t;
      if (k === toks.length - 1) {
        const p = r();
        if (!/[.,?!]$/.test(w)) w += p < 0.4 ? "." : p < 0.6 ? "," : "";
      }
      tokens.push(w);
      truth.push(start);
    });
  });

  const loop = orig.language === "yi" ? "און" : "and";
  const wsegs: [number, number, string][] = [];
  segs.forEach((sg, i) => {
    if (i === rm) return;
    if (i === w0) wsegs.push([sg[0], segs[w1]![1], Array(30).fill(loop).join(" ")]);
    if (i >= w0 && i <= w1) return;
    wsegs.push(sg);
  });
  return {
    raw: { text: tokens.join(" "), info: { id: "synthetic", status: "COMPLETED", model: "v1", created_at: "2026-12-01T00:00:00Z" } },
    whisper: { ...orig, segments: wsegs },
    truth,
    gap: [segs[w0]![0], segs[w1]![1]],
  };
}

const q = (xs: number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))]! : NaN;
};

test("normWord folds nikud, finals, ligatures, punctuation and case", () => {
  assert.equal(normWord("אַז"), normWord("אז"));
  assert.equal(normWord("דאָס,"), "דאס");
  assert.equal(normWord("וועלן"), normWord("װעלן"));
  assert.equal(normWord("ײַנגל"), normWord("יינגל"));
  assert.equal(normWord("שלום"), normWord("שלומ"));
  assert.equal(normWord("רש\"י"), normWord("רש״י"));
  assert.equal(normWord("בְּרֵאשִׁית֙"), "בראשית");
  assert.equal(normWord("Hello!"), "hello");
});

test("Sofer word timestamps are used directly when they cover the text", () => {
  const words = "one two three four five six seven eight nine ten. eleven twelve".split(" ");
  const timestamps = words.map((w, i) => ({ word: w.replace(".", ""), start: i * 1.5, end: i * 1.5 + 1 }));
  const raw: SoferRaw = { text: words.join(" "), timestamps, info: { model: "v1", status: "COMPLETED", created_at: "2026-12-01T00:00:00Z" } };
  const whisper: CompactTranscript = { recordingId: "x", key: "x.mp3", duration: 20, model: "w", mode: null, transcribedAt: null, language: "en", segments: [] };
  const res = alignSofer(raw, whisper);
  assert.equal(res.transcript.mode, "sofer-timestamps");
  assert.equal(res.transcript.model, "sofer.ai/v1");
  assert.equal(res.transcript.alignment!.anchoredShare, 1);
  assert.equal(res.transcript.segments[0]![0], 0);
  assert.ok(res.ok);
});

for (const f of FILES) {
  const path = join(TR_DIR, `${f.id}.json`);
  test(`synthetic Sofer alignment: ${f.id}`, { skip: !existsSync(path) && `${path} missing` }, () => {
    const orig = JSON.parse(readFileSync(path, "utf8")) as CompactTranscript;
    const syn = synthesize(orig);
    const t0 = performance.now();
    const res = alignSofer(syn.raw, syn.whisper);
    const ms = performance.now() - t0;
    const tr = res.transcript;
    const al = tr.alignment!;

    // Segment-start error: each segment's first token against its true time.
    const segErr: number[] = [];
    const gapErr: number[] = [];
    let tok = 0;
    for (const [start, , text] of tr.segments) {
      const e = Math.abs(start - syn.truth[tok]!);
      segErr.push(e);
      if (syn.truth[tok]! >= syn.gap[0] && syn.truth[tok]! <= syn.gap[1]) gapErr.push(e);
      tok += text.split(" ").length;
    }
    assert.equal(tok, syn.truth.length, "segments cover every token once");
    const wordErr = res.words.map((w, i) => Math.abs(w.start - syn.truth[i]!));
    const segLen = tr.segments.map(([s, e]) => e - s);

    console.log(
      `  ${f.id} (${f.lang}, ${(orig.duration / 60).toFixed(0)} min, ${res.words.length} words, ${orig.segments.length} -> ${tr.segments.length} segments, median ${q(segLen, 0.5).toFixed(1)} s): ` +
        `seg-start error median ${q(segErr, 0.5).toFixed(2)} s, p95 ${q(segErr, 0.95).toFixed(2)} s, max ${q(segErr, 1).toFixed(1)} s; ` +
        `word error median ${q(wordErr, 0.5).toFixed(2)} s, p95 ${q(wordErr, 0.95).toFixed(2)} s; ` +
        `60 s gap: ${gapErr.length} segs, median ${q(gapErr, 0.5).toFixed(1)} s; ` +
        `anchoredShare ${al.anchoredShare}; spans ${JSON.stringify(al.unanchoredSpans)}; ` +
        `warnings ${al.checks.warnings.length}; ${ms.toFixed(0)} ms`,
    );
    for (const w of al.checks.warnings) console.log(`    - ${w}`);

    assert.deepEqual(al.checks.errors, []);
    assert.equal(tr.mode, "text-anchored");
    assert.ok(al.anchoredShare >= 0.85, `anchoredShare ${al.anchoredShare}`);
    assert.ok(q(segErr, 0.5) < 1, `median seg-start error ${q(segErr, 0.5)}`);
    assert.ok(q(segErr, 0.95) < 5, `p95 seg-start error ${q(segErr, 0.95)}`);
    assert.ok(
      al.unanchoredSpans.some(([s, e]) => s < syn.gap[1] && e > syn.gap[0]),
      "the 60 s stretch is reported as unanchored",
    );
  });
}
