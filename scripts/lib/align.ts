// Sofer.ai text -> timed compact transcript (scripts/align-sofer.ts).
//
// Sofer returns text only for Yiddish (word timestamps only on the private beta and maybe for
// English). The pipeline needs segment timings of about 1 s accuracy, so the Sofer words are
// aligned to the existing Whisper transcript of the same recording and take their times from it:
//
//   1. Normalize words on both sides (nikud/cantillation, punctuation, geresh/gershayim, final
//      letters, Yiddish ligatures, Latin case).
//   2. Align the two word sequences patience-diff style: words unique in both halves of a range
//      (confirmed by a fuzzy-matching neighbour, then LIS for order) split the range; small
//      ranges get a fuzzy Needleman-Wunsch DP (character edit-distance ratio). Linear in practice
//      for 15k-word shiurim, never a full O(n*m) table.
//   3. A matched Sofer word takes the time of its Whisper word (character share inside the
//      Whisper segment). Whisper segments longer than 30 s or flagged by noise.ts give no times.
//      Anchor times are made monotonic (longest non-decreasing run), and unmatched words are
//      spread between anchors by character share.
//   4. Words are grouped into ~4-10 s segments (15 s at most to reach a sentence end), cut at
//      sentence punctuation, else at the largest pause; a pause of 1.5 s always cuts.
//
// When Sofer supplied word timestamps that cover the text, the same machinery runs against them
// instead of Whisper (mode "sofer-timestamps").
import type { CompactTranscript, TranscriptAlignment } from "../../src/types.js";
import { detectNoise } from "./noise.js";

// ---------------------------------------------------------------- Sofer raw response

export interface SoferTimestamp {
  word: string;
  start: number;
  end: number;
  timing_kind?: string | null;
}

/** GET /v1/transcriptions/{id} response (docs.sofer.ai), as stored in data/sofer/raw/<recordingId>.json. */
export interface SoferRaw {
  text: string;
  timestamps?: SoferTimestamp[] | null;
  word_timing_status?: string | null;
  info?: {
    id?: string;
    status?: string;
    model?: string | null;
    created_at?: string;
    completed_at?: string | null;
    duration?: string | number | null;
    primary_language?: string | null;
  };
  /** Completion time, if the fetcher recorded one (the API has no completed_at field). */
  completedAt?: string | null;
  completed_at?: string | null;
  fetchedAt?: string | null;
}

export function soferCompletedAt(raw: SoferRaw): string | null {
  return raw.completedAt ?? raw.completed_at ?? raw.info?.completed_at ?? raw.fetchedAt ?? raw.info?.created_at ?? null;
}

// ---------------------------------------------------------------- tuning

export const ALIGN_RULES = {
  /** Whisper segments at least this long give no anchor times. */
  maxAnchorSegSec: 30,
  /** DP is used directly for ranges up to this many cells. */
  dpMaxCells: 600_000,
  /** Segment target length; a segment runs past segMaxSec (up to segHardMaxSec) only to reach a sentence end. */
  segMinSec: 4,
  segMaxSec: 10,
  segHardMaxSec: 15,
  /** A pause at least this long between words always ends a segment. */
  forceCutGapSec: 1.5,
  /** Checks. */
  checkMaxSegSec: 30,
  checkEndGapSec: 10,
  /** Segments faster than this are flagged; slow speech is normal for the Mashgiach. */
  rateMax: 5,
  /** Stretches of consecutive segments slower than slowRate for longer than slowStretchSec are flagged. */
  slowRate: 0.5,
  slowStretchSec: 30,
  /** needsAudioAlignment: unanchored time over this share of the duration, or one span over maxSpanSec. */
  maxUnanchoredShare: 0.05,
  maxSpanSec: 60,
  /** Sofer word timestamps are used when they cover and align this share of the words. */
  timestampsMinShare: 0.85,
  /** Unanchored runs reported in unanchoredSpans. */
  spanMinWords: 8,
  spanMergeSec: 5,
  spanMinSec: 10,
  /** soferGaps: runs of unmatched reliable Whisper words at least this long and this many words. */
  gapMinSec: 5,
  gapMinWords: 8,
  /** soferRepeats: a phrase of this many normalized words repeated at least repeatMinCount times in a row. */
  repeatMinWords: 1,
  repeatMaxWords: 8,
  repeatMinCount: 3,
} as const;

// ---------------------------------------------------------------- normalization

const FINALS: Record<string, string> = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };

/** Comparison key of one word ("" for punctuation-only tokens). */
export function normWord(w: string): string {
  return w
    .normalize("NFKD") // precomposed אַ אָ פּ ײַ ... -> base letter + mark
    .replace(/\p{M}/gu, "") // nikud, cantillation, komets/pasekh, rafe, dagesh
    .replace(/װ/g, "וו")
    .replace(/ױ/g, "וי")
    .replace(/ײ/g, "יי")
    .replace(/[ךםןףץ]/g, (c) => FINALS[c] ?? c)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, ""); // punctuation, maqaf, geresh ׳, gershayim ״, quotes
}

/** Display tokens of a text: HTML tags (Sofer's <i> transliteration) removed, split on whitespace. */
export function displayTokens(text: string): string[] {
  return text
    .replace(/<[^>]*>/g, "")
    .split(/[\s־]+/u) // whitespace and maqaf (בית־המדרש -> two words, as Whisper writes it)
    .filter((t) => t.length > 0);
}

// ---------------------------------------------------------------- fuzzy word similarity

function lev(a: string, b: string): number {
  if (a === b) return 0;
  const n = a.length;
  const m = b.length;
  if (!n) return m;
  if (!m) return n;
  let prev = new Array<number>(m + 1);
  let cur = new Array<number>(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= m; j++) {
      const c = ca === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + c);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[m]!;
}

/** Similarity in [0,1] when the words count as a fuzzy match, else 0. */
function matchSim(a: string, b: string): number {
  if (a === b) return 1;
  const short = Math.min(a.length, b.length);
  if (short <= 2) return 0;
  const s = 1 - lev(a, b) / Math.max(a.length, b.length);
  const thr = short <= 4 ? 0.74 : 0.62;
  return s >= thr ? s : 0;
}

class Vocab {
  readonly words: string[] = [];
  private readonly ids = new Map<string, number>();
  private readonly cache = new Map<number, number>();
  id(w: string): number {
    let i = this.ids.get(w);
    if (i === undefined) {
      i = this.words.length;
      this.words.push(w);
      this.ids.set(w, i);
    }
    return i;
  }
  sim(a: number, b: number): number {
    if (a === b) return 1;
    const k = a < b ? a * 1_000_003 + b : b * 1_000_003 + a;
    let s = this.cache.get(k);
    if (s === undefined) {
      s = matchSim(this.words[a]!, this.words[b]!);
      this.cache.set(k, s);
    }
    return s;
  }
}

// ---------------------------------------------------------------- sequence alignment

/** Longest strictly increasing subsequence of `vals` (indices into vals). */
function lisIdx(vals: number[], nonDecreasing = false): number[] {
  const tails: number[] = [];
  const prev = new Array<number>(vals.length).fill(-1);
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i]!;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const t = vals[tails[mid]!]!;
      if (nonDecreasing ? t <= v : t < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  }
  const out: number[] = [];
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prev[i]!) out.push(i);
  return out.reverse();
}

const S_GAP = -0.5;
const S_MISMATCH = -0.6;

/** Global fuzzy alignment of a[a0..a1) with b[b0..b1); pushes matched pairs. */
function dpAlign(a: number[], b: number[], a0: number, a1: number, b0: number, b1: number, V: Vocab, out: [number, number][]): void {
  const n = a1 - a0;
  const m = b1 - b0;
  const tb = new Uint8Array((n + 1) * (m + 1)); // 0 diag, 1 up (skip a), 2 left (skip b)
  let prev = new Float64Array(m + 1);
  let cur = new Float64Array(m + 1);
  for (let j = 0; j <= m; j++) {
    prev[j] = j * S_GAP;
    tb[j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    cur[0] = i * S_GAP;
    tb[i * (m + 1)] = 1;
    const ai = a[a0 + i - 1]!;
    for (let j = 1; j <= m; j++) {
      const s = V.sim(ai, b[b0 + j - 1]!);
      const d = prev[j - 1]! + (s > 0 ? 1 + s : S_MISMATCH);
      const u = prev[j]! + S_GAP;
      const l = cur[j - 1]! + S_GAP;
      let best = d;
      let dir = 0;
      if (u > best) {
        best = u;
        dir = 1;
      }
      if (l > best) {
        best = l;
        dir = 2;
      }
      cur[j] = best;
      tb[i * (m + 1) + j] = dir;
    }
    [prev, cur] = [cur, prev];
  }
  const pairs: [number, number][] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const dir = i === 0 ? 2 : j === 0 ? 1 : tb[i * (m + 1) + j]!;
    if (dir === 0) {
      if (V.sim(a[a0 + i - 1]!, b[b0 + j - 1]!) > 0) pairs.push([a0 + i - 1, b0 + j - 1]);
      i--;
      j--;
    } else if (dir === 1) i--;
    else j--;
  }
  for (let k = pairs.length - 1; k >= 0; k--) out.push(pairs[k]!);
}

/** Words unique within both ranges, confirmed by a fuzzy neighbour (or long), in increasing order on both sides. */
function uniqueAnchors(a: number[], b: number[], a0: number, a1: number, b0: number, b1: number, V: Vocab): [number, number][] {
  const ca = new Map<number, number>();
  const cb = new Map<number, number>();
  for (let i = a0; i < a1; i++) ca.set(a[i]!, ca.has(a[i]!) ? -1 : i);
  for (let j = b0; j < b1; j++) cb.set(b[j]!, cb.has(b[j]!) ? -1 : j);
  const cand: [number, number][] = [];
  for (const [w, i] of ca) {
    if (i < 0) continue;
    const j = cb.get(w);
    if (j === undefined || j < 0) continue;
    const long = V.words[w]!.length >= 6;
    const before = i > a0 && j > b0 && V.sim(a[i - 1]!, b[j - 1]!) > 0;
    const after = i + 1 < a1 && j + 1 < b1 && V.sim(a[i + 1]!, b[j + 1]!) > 0;
    if (long || before || after) cand.push([i, j]);
  }
  cand.sort((x, y) => x[0] - y[0]);
  return lisIdx(cand.map((c) => c[1])).map((k) => cand[k]!);
}

/** Align word-id sequences a and b; returns matched index pairs, increasing on both sides. */
export function alignSequences(a: number[], b: number[], V: Vocab): { pairs: [number, number][]; skippedCells: number } {
  const pairs: [number, number][] = [];
  let skippedCells = 0;
  const stack: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  // Ranges are pushed so that they are popped left to right, keeping `pairs` ordered.
  while (stack.length) {
    const [a0, a1, b0, b1] = stack.pop()!;
    if (a0 === -1) {
      pairs.push([a1, b1]);
      continue;
    }
    const n = a1 - a0;
    const m = b1 - b0;
    if (n === 0 || m === 0) continue;
    if (n * m <= ALIGN_RULES.dpMaxCells) {
      dpAlign(a, b, a0, a1, b0, b1, V, pairs);
      continue;
    }
    const anchors = uniqueAnchors(a, b, a0, a1, b0, b1, V);
    if (!anchors.length) {
      if (n * m <= ALIGN_RULES.dpMaxCells * 8) dpAlign(a, b, a0, a1, b0, b1, V, pairs);
      else skippedCells += n * m;
      continue;
    }
    const parts: ([number, number, number, number] | [number, number])[] = [];
    let pa = a0;
    let pb = b0;
    for (const [i, j] of anchors) {
      parts.push([pa, i, pb, j], [i, j]);
      pa = i + 1;
      pb = j + 1;
    }
    parts.push([pa, a1, pb, b1]);
    // Pushed in reverse so they pop left to right; anchors are markers with a0 = -1.
    for (let k = parts.length - 1; k >= 0; k--) {
      const p = parts[k]!;
      stack.push(p.length === 2 ? [-1, p[0], -1, p[1]] : p);
    }
  }
  return { pairs, skippedCells };
}

// ---------------------------------------------------------------- timing

export interface RefWord {
  key: string;
  start: number;
  end: number;
  /** False when the source segment is unreliable (too long or noise): matched, but gives no time. */
  timed: boolean;
}

/** Whisper words with times by character share inside their segment. */
export function whisperRefWords(segments: [number, number, string][]): RefWord[] {
  const noisy = new Set(detectNoise(segments.map(([start, end, text]) => ({ start, end, text }))).map((f) => f.idx));
  const out: RefWord[] = [];
  segments.forEach(([s, e, text], idx) => {
    const toks = displayTokens(text);
    const total = toks.reduce((a, t) => a + t.length + 1, 0) - 1;
    const timed = !noisy.has(idx) && e - s < ALIGN_RULES.maxAnchorSegSec && e >= s;
    let pos = 0;
    for (const t of toks) {
      const k = normWord(t);
      if (k) {
        const d = Math.max(0, e - s);
        out.push({ key: k, start: s + (d * pos) / Math.max(1, total), end: s + (d * (pos + t.length)) / Math.max(1, total), timed });
      }
      pos += t.length + 1;
    }
  });
  return out;
}

/** Sofer word timestamps as reference words. */
export function timestampRefWords(ts: SoferTimestamp[]): RefWord[] {
  const out: RefWord[] = [];
  for (const t of ts) {
    for (const tok of displayTokens(t.word)) {
      const k = normWord(tok);
      if (k && Number.isFinite(t.start) && Number.isFinite(t.end) && t.end >= t.start) out.push({ key: k, start: t.start, end: t.end, timed: true });
    }
  }
  return out;
}

export interface TimedWord {
  text: string;
  start: number;
  end: number;
  anchored: boolean;
}

export interface WordTiming {
  words: TimedWord[];
  /** Share of (non-punctuation) Sofer words that took a time from a reliable reference word. */
  anchoredShare: number;
  skippedCells: number;
  /** Per reference word: matched to some Sofer word by the sequence alignment. */
  refMatched: boolean[];
}

/** Time every Sofer display token against the reference words. */
export function timeWords(tokens: string[], ref: RefWord[], duration: number): WordTiming {
  const V = new Vocab();
  const keys = tokens.map(normWord);
  const aIdx: number[] = []; // token index of each alignable Sofer word
  const a: number[] = [];
  keys.forEach((k, i) => {
    if (k) {
      aIdx.push(i);
      a.push(V.id(k));
    }
  });
  const b = ref.map((r) => V.id(r.key));
  const { pairs, skippedCells } = alignSequences(a, b, V);

  // Timed anchors, made monotonic (longest non-decreasing run of start times).
  const timed = pairs.filter(([, j]) => ref[j]!.timed).map(([i, j]) => ({ tok: aIdx[i]!, start: ref[j]!.start, end: ref[j]!.end }));
  const keep = lisIdx(
    timed.map((t) => t.start),
    true,
  ).map((k) => timed[k]!);
  // Ends: never before start, never after the next anchor's start.
  for (let k = 0; k < keep.length; k++) {
    const t = keep[k]!;
    const next = keep[k + 1];
    if (next && t.end > next.start) t.end = Math.max(t.start, next.start);
  }

  const n = tokens.length;
  const words: TimedWord[] = tokens.map((text) => ({ text, start: NaN, end: NaN, anchored: false }));
  for (const t of keep) Object.assign(words[t.tok]!, { start: t.start, end: t.end, anchored: true });
  const w = (i: number): number => tokens[i]!.length + 1;

  // Global speaking rate (chars/s) over the anchored stretch, for runs with only one side bounded.
  let rate = 14;
  if (keep.length >= 2) {
    const f = keep[0]!;
    const l = keep[keep.length - 1]!;
    let chars = 0;
    for (let i = f.tok; i <= l.tok; i++) chars += w(i);
    if (l.end - f.start > 30) rate = chars / (l.end - f.start);
  }

  /** Spread tokens [i0,i1) over [t0,t1] by character share. */
  const spread = (i0: number, i1: number, t0: number, t1: number): void => {
    let total = 0;
    for (let i = i0; i < i1; i++) total += w(i);
    let cum = 0;
    const span = Math.max(0, t1 - t0);
    for (let i = i0; i < i1; i++) {
      words[i]!.start = t0 + (span * cum) / total;
      words[i]!.end = t0 + (span * (cum + tokens[i]!.length)) / total;
      cum += w(i);
    }
  };
  const charsOf = (i0: number, i1: number): number => {
    let c = 0;
    for (let i = i0; i < i1; i++) c += w(i);
    return c;
  };

  if (!keep.length) {
    spread(0, n, 0, Math.min(duration, charsOf(0, n) / rate));
  } else {
    const first = keep[0]!;
    const last = keep[keep.length - 1]!;
    if (first.tok > 0) {
      const need = charsOf(0, first.tok) / rate;
      spread(0, first.tok, Math.max(0, first.start - need), first.start);
    }
    for (let k = 0; k + 1 < keep.length; k++) {
      const p = keep[k]!;
      const q = keep[k + 1]!;
      if (q.tok - p.tok <= 1) continue;
      const i0 = p.tok + 1;
      const i1 = q.tok;
      const span = q.start - p.end;
      const need = charsOf(i0, i1) / rate;
      if (span > 3 * need && span > 10) {
        // A long pause (or an unreliable reference stretch): put half the run after p and half before q at the
        // normal rate instead of stretching words across the pause.
        let half = i0;
        let c = 0;
        const target = charsOf(i0, i1) / 2;
        while (half < i1 && c + w(half) <= target) c += w(half++);
        if (half === i0) half = i0 + 1;
        spread(i0, half, p.end, p.end + charsOf(i0, half) / rate);
        spread(half, i1, q.start - charsOf(half, i1) / rate, q.start);
      } else {
        spread(i0, i1, p.end, q.start);
      }
    }
    if (last.tok < n - 1) {
      const need = charsOf(last.tok + 1, n) / rate;
      spread(last.tok + 1, n, last.end, Math.min(duration, last.end + need));
    }
  }
  for (const x of words) {
    x.start = Math.min(duration, Math.max(0, x.start));
    x.end = Math.min(duration, Math.max(x.start, x.end));
  }
  const refMatched = ref.map(() => false);
  for (const [, j] of pairs) refMatched[j] = true;
  return { words, anchoredShare: a.length ? keep.length / a.length : 0, skippedCells, refMatched };
}

// ---------------------------------------------------------------- segmentation

function punctScore(tok: string): number {
  const t = tok.replace(/["'”’»)\]]+$/u, "");
  if (/[.?!׃…]$/u.test(t)) return 3;
  if (/[:;]$/u.test(t)) return 2;
  if (/[,،]$/u.test(t)) return 1;
  return 0;
}

export interface Seg {
  start: number;
  end: number;
  text: string;
  anchorShare: number;
}

/** Group timed words into ~4-10 s segments (see ALIGN_RULES). */
export function segmentWords(words: TimedWord[]): Seg[] {
  const R = ALIGN_RULES;
  const segs: Seg[] = [];
  const N = words.length;
  let i = 0;
  while (i < N) {
    const t0 = words[i]!.start;
    let best = -1;
    let bestScore = -Infinity;
    let bestPunct = -1;
    for (let j = i; j < N; j++) {
      const dur = words[j]!.end - t0;
      const gap = j + 1 < N ? words[j + 1]!.start - words[j]!.end : Infinity;
      if (dur > R.segHardMaxSec) {
        if (best < 0) best = Math.max(i, j - 1);
        break;
      }
      if (j === N - 1 || gap >= R.forceCutGapSec) {
        // The end, or a pause: cut here unless we are past the target and already have a sentence end.
        if (dur <= R.segMaxSec || bestPunct < 3) best = j;
        break;
      }
      const punct = punctScore(words[j]!.text);
      if (dur > R.segMaxSec) {
        // Past the target: only a sentence end (when none was found within it) extends the segment.
        if (punct >= 3 && bestPunct < 3) {
          best = j;
          break;
        }
        if (best < 0) {
          best = j;
          bestPunct = punct;
        }
        continue;
      }
      if (dur >= R.segMinSec) {
        const score = punct * 4 + Math.min(gap, R.forceCutGapSec) * 2 + dur * 0.05;
        if (score >= bestScore) {
          bestScore = score;
          best = j;
          bestPunct = punct;
        }
      }
    }
    const ws = words.slice(i, best + 1);
    segs.push({
      start: ws[0]!.start,
      end: ws[ws.length - 1]!.end,
      text: ws.map((x) => x.text).join(" "),
      anchorShare: ws.filter((x) => x.anchored).length / ws.length,
    });
    i = best + 1;
  }
  // Round, no overlap, end >= start.
  let prevEnd = 0;
  for (const s of segs) {
    s.start = Math.max(prevEnd, Math.round(s.start * 100) / 100);
    s.end = Math.max(s.start, Math.round(s.end * 100) / 100);
    prevEnd = s.end;
  }
  return segs;
}

/** Long stretches of unanchored words, merged across short anchored islands. */
export function unanchoredSpans(words: TimedWord[]): [number, number][] {
  const R = ALIGN_RULES;
  const runs: [number, number][] = [];
  let k = 0;
  while (k < words.length) {
    if (words[k]!.anchored) {
      k++;
      continue;
    }
    let e = k;
    while (e + 1 < words.length && !words[e + 1]!.anchored) e++;
    if (e - k + 1 >= R.spanMinWords) runs.push([words[k]!.start, words[e]!.end]);
    k = e + 1;
  }
  const merged: [number, number][] = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] < R.spanMergeSec) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged.filter(([s, e]) => e - s >= R.spanMinSec).map(([s, e]) => [Math.round(s * 10) / 10, Math.round(e * 10) / 10]);
}

// ---------------------------------------------------------------- Sofer gaps and repeats

const r1 = (x: number): number => Math.round(x * 10) / 10;

/**
 * Stretches where the reference (Whisper) has words that matched nothing in Sofer: [start, end, wordCount].
 * Words of unreliable reference segments (`timed` false: noise-flagged or >= 30 s, i.e. Whisper
 * hallucinations) end a run and are never counted.
 */
export function soferGaps(ref: RefWord[], matched: boolean[]): [number, number, number][] {
  const R = ALIGN_RULES;
  const out: [number, number, number][] = [];
  let k = 0;
  while (k < ref.length) {
    if (matched[k] || !ref[k]!.timed) {
      k++;
      continue;
    }
    let e = k;
    while (e + 1 < ref.length && !matched[e + 1] && ref[e + 1]!.timed) e++;
    const n = e - k + 1;
    const start = ref[k]!.start;
    const end = ref[e]!.end;
    if (n >= R.gapMinWords && end - start >= R.gapMinSec) out.push([r1(start), r1(end), n]);
    k = e + 1;
  }
  return out;
}

/** True when `keys[i..i+n)` is itself a repetition of a shorter unit (then it is that unit's repeat, not this one's). */
function hasShorterPeriod(keys: string[], i: number, n: number): boolean {
  for (let p = 1; p < n; p++) {
    if (n % p) continue;
    let same = true;
    for (let k = p; k < n && same; k++) if (keys[i + k] !== keys[i + k - p]) same = false;
    if (same) return true;
  }
  return false;
}

/** Phrases of 1-8 normalized words that Sofer repeats 3+ times back to back: [start, end, phrase, count]. */
export function soferRepeats(words: TimedWord[]): [number, number, string, number][] {
  const R = ALIGN_RULES;
  const idx: number[] = [];
  const keys: string[] = [];
  words.forEach((w, i) => {
    const k = normWord(w.text);
    if (k) {
      idx.push(i);
      keys.push(k);
    }
  });
  const out: [number, number, string, number][] = [];
  let i = 0;
  while (i < keys.length) {
    let best: { n: number; count: number } | null = null;
    for (let n = R.repeatMinWords; n <= R.repeatMaxWords && i + n * R.repeatMinCount <= keys.length; n++) {
      if (hasShorterPeriod(keys, i, n)) continue;
      let count = 1;
      for (;;) {
        const o = i + count * n;
        if (o + n > keys.length) break;
        let same = true;
        for (let k = 0; k < n && same; k++) if (keys[o + k] !== keys[i + k]) same = false;
        if (!same) break;
        count++;
      }
      if (count >= R.repeatMinCount && (!best || count * n > best.count * best.n)) best = { n, count };
    }
    if (!best) {
      i++;
      continue;
    }
    const first = words[idx[i]!]!;
    const last = words[idx[i + best.n * best.count - 1]!]!;
    const phrase = keys.slice(i, i + best.n).join(" ");
    out.push([r1(first.start), r1(last.end), phrase, best.count]);
    i += best.n * best.count;
  }
  return out;
}

// ---------------------------------------------------------------- checks

export interface SoferChecks {
  soferGaps: [number, number, number][];
  soferRepeats: [number, number, string, number][];
}

const mmss = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

export type AlignmentChecks = TranscriptAlignment["checks"];

export function runChecks(
  segs: Seg[],
  duration: number,
  spans: [number, number][],
  skippedCells: number,
  sofer: SoferChecks = { soferGaps: [], soferRepeats: [] },
): AlignmentChecks {
  const R = ALIGN_RULES;
  let monotonic = true;
  let inBounds = true;
  let maxSegSec = 0;
  let fast = 0;
  const slow: [number, number][] = [];
  let run: [number, number] | null = null;
  segs.forEach((s, k) => {
    const p = segs[k - 1];
    if (p && (s.start < p.start || s.end < p.end)) monotonic = false;
    if (!(s.start >= 0 && s.end >= s.start && s.end <= duration + 0.01)) inBounds = false;
    maxSegSec = Math.max(maxSegSec, s.end - s.start);
    const nw = s.text.split(/\s+/u).filter((t) => normWord(t)).length;
    const rate = nw / Math.max(0.5, s.end - s.start);
    if (rate > R.rateMax) fast++;
    if (rate < R.slowRate) run = run ? [run[0], s.end] : [s.start, s.end];
    else run = null;
    if (run && run[1] - run[0] > R.slowStretchSec) {
      const last = slow[slow.length - 1];
      if (last && last[0] === run[0]) last[1] = run[1];
      else slow.push([run[0], run[1]]);
    }
  });
  const lastEnd = segs.length ? segs[segs.length - 1]!.end : 0;
  const endGapSec = Math.round((duration - lastEnd) * 10) / 10;
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!segs.length) errors.push("no segments");
  if (!monotonic) errors.push("segment times not monotonic");
  if (!inBounds) errors.push("segment outside [0, duration] or end < start");
  if (maxSegSec > R.checkMaxSegSec) errors.push(`segment of ${maxSegSec.toFixed(1)} s (> ${R.checkMaxSegSec})`);
  if (Math.abs(endGapSec) > R.checkEndGapSec) {
    warnings.push(`last segment ends ${Math.abs(endGapSec)} s ${endGapSec > 0 ? "before" : "after"} the duration`);
  }
  if (fast) warnings.push(`${fast} segment(s) faster than ${R.rateMax} words/s`);
  for (const [a, b] of slow) warnings.push(`${(b - a).toFixed(0)} s under ${R.slowRate} words/s at ${a.toFixed(0)}-${b.toFixed(0)} s`);
  const unanchoredSec = spans.reduce((a, [x, y]) => a + (y - x), 0);
  const longestSpanSec = spans.reduce((a, [x, y]) => Math.max(a, y - x), 0);
  const needsAudioAlignment = unanchoredSec > R.maxUnanchoredShare * duration || longestSpanSec > R.maxSpanSec;
  if (needsAudioAlignment) {
    warnings.push(
      `unanchored ${unanchoredSec.toFixed(0)} s (${((unanchoredSec / Math.max(1, duration)) * 100).toFixed(1)}%), longest span ${longestSpanSec.toFixed(0)} s: needs the audio-alignment (MMS) pass`,
    );
  }
  if (skippedCells) warnings.push(`a large stretch had no anchors and was left unaligned`);
  for (const [a, b, n] of sofer.soferGaps) {
    warnings.push(`Sofer gap: ${n} Whisper words at ${mmss(a)}-${mmss(b)} (${(b - a).toFixed(0)} s) have no Sofer counterpart`);
  }
  for (const [a, b, phrase, n] of sofer.soferRepeats) {
    warnings.push(`Sofer repeat: "${phrase}" ${n} times in a row at ${mmss(a)}-${mmss(b)}`);
  }
  return {
    monotonic,
    inBounds,
    maxSegmentSec: Math.round(maxSegSec * 10) / 10,
    endGapSec,
    fastSegments: fast,
    slowStretches: slow.map(([a, b]) => [Math.round(a * 10) / 10, Math.round(b * 10) / 10]),
    unanchoredSec: Math.round(unanchoredSec * 10) / 10,
    longestSpanSec: Math.round(longestSpanSec * 10) / 10,
    needsAudioAlignment,
    soferGaps: sofer.soferGaps,
    soferRepeats: sofer.soferRepeats,
    errors,
    warnings,
  };
}

// ---------------------------------------------------------------- top level

export interface AlignResult {
  transcript: CompactTranscript;
  words: TimedWord[];
  ok: boolean;
}

/** Usable when the timestamps time most of the text. */
function usableTimestamps(raw: SoferRaw, nWords: number): SoferTimestamp[] | null {
  const ts = raw.timestamps;
  if (!ts?.length || !nWords) return null;
  return ts.length >= 0.85 * nWords ? ts : null;
}

// ---------------------------------------------------------------- owner-verified corrections

/** One entry of data/sofer/corrections.json: a fix to the Sofer text, verified by listening. The raw file is never edited. */
export interface SoferCorrection {
  recordingId: string;
  /** Text as it stands in the Sofer transcript (display tokens joined by single spaces). */
  find: string;
  replace: string;
  /** About where it is said, in seconds; `find` must occur exactly once within CORRECTION_WINDOW_SEC of it. */
  near: number;
  note: string;
}

export type AppliedCorrection = NonNullable<TranscriptAlignment["corrections"]>[number];

export const CORRECTION_WINDOW_SEC = 20;

/**
 * Apply corrections to the Sofer text. The text is first timed as it is, to place each occurrence of
 * `find`; a correction that does not match exactly once within ±CORRECTION_WINDOW_SEC of `near` throws.
 * `find` is matched in the display tokens joined by single spaces (how segment text reads); the
 * corrected text is returned as display tokens.
 */
export function applyCorrections(
  raw: SoferRaw,
  whisper: CompactTranscript,
  corrections: SoferCorrection[],
): { tokens: string[]; applied: AppliedCorrection[] } {
  const tokens = displayTokens(raw.text ?? "");
  if (!corrections.length) return { tokens, applied: [] };
  let text = tokens.join(" ");
  const words = timeSofer(tokens, raw, whisper).timing.words;
  const tokenAt: number[] = []; // char offset in `text` -> token index
  tokens.forEach((t, i) => {
    for (let k = 0; k <= t.length; k++) tokenAt.push(i);
  });
  const hits: { at: number; c: SoferCorrection; time: number }[] = [];
  for (const c of corrections) {
    const label = `correction "${c.find}" -> "${c.replace}" near ${c.near} s`;
    if (!c.find || c.find !== c.find.trim() || /\s{2,}/.test(c.find)) throw new Error(`${label}: find must be non-empty, trimmed, with single spaces`);
    const found: { at: number; time: number }[] = [];
    for (let at = text.indexOf(c.find); at >= 0; at = text.indexOf(c.find, at + 1)) {
      const time = words[tokenAt[at]!]!.start;
      if (Math.abs(time - c.near) <= CORRECTION_WINDOW_SEC) found.push({ at, time });
    }
    if (found.length !== 1) {
      throw new Error(`${label}: matches ${found.length} time(s) within ±${CORRECTION_WINDOW_SEC} s (must be exactly 1)`);
    }
    hits.push({ ...found[0]!, c });
  }
  hits.sort((a, b) => a.at - b.at);
  for (let k = 1; k < hits.length; k++) {
    if (hits[k]!.at < hits[k - 1]!.at + hits[k - 1]!.c.find.length) throw new Error(`corrections "${hits[k - 1]!.c.find}" and "${hits[k]!.c.find}" overlap`);
  }
  // Replace from the end so earlier offsets stay valid.
  for (const h of [...hits].reverse()) text = text.slice(0, h.at) + h.c.replace + text.slice(h.at + h.c.find.length);
  const applied = hits.map(({ c, time }) => ({ find: c.find, replace: c.replace, near: c.near, at: Math.round(time * 10) / 10, note: c.note }));
  return { tokens: text.split(" ").filter((t) => t.length > 0), applied };
}

/** Time Sofer display tokens: against Sofer's own timestamps when they cover the text, else against Whisper. */
function timeSofer(
  tokens: string[],
  raw: SoferRaw,
  whisper: CompactTranscript,
): { timing: WordTiming; method: TranscriptAlignment["method"]; wRef: RefWord[]; wTiming: WordTiming | null } {
  const nWords = tokens.filter((t) => normWord(t)).length;
  const duration = whisper.duration;
  let method: TranscriptAlignment["method"] = "text-anchored";
  let timing: WordTiming | null = null;
  const ts = usableTimestamps(raw, nWords);
  if (ts) {
    const t = timeWords(tokens, timestampRefWords(ts), duration);
    if (t.anchoredShare >= ALIGN_RULES.timestampsMinShare) {
      timing = t;
      method = "sofer-timestamps";
    }
  }
  // Gaps are always measured against Whisper, also when Sofer's own timestamps time the words.
  const wRef = whisperRefWords(whisper.segments);
  const wTiming = timing && wRef.length ? timeWords(tokens, wRef, duration) : null;
  timing ??= timeWords(tokens, wRef, duration);
  return { timing, method, wRef, wTiming };
}

/**
 * Build the Sofer compact transcript for one recording. `whisper` supplies duration, key, language and
 * (text-anchored) timings. `corrections` (this recording's entries of data/sofer/corrections.json) are
 * applied to the Sofer text first; one that does not match throws.
 */
export function alignSofer(raw: SoferRaw, whisper: CompactTranscript, corrections: SoferCorrection[] = []): AlignResult {
  const corrected = applyCorrections(raw, whisper, corrections);
  const tokens = corrected.tokens;
  const duration = whisper.duration;
  const { timing, method, wRef, wTiming } = timeSofer(tokens, raw, whisper);
  const gapTiming = wTiming ?? (method === "text-anchored" ? timing : null);

  const segs = segmentWords(timing.words);
  const spans = unanchoredSpans(timing.words);
  const checks = runChecks(segs, duration, spans, timing.skippedCells, {
    soferGaps: gapTiming ? soferGaps(wRef, gapTiming.refMatched) : [],
    soferRepeats: soferRepeats(timing.words),
  });
  const alignment: TranscriptAlignment = {
    method,
    anchoredShare: Math.round(timing.anchoredShare * 1000) / 1000,
    unanchoredSpans: spans,
    segmentAnchorShare: segs.map((s) => Math.round(s.anchorShare * 100) / 100),
    ...(corrected.applied.length ? { corrections: corrected.applied } : {}),
    checks,
  };
  const transcript: CompactTranscript = {
    recordingId: whisper.recordingId,
    key: whisper.key,
    duration,
    model: `sofer.ai/${raw.info?.model ?? "unknown"}`,
    mode: method,
    transcribedAt: soferCompletedAt(raw),
    language: whisper.language,
    alignment,
    segments: segs.map((s) => [s.start, s.end, s.text]),
  };
  return { transcript, words: timing.words, ok: checks.errors.length === 0 };
}

/** Same layout as the committed transcripts: header on the first line, one segment per line. */
export function formatCompact(tr: CompactTranscript): string {
  const { segments, ...head } = tr;
  const h = JSON.stringify(head);
  return `${h.slice(0, -1)},"segments":[\n${segments.map((s) => JSON.stringify(s)).join(",\n")}\n]}\n`;
}
