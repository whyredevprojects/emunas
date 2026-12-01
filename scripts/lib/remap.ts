// Remap corpus references (which point into a shiur's extraction by array position) from an old
// extraction to a new one of the same shiur, after the shiur was reprocessed (e.g. from a new
// transcript with different segmentation). Pure functions; the CLI is scripts/corpus/remap.ts.
//
// Old and new segment indices are not comparable, so every item becomes a time span in seconds
// within one recording (meta.json `recordings[].starts/ends`), and items are matched by time,
// plus text similarity for stories and insights, plus work/ref for sources.
//
// Rules (constants below):
// - Sections. A new section takes the topic tags of the old section it overlaps most in time
//   (ties: lower old index). So a split old section passes its tags to every new part it covers
//   by at least 50%. When old sections are merged, an old section that lies at least 50% inside
//   the new one also adds its tags, after the main one's, ordered by overlap. Capped at 3 topics.
//   New sections of kind noise/singing get no tags. For a section reference that names one old
//   section (concept exampleRefs), the target is the new section covering most of the old one,
//   again never a noise/singing section.
// - Stories and insights. Candidates are new items on the same recording whose span overlaps the
//   old one's, widened by SLACK_SEC on each side. Similarity is the Dice coefficient of the two
//   normalized en token sets (see `tokens`): stories use title + retelling, insights the text.
//   The best candidate is accepted when sim >= ACCEPT_SIM and no other candidate comes within
//   AMBIGUOUS_MARGIN of it. Borderline (REVIEW_SIM <= sim < ACCEPT_SIM) or ambiguous cases go to
//   review; below REVIEW_SIM (or no candidate) the old item is unmatched, unless a candidate covers
//   nearly the same time (IoU >= SAME_SPAN_IOU: probably the same item, reworded) or a new item outside
//   the time window reaches ACCEPT_SIM (then review too). Two old items accepting one new item:
//   the higher sim keeps it, the other goes to review (both on a tie).
// - Sources. Pass 1 pairs old and new sources with equal normalized (work, ref) (with no ref on
//   either side, only when the spans overlap with slack); pass 2 pairs equal work where one side has
//   no ref and the spans overlap (with slack); pass 3 catches spelling variants of one work within the
//   time window: the works are "alike" (edit-distance ratio >= WORK_RATIO, or one's token set contains
//   the other's: "Rambam, Sefer HaMitzvos" ~ "Sefer HaMitzvos of the Rambam") and the refs are
//   compatible (either missing, equal, or one's words contained in the other's: "Hilchos Melachim
//   11:4" ~ "Rambam, Hilchos Melachim 11:4"). Within a pass, pairs are taken by nearest span centre.
//   Sources with no work are not paired (their work id is null anyway).
import type { Evidence, Extraction, Section } from "../../src/types.js";

export const SLACK_SEC = 15;
export const ACCEPT_SIM = 0.3;
export const REVIEW_SIM = 0.15;
export const AMBIGUOUS_MARGIN = 0.08;
/** A candidate whose span agrees this well with the old one (intersection over union) is sent to review, not dropped, when its text is not similar enough. */
export const SAME_SPAN_IOU = 0.6;
export const MAX_SECTION_TOPICS = 3;
export const WORK_RATIO = 0.85;
const UNTAGGED_KINDS = new Set(["noise", "singing"]);

export interface RecTimes {
  recording: { id: string };
  starts: number[];
  ends: number[];
}
export interface Span {
  recordingId: string;
  start: number;
  end: number;
}

// ---------- time spans ----------

function recMap(recs: RecTimes[]): Map<string, RecTimes> {
  return new Map(recs.map((r) => [r.recording.id, r]));
}

export function sectionSpan(sec: Pick<Section, "recordingId" | "startSeg" | "endSeg">, recs: RecTimes[]): Span | null {
  const r = recMap(recs).get(sec.recordingId);
  const start = r?.starts[sec.startSeg];
  const end = r?.ends[sec.endSeg];
  if (start === undefined || end === undefined) return null;
  return { recordingId: sec.recordingId, start, end: Math.max(start, end) };
}

/** Span from the first to the last evidence segment; the recording defaults to the first one. */
export function evidenceSpan(ev: Evidence | undefined, recs: RecTimes[]): Span | null {
  if (!ev || !ev.segs.length) return null;
  const rid = ev.recordingId ?? recs[0]?.recording.id;
  const r = rid === undefined ? undefined : recMap(recs).get(rid);
  if (!r || rid === undefined) return null;
  const starts = ev.segs.map((s) => r.starts[s]).filter((x): x is number => x !== undefined);
  const ends = ev.segs.map((s) => r.ends[s]).filter((x): x is number => x !== undefined);
  if (!starts.length || !ends.length) return null;
  const start = Math.min(...starts);
  return { recordingId: rid, start, end: Math.max(start, ...ends) };
}

export function overlapSec(a: Span | null, b: Span | null): number {
  if (!a || !b || a.recordingId !== b.recordingId) return 0;
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

export function iou(a: Span | null, b: Span | null): number {
  const o = overlapSec(a, b);
  if (!a || !b || o === 0) return 0;
  return o / (Math.max(a.end, b.end) - Math.min(a.start, b.start));
}

function near(a: Span | null, b: Span | null, slack: number): boolean {
  if (!a || !b || a.recordingId !== b.recordingId) return false;
  return b.start <= a.end + slack && b.end >= a.start - slack;
}

const centre = (s: Span): number => (s.start + s.end) / 2;
const dur = (s: Span | null): number => (s ? s.end - s.start : 0);

// ---------- text similarity ----------

const STOP = new Set(
  ("the and for that this with from his her him its was were are has had have not but who whom which what when where " +
    "how why all any can could would should will shall one two into onto upon about after before over under than then " +
    "there their they them these those also even only just very more most such some other each every own same out off " +
    "our you your yourself himself herself itself themselves being been does did doing because while until through " +
    "mashgiach say says said tell tells told explain explains explained teach teaches taught").split(" "),
);

/**
 * Normalized token set: lowercase, diacritics and apostrophes removed, split on anything not a-z/0-9,
 * tokens shorter than 3 characters and stopwords dropped, a final "s" dropped from tokens longer than 4.
 */
export function tokens(text: string): Set<string> {
  const out = new Set<string>();
  const t = text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/['’‘`]/g, "");
  for (let w of t.split(/[^a-z0-9]+/)) {
    if (w.length > 4 && w.endsWith("s")) w = w.slice(0, -1);
    if (w.length < 3 || STOP.has(w)) continue;
    out.add(w);
  }
  return out;
}

/** Dice coefficient of the two token sets (0..1). */
export function similarity(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return (2 * common) / (x.size + y.size);
}

// ---------- sections ----------

export interface SectionMap {
  /** Per new section: the old section indices whose topics it takes, main one first. */
  forNew: number[][];
  /** Per old section: the new section covering most of it (never one of kind noise/singing), or null. */
  forOld: (number | null)[];
}

export function mapSections(oldSpans: (Span | null)[], newSpans: (Span | null)[], newKinds: string[] = []): SectionMap {
  const forNew = newSpans.map((ns, j) => {
    if (UNTAGGED_KINDS.has(newKinds[j] ?? "")) return [];
    const ov = oldSpans.map((os, i) => ({ i, o: overlapSec(os, ns), d: dur(os) })).filter((x) => x.o > 0);
    if (!ov.length) return [];
    ov.sort((a, b) => b.o - a.o || a.i - b.i);
    const main = ov[0]!.i;
    const absorbed = ov.slice(1).filter((x) => x.d > 0 && x.o >= 0.5 * x.d).map((x) => x.i);
    return [main, ...absorbed];
  });
  const forOld = oldSpans.map((os) => {
    let best: number | null = null;
    let bestO = 0;
    newSpans.forEach((ns, j) => {
      if (UNTAGGED_KINDS.has(newKinds[j] ?? "")) return;
      const o = overlapSec(os, ns);
      if (o > bestO) {
        bestO = o;
        best = j;
      }
    });
    return best;
  });
  return { forNew, forOld };
}

export interface SectionRef {
  shiurId: string;
  sectionIndex: number;
}

/**
 * Remap the section references of one shiur in each holder's `exampleRefs` through `forOld`, in place:
 * a ref whose old section maps to no new section is dropped. Every ref is remapped before any
 * dedup, because a ref still holding an old index must not be compared with one already holding
 * a new index; then each holder's list is deduped once (first occurrence kept).
 */
export function remapSectionRefs(holders: { exampleRefs: SectionRef[] }[], shiurId: string, forOld: (number | null)[]): { moved: number; dropped: number } {
  let moved = 0;
  let dropped = 0;
  for (const h of holders) {
    if (!h.exampleRefs.some((r) => r.shiurId === shiurId)) continue;
    const kept: SectionRef[] = [];
    for (const r of h.exampleRefs) {
      if (r.shiurId !== shiurId) {
        kept.push(r);
        continue;
      }
      const j = forOld[r.sectionIndex] ?? null;
      if (j === null) {
        dropped++;
        continue;
      }
      r.sectionIndex = j;
      moved++;
      kept.push(r);
    }
    h.exampleRefs = kept.filter((x, i, a) => a.findIndex((y) => y.shiurId === x.shiurId && y.sectionIndex === x.sectionIndex) === i);
  }
  return { moved, dropped };
}

/** Topic ids for each new section, from the old per-section topics (index -> topic ids). */
export function remapSectionTopics(map: SectionMap, oldTopics: Map<number, string[]>): { index: number; topicIds: string[] }[] {
  const out: { index: number; topicIds: string[] }[] = [];
  map.forNew.forEach((olds, j) => {
    const ids: string[] = [];
    for (const i of olds) for (const t of oldTopics.get(i) ?? []) if (!ids.includes(t)) ids.push(t);
    if (ids.length) out.push({ index: j, topicIds: ids.slice(0, MAX_SECTION_TOPICS) });
  });
  return out;
}

// ---------- stories and insights ----------

export interface MatchItem {
  span: Span | null;
  text: string;
  /** Short label for reports (the en title, or the start of the en text). */
  label: string;
}
export interface Candidate {
  index: number;
  sim: number;
  overlapSec: number;
  /** Intersection over union of the two time spans. */
  iou: number;
}
export type MatchStatus = "mapped" | "unmatched" | "review";
export interface ItemMatch {
  old: number;
  status: MatchStatus;
  new: number | null;
  sim: number;
  reason: string;
  /** Candidates by descending similarity (time-window ones, or the lookalikes outside it). */
  candidates: Candidate[];
}

const r3 = (x: number): number => Math.round(x * 1000) / 1000;

export function matchItems(olds: MatchItem[], news: MatchItem[]): ItemMatch[] {
  const res: ItemMatch[] = olds.map((o, oi) => {
    const cand = (n: MatchItem, ni: number): Candidate => ({
      index: ni,
      sim: r3(similarity(o.text, n.text)),
      overlapSec: r3(overlapSec(o.span, n.span)),
      iou: r3(iou(o.span, n.span)),
    });
    const cands: Candidate[] = news
      .map((n, ni) => ({ n, ni }))
      .filter(({ n }) => near(o.span, n.span, SLACK_SEC))
      .map(({ n, ni }) => cand(n, ni))
      .sort((a, b) => b.sim - a.sim || b.overlapSec - a.overlapSec || a.index - b.index);
    const best = cands[0];
    const second = cands[1];
    const sameSpan = cands.filter((c) => c.iou >= SAME_SPAN_IOU).sort((a, b) => b.iou - a.iou || a.index - b.index);
    if ((!best || best.sim < ACCEPT_SIM) && sameSpan.length) {
      const top = sameSpan[0]!;
      return {
        old: oi,
        status: "review",
        new: null,
        sim: top.sim,
        reason: `candidate ${top.index} covers the same time (IoU ${top.iou}) but similarity is ${top.sim}`,
        candidates: [...sameSpan, ...cands.filter((c) => !sameSpan.includes(c))],
      };
    }
    if (!best || best.sim < REVIEW_SIM) {
      const far = news
        .map((n, ni) => cand(n, ni))
        .filter((c) => c.sim >= ACCEPT_SIM && !cands.some((x) => x.index === c.index))
        .sort((a, b) => b.sim - a.sim || a.index - b.index);
      if (far.length) return { old: oi, status: "review", new: null, sim: far[0]!.sim, reason: "similar item outside the time window", candidates: far };
      const reason = !o.span ? "no time span" : best ? `best similarity ${best.sim} < ${REVIEW_SIM}` : "no candidate in the time window";
      return { old: oi, status: "unmatched", new: null, sim: best?.sim ?? 0, reason, candidates: cands };
    }
    if (best.sim < ACCEPT_SIM) return { old: oi, status: "review", new: null, sim: best.sim, reason: `borderline similarity ${best.sim}`, candidates: cands };
    if (second && second.sim >= REVIEW_SIM && best.sim - second.sim < AMBIGUOUS_MARGIN)
      return { old: oi, status: "review", new: null, sim: best.sim, reason: `two close candidates (${best.sim} vs ${second.sim})`, candidates: cands };
    return { old: oi, status: "mapped", new: best.index, sim: best.sim, reason: "", candidates: cands };
  });
  // One new item, one old item: the higher similarity keeps it.
  const byNew = new Map<number, ItemMatch[]>();
  for (const m of res) if (m.status === "mapped" && m.new !== null) byNew.set(m.new, [...(byNew.get(m.new) ?? []), m]);
  for (const [ni, ms] of byNew) {
    if (ms.length < 2) continue;
    ms.sort((a, b) => b.sim - a.sim);
    const tie = ms[0]!.sim === ms[1]!.sim;
    for (const m of tie ? ms : ms.slice(1)) {
      m.status = "review";
      m.reason = `new item ${ni} also claimed by another old item`;
      m.new = null;
    }
  }
  return res;
}

/** A reviewer's answer for one old story or insight: the new index, or null for no match. */
export interface Decision {
  shiurId: string;
  kind: "story" | "insight";
  old: number;
  new: number | null;
}

/**
 * Apply one shiur's decisions to its story and insight matches, in place. All decisions are applied
 * first and only then checked, so a swap (old 0 -> new 1, old 1 -> new 0) is fine; the result is
 * rejected when a decision's index is out of range or two mapped items end up on one new item.
 * Returns the problems found; on any problem the matches must not be used.
 */
export function applyDecisions(map: Pick<ShiurRemap, "stories" | "insights">, decisions: Decision[], counts: { stories: number; insights: number }): string[] {
  const errors: string[] = [];
  for (const d of decisions) {
    const list = d.kind === "story" ? map.stories : map.insights;
    const n = d.kind === "story" ? counts.stories : counts.insights;
    const m = list[d.old];
    if (!m || (d.new !== null && (d.new < 0 || d.new >= n))) {
      errors.push(`decision ${JSON.stringify(d)}: index out of range`);
      continue;
    }
    Object.assign(m, d.new === null ? { status: "unmatched", new: null, reason: "decision: no match" } : { status: "mapped", new: d.new, reason: "decision" });
  }
  for (const [kind, list] of [["story", map.stories], ["insight", map.insights]] as const) {
    const byNew = new Map<number, number[]>();
    for (const m of list) if (m.status === "mapped" && m.new !== null) byNew.set(m.new, [...(byNew.get(m.new) ?? []), m.old]);
    for (const [ni, olds] of byNew) if (olds.length > 1) errors.push(`${kind}: old items ${olds.join(", ")} all map to new ${ni}`);
  }
  return errors;
}

// ---------- sources ----------

const normKey = (s: string | null | undefined): string | null => {
  if (!s) return null;
  const k = s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/['’‘`]/g, "").replace(/[^a-z0-9֐-׿]+/g, " ").trim();
  return k || null;
};

export interface SourceItem {
  work: string | null;
  ref: string | null;
  span: Span | null;
}

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = cur;
  }
  return prev[b.length]!;
}
const contains = (a: Set<string>, b: Set<string>): boolean => b.size > 0 && [...b].every((w) => a.has(w));
const subsetEither = (a: Set<string>, b: Set<string>): boolean => contains(a, b) || contains(b, a);

/** Two normalized work names that are spelling or word-order variants of one work. */
export function worksAlike(a: string, b: string): boolean {
  if (a === b) return true;
  if (1 - levenshtein(a, b) / Math.max(a.length, b.length) >= WORK_RATIO) return true;
  return subsetEither(tokens(a), tokens(b));
}
/** Two normalized refs that may name the same place (either missing, or one's words within the other's). */
function refsCompatible(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return true;
  return subsetEither(new Set(a.split(" ")), new Set(b.split(" ")));
}

/** Per old source: the matched new source index, or null. */
export function matchSources(olds: SourceItem[], news: SourceItem[]): (number | null)[] {
  const out: (number | null)[] = olds.map(() => null);
  const usedNew = new Set<number>();
  const ok = olds.map((s) => ({ w: normKey(s.work), r: normKey(s.ref), span: s.span }));
  const nk = news.map((s) => ({ w: normKey(s.work), r: normKey(s.ref), span: s.span }));
  const dist = (a: Span | null, b: Span | null): number =>
    a && b && a.recordingId === b.recordingId ? Math.abs(centre(a) - centre(b)) : Number.POSITIVE_INFINITY;
  const pass = (eligible: (oi: number, ni: number) => boolean): void => {
    const pairs: { oi: number; ni: number; d: number }[] = [];
    ok.forEach((o, oi) => {
      if (out[oi] !== null || o.w === null) return;
      nk.forEach((n, ni) => {
        if (!usedNew.has(ni) && n.w !== null && eligible(oi, ni)) pairs.push({ oi, ni, d: dist(o.span, n.span) });
      });
    });
    pairs.sort((a, b) => a.d - b.d || a.oi - b.oi || a.ni - b.ni);
    for (const p of pairs) {
      if (out[p.oi] !== null || usedNew.has(p.ni)) continue;
      out[p.oi] = p.ni;
      usedNew.add(p.ni);
    }
  };
  // Pass 1: same work and ref. Two mentions with no ref only pair when they are close in time.
  const sameWork = (oi: number, ni: number): boolean => ok[oi]!.w === nk[ni]!.w;
  const isNear = (oi: number, ni: number): boolean => near(ok[oi]!.span, nk[ni]!.span, SLACK_SEC);
  pass((oi, ni) => sameWork(oi, ni) && ok[oi]!.r === nk[ni]!.r && (ok[oi]!.r !== null || isNear(oi, ni)));
  pass((oi, ni) => sameWork(oi, ni) && (ok[oi]!.r === null || nk[ni]!.r === null) && isNear(oi, ni));
  pass((oi, ni) => isNear(oi, ni) && worksAlike(ok[oi]!.w!, nk[ni]!.w!) && refsCompatible(ok[oi]!.r, nk[ni]!.r));
  return out;
}

/** New sourceWorkIds (parallel to the new sources) from the old ones and the source match. */
export function remapSourceWorkIds(oldIds: (string | null)[], match: (number | null)[], newCount: number): (string | null)[] {
  const out: (string | null)[] = Array.from({ length: newCount }, () => null);
  match.forEach((ni, oi) => {
    if (ni !== null) out[ni] = oldIds[oi] ?? null;
  });
  return out;
}

// ---------- whole shiur ----------

export interface ShiurVersion {
  extraction: Extraction;
  recordings: RecTimes[];
}
export interface ShiurRemap {
  sections: SectionMap;
  stories: ItemMatch[];
  insights: ItemMatch[];
  sources: (number | null)[];
  storyItems: { old: MatchItem[]; new: MatchItem[] };
  insightItems: { old: MatchItem[]; new: MatchItem[] };
}

const clip = (s: string, n = 90): string => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function storyItems(v: ShiurVersion): MatchItem[] {
  return v.extraction.stories.map((s) => ({
    span: evidenceSpan(s.evidence, v.recordings),
    text: `${s.title.en} ${s.retelling.en}`,
    label: s.title.en,
  }));
}
export function insightItems(v: ShiurVersion): MatchItem[] {
  return v.extraction.insights.map((s) => ({ span: evidenceSpan(s.evidence, v.recordings), text: s.text.en, label: clip(s.text.en) }));
}

export function remapShiur(oldV: ShiurVersion, newV: ShiurVersion): ShiurRemap {
  const sections = mapSections(
    oldV.extraction.sections.map((s) => sectionSpan(s, oldV.recordings)),
    newV.extraction.sections.map((s) => sectionSpan(s, newV.recordings)),
    newV.extraction.sections.map((s) => s.kind),
  );
  const so = storyItems(oldV);
  const sn = storyItems(newV);
  const io = insightItems(oldV);
  const inn = insightItems(newV);
  const src = (v: ShiurVersion): SourceItem[] =>
    v.extraction.sources.map((s) => ({ work: s.work, ref: s.ref, span: evidenceSpan(s.evidence, v.recordings) }));
  return {
    sections,
    stories: matchItems(so, sn),
    insights: matchItems(io, inn),
    sources: matchSources(src(oldV), src(newV)),
    storyItems: { old: so, new: sn },
    insightItems: { old: io, new: inn },
  };
}
