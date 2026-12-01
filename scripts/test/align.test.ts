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
import { alignSofer, displayTokens, normWord, runChecks, soferGaps, soferRepeats, type RefWord, type SoferRaw, type TimedWord } from "../lib/align.js";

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

test("needsAudioAlignment follows unanchored time, not text agreement", () => {
  const segs = [{ start: 0, end: 8, text: "a b c d e f g h i j", anchorShare: 1 }];
  assert.equal(runChecks(segs, 1000, [[100, 140]], 0).needsAudioAlignment, false); // 4%, 40 s
  assert.equal(runChecks(segs, 1000, [[100, 140], [500, 515]], 0).needsAudioAlignment, true); // 5.5%
  assert.equal(runChecks(segs, 10000, [[100, 161]], 0).needsAudioAlignment, true); // one span > 60 s
});

test("end-gap warning says whether the last segment ends before or after the duration", () => {
  const seg = [{ start: 0, end: 8, text: "a b c d e f g h", anchorShare: 1 }];
  assert.ok(runChecks(seg, 30, [], 0).warnings.includes("last segment ends 22 s before the duration"));
  const over = runChecks([{ ...seg[0]!, start: 40, end: 48 }], 30, [], 0);
  assert.ok(over.warnings.includes("last segment ends 18 s after the duration"));
  assert.ok(!runChecks(seg, 15, [], 0).warnings.some((x) => x.startsWith("last segment ends")));
});

test("speech-rate check: fast segments and long slow stretches only", () => {
  const w = (n: number): string => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
  const slow = [0, 12, 24, 36].map((t) => ({ start: t, end: t + 10, text: w(3), anchorShare: 1 })); // 0.3 w/s for 46 s
  const c = runChecks([...slow, { start: 50, end: 52, text: w(12), anchorShare: 1 }, { start: 60, end: 70, text: w(10), anchorShare: 1 }], 70, [], 0);
  assert.equal(c.fastSegments, 1);
  assert.deepEqual(c.slowStretches, [[0, 46]]);
  const ok = runChecks([{ start: 0, end: 10, text: w(8), anchorShare: 1 }], 10, [], 0); // 0.8 w/s: slow but normal
  assert.equal(ok.fastSegments + ok.slowStretches.length, 0);
});

// Distinct pseudo-words, so the alignment has nothing to confuse.
const vocab = (n: number, tag: string): string[] => Array.from({ length: n }, (_, i) => `${tag}${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}word`);

test("soferGaps: unmatched Whisper runs of >= 5 s and >= 8 words; unreliable segments excluded", () => {
  const ref = (n: number, t0: number, step: number, timed = true): RefWord[] =>
    Array.from({ length: n }, (_, i) => ({ key: `k${t0}-${i}`, start: t0 + i * step, end: t0 + i * step + step * 0.8, timed }));
  const words = [...ref(10, 0, 0.5), ...ref(12, 5, 0.5), ...ref(20, 11, 0.1), ...ref(6, 13, 1), ...ref(10, 19, 0.5, false), ...ref(4, 24, 0.5)];
  const matched = words.map((_, i) => i < 10);
  // 12 words over 5.9 s: a gap. The 20 fast words (1.9 s) and 6 slow words join it only while contiguous:
  // 12 + 20 + 6 = 38 words, 5 -> 18.8 s. The untimed run ends it; the last 4 words are too few.
  assert.deepEqual(soferGaps(words, matched), [[5, 18.8, 38]]);
  // Short: 8 words over 4 s, or 7 words over 7 s.
  assert.deepEqual(soferGaps(ref(8, 0, 0.5), Array(8).fill(false)), []);
  assert.deepEqual(soferGaps(ref(7, 0, 1), Array(7).fill(false)), []);
  // A matched word splits a run.
  const r = ref(20, 0, 0.6);
  assert.deepEqual(soferGaps(r, r.map((_, i) => i === 10)), [[0, 5.9, 10], [6.6, 11.9, 9]]);
});

test("soferRepeats: 1-8 word phrases repeated 3+ times in a row", () => {
  const timed = (text: string): TimedWord[] => text.split(" ").map((t, i) => ({ text: t, start: i, end: i + 0.8, anchored: false }));
  assert.deepEqual(soferRepeats(timed("x y א מכה נגד א מאמר, א מכה נגד א מאמר א מכּה נגד א מאמר. א מכה נגד א מאמר z")), [
    [2, 21.8, "א מכה נגד א מאמר", 4],
  ]);
  assert.deepEqual(soferRepeats(timed("a b c a b c d")), []); // twice only
  assert.deepEqual(soferRepeats(timed("a b a b a b a b a b a b")), [[0, 11.8, "a b", 6]]); // 2-word phrase
  assert.deepEqual(soferRepeats(timed("x und und und y")), [[1, 3.8, "und", 3]]); // 1 word, 3 times
  assert.deepEqual(soferRepeats(timed("x und und y")), []); // twice only
  assert.deepEqual(soferRepeats(timed("q a b c d a b c d a b c d")), [[1, 12.8, "a b c d", 3]]);
});

test("alignSofer reports a Sofer gap and a Sofer repeat as warnings, ignoring a Whisper hallucination", () => {
  const all = vocab(240, "w");
  // Whisper: 60 segments of 4 words, 2 s each, plus one 40 s hallucination segment at the end.
  const wsegs: [number, number, string][] = [];
  for (let s = 0; s < 60; s++) wsegs.push([s * 2, s * 2 + 2, all.slice(s * 4, s * 4 + 4).join(" ")]);
  wsegs.push([120, 160, vocab(60, "h").join(" ")]);
  // Sofer drops segments 20-24 (10 s, 20 words) and loops one phrase 4 times after segment 40.
  const sofer = [...all.slice(0, 80), ...all.slice(100, 164), ...Array(4).fill("p q r s").flatMap((x: string) => x.split(" ")), ...all.slice(164)];
  const raw: SoferRaw = { text: sofer.join(" "), info: { model: "v1", status: "COMPLETED", created_at: "2026-12-01T00:00:00Z" } };
  const whisper: CompactTranscript = { recordingId: "x", key: "x.mp3", duration: 160, model: "w", mode: null, transcribedAt: null, language: "en", segments: wsegs };
  const res = alignSofer(raw, whisper);
  const c = res.transcript.alignment!.checks;
  assert.ok(res.ok);
  assert.deepEqual(c.soferGaps, [[40, 50, 20]]);
  assert.equal(c.soferRepeats.length, 1);
  assert.deepEqual(c.soferRepeats[0]!.slice(2), ["p q r s", 4]);
  assert.ok(c.soferRepeats[0]![0] >= 82 && c.soferRepeats[0]![1] <= 84, JSON.stringify(c.soferRepeats));
  assert.equal(c.warnings.filter((w) => w.startsWith("Sofer gap")).length, 1);
  assert.equal(c.warnings.filter((w) => w.startsWith("Sofer repeat")).length, 1);
});

test("alignSofer applies owner-verified corrections near the given time, and fails loudly otherwise", () => {
  const all = vocab(240, "w");
  const wsegs: [number, number, string][] = [];
  for (let s = 0; s < 60; s++) wsegs.push([s * 2, s * 2 + 2, all.slice(s * 4, s * 4 + 4).join(" ")]);
  const whisper: CompactTranscript = { recordingId: "x", key: "x.mp3", duration: 120, model: "w", mode: null, transcribedAt: null, language: "yi", segments: wsegs };
  // "rambam" is said at about 5 s and at about 100 s; only the one at 100 s is wrong.
  const sofer = [...all.slice(0, 10), "rambam", ...all.slice(10, 200), "rambam", "brengt", ...all.slice(200)];
  const raw: SoferRaw = { text: sofer.join(" "), info: { model: "v1", status: "COMPLETED", created_at: "2026-12-01T00:00:00Z" } };
  const fix = { recordingId: "x", find: "rambam", replace: "magen avraham", near: 100, note: "owner" };

  const plain = alignSofer(raw, whisper);
  assert.equal(plain.transcript.alignment!.corrections, undefined);

  const res = alignSofer(raw, whisper, [fix]);
  assert.ok(res.ok);
  const text = res.transcript.segments.map((x) => x[2]).join(" ");
  assert.equal(text.split("rambam").length - 1, 1, "the early rambam is kept");
  assert.ok(text.includes("magen avraham brengt"));
  assert.ok(text.indexOf("rambam") < text.indexOf("magen avraham"));
  const applied = res.transcript.alignment!.corrections!;
  assert.equal(applied.length, 1);
  assert.deepEqual({ ...applied[0]!, at: undefined }, { find: "rambam", replace: "magen avraham", near: 100, at: undefined, note: "owner" });
  assert.ok(Math.abs(applied[0]!.at - 100) < 3, `at ${applied[0]!.at}`);
  // Everything else is as without the correction.
  assert.equal(res.transcript.segments.length, plain.transcript.segments.length);
  assert.equal(text.replace("magen avraham", "rambam"), plain.transcript.segments.map((x) => x[2]).join(" "));
  assert.equal(raw.text, sofer.join(" "), "the raw text is not modified");

  assert.throws(() => alignSofer(raw, whisper, [{ ...fix, near: 50 }]), /matches 0 time\(s\)/);
  assert.throws(() => alignSofer(raw, whisper, [{ ...fix, find: "word", near: 60 }]), /matches \d+ time\(s\) within ±20 s \(must be exactly 1\)/);
  assert.equal(alignSofer(raw, whisper, [{ ...fix, near: 15 }]).transcript.alignment!.corrections![0]!.find, "rambam"); // the one at 5 s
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
      `  ${f.id} (${f.lang}, ${(orig.duration / 60).toFixed(0)} min, ${res.words.length} words, ${orig.segments.length} -> ${tr.segments.length} segments, median ${q(segLen, 0.5).toFixed(1)} s, p90 ${q(segLen, 0.9).toFixed(1)} s, max ${q(segLen, 1).toFixed(1)} s): ` +
        `seg-start error median ${q(segErr, 0.5).toFixed(2)} s, p95 ${q(segErr, 0.95).toFixed(2)} s, max ${q(segErr, 1).toFixed(1)} s; ` +
        `word error median ${q(wordErr, 0.5).toFixed(2)} s, p95 ${q(wordErr, 0.95).toFixed(2)} s; ` +
        `60 s gap: ${gapErr.length} segs, median ${q(gapErr, 0.5).toFixed(1)} s; ` +
        `anchoredShare ${al.anchoredShare}; spans ${JSON.stringify(al.unanchoredSpans)}; MMS ${al.checks.needsAudioAlignment}; ` +
        `warnings ${al.checks.warnings.length}; ${ms.toFixed(0)} ms`,
    );
    for (const w of al.checks.warnings) console.log(`    - ${w}`);

    assert.deepEqual(al.checks.errors, []);
    assert.equal(tr.mode, "text-anchored");
    assert.ok(al.anchoredShare >= 0.85, `anchoredShare ${al.anchoredShare}`);
    assert.ok(q(segLen, 0.5) >= 3 && q(segLen, 0.5) <= 10, `median segment ${q(segLen, 0.5)} s`);
    assert.ok(q(segLen, 1) <= 15, `longest segment ${q(segLen, 1)} s`);
    assert.ok(q(segErr, 0.5) < 1, `median seg-start error ${q(segErr, 0.5)}`);
    assert.ok(q(segErr, 0.95) < 5, `p95 seg-start error ${q(segErr, 0.95)}`);
    assert.ok(
      al.unanchoredSpans.some(([s, e]) => s < syn.gap[1] && e > syn.gap[0]),
      "the 60 s stretch is reported as unanchored",
    );
  });
}
