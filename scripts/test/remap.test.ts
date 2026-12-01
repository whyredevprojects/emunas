// Tests for scripts/lib/remap.ts with synthetic old/new extractions:  npx tsx --test scripts/test/remap.test.ts
//
// Old version: 10 s segments; new version: 7 s segments, so segment indices differ while times agree.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Extraction, Section, SourceMention } from "../../src/types.js";
import {
  applyDecisions,
  mapSections,
  matchItems,
  matchSources,
  remapSectionTopics,
  remapSectionRefs,
  remapShiur,
  remapSourceWorkIds,
  similarity,
  tokens,
  type ItemMatch,
  type RecTimes,
  type ShiurVersion,
} from "../lib/remap.js";

const REC = "rec-1";
const DURATION = 1200;

function rec(segLen: number): RecTimes {
  const starts: number[] = [];
  const ends: number[] = [];
  for (let t = 0; t < DURATION; t += segLen) {
    starts.push(t);
    ends.push(Math.min(DURATION, t + segLen));
  }
  return { recording: { id: REC }, starts, ends };
}
const OLD_REC = rec(10);
const NEW_REC = rec(7);
/** Segment indices of [from, to) seconds in a recording. */
const segs = (r: RecTimes, from: number, to: number): number[] =>
  r.starts.map((s, i) => ({ s, i })).filter(({ s, i }) => s >= from && r.ends[i]! <= to).map(({ i }) => i);
const L = (en: string) => ({ en, yi: en });

function section(r: RecTimes, from: number, to: number, title: string, kind: Section["kind"] = "main"): Section {
  const s = segs(r, from, to);
  return { recordingId: REC, startSeg: s[0]!, endSeg: s[s.length - 1]!, title: L(title), summary: L(title), kind, catalogTopicIdx: [], subsections: [] };
}
const ev = (r: RecTimes, from: number, to: number) => ({ segs: segs(r, from, to), confidence: 0.9 });
function story(r: RecTimes, from: number, to: number, title: string, retelling: string) {
  return { title: L(title), retelling: L(retelling), people: [], evidence: ev(r, from, to) };
}
function source(r: RecTimes, from: number, to: number, work: string | null, ref: string | null): SourceMention {
  return { heardAs: "", work, ref, sefariaRef: null, resolution: ref ? "inferred" : "unresolved", mention: "quoted", evidence: ev(r, from, to) };
}
function extraction(p: Partial<Extraction>): Extraction {
  return {
    shiurId: "t",
    model: "opus",
    variant: "raw",
    summary: { oneLiner: L(""), abstract: L(""), keyPoints: [] },
    sections: [],
    sources: [],
    insights: [],
    stories: [],
    questions: [],
    takeaways: [],
    candidateTopics: [],
    concepts: [],
    people: [],
    asrNotes: "",
    ...p,
  };
}

const OLD: ShiurVersion = {
  recordings: [OLD_REC],
  extraction: extraction({
    sections: [section(OLD_REC, 0, 300, "Intro", "intro"), section(OLD_REC, 300, 900, "Emunah"), section(OLD_REC, 900, 1200, "Closing", "closing")],
    stories: [
      story(OLD_REC, 400, 480, "The Baal Shem Tov and the shepherd", "A simple shepherd whistled to Hashem in the field and the Baal Shem Tov praised his prayer."),
      story(OLD_REC, 600, 640, "The Chofetz Chaim's lost wallet", "The Chofetz Chaim lost his wallet on the train and forgave the thief at once."),
      story(OLD_REC, 700, 740, "The Kotzker and the candle", "The Kotzker Rebbe lit a candle at midnight and sat in silence until dawn."),
      story(OLD_REC, 745, 785, "The Kotzker and the lamp", "The Kotzker Rebbe lit a lamp at midnight and sat silent until morning."),
    ],
    insights: [{ text: L("Emunah is an inheritance from Avraham Avinu, an instinct in the blood."), evidence: ev(OLD_REC, 320, 360) }],
    sources: [source(OLD_REC, 500, 520, "Tanya", "Tanya ch. 18"), source(OLD_REC, 100, 120, "Tehillim", "Tehillim 23:1"), source(OLD_REC, 1000, 1010, "Tehillim", "Tehillim 23:1")],
  }),
};

const NEW: ShiurVersion = {
  recordings: [NEW_REC],
  extraction: extraction({
    // The old "Emunah" section (300-900) is split in two; intro and closing move slightly.
    sections: [
      section(NEW_REC, 0, 294, "Opening", "intro"),
      section(NEW_REC, 294, 602, "Emunah, part 1"),
      section(NEW_REC, 602, 896, "Emunah, part 2"),
      section(NEW_REC, 896, 1200, "Closing", "closing"),
    ],
    stories: [
      // Moved by a few seconds, retold in other words.
      story(NEW_REC, 406, 490, "A shepherd's whistle and the Baal Shem Tov", "The Baal Shem Tov praised a simple shepherd who whistled to Hashem in the field as his prayer."),
      // The wallet story is gone; the two Kotzker stories are now one close pair.
      story(NEW_REC, 700, 742, "The Kotzker at midnight", "The Kotzker Rebbe lit a candle at midnight and sat in silence."),
      story(NEW_REC, 742, 784, "The Kotzker at midnight, again", "The Kotzker Rebbe lit a lamp at midnight and sat silent."),
      // A new story with no old counterpart.
      story(NEW_REC, 1000, 1050, "A bar mitzvah in Yerushalayim", "A boy celebrated his bar mitzvah at the Kosel."),
    ],
    insights: [{ text: L("Emunah is an inherited instinct from Avraham Avinu, carried in the blood."), evidence: ev(NEW_REC, 322, 364) }],
    sources: [
      source(NEW_REC, 1001, 1015, "Tehillim", "Tehillim 23:1"),
      source(NEW_REC, 504, 525, "tanya", "Tanya, ch. 18"),
      source(NEW_REC, 98, 119, "Tehillim", "Tehillim 23:1"),
      source(NEW_REC, 200, 210, "Zohar", null),
    ],
  }),
};

test("tokens and similarity are normalized and deterministic", () => {
  assert.deepEqual([...tokens("The Mashgiach's Lights, and the Rebbe's candles!")].sort(), ["candle", "light", "rebbe"]);
  assert.equal(similarity("Chofetz Chaim", "chofetz chaim"), 1);
  assert.equal(similarity("abc def", ""), 0);
});

test("split section: old tags go to every new part it covers by at least 50%", () => {
  const r = remapShiur(OLD, NEW);
  assert.deepEqual(r.sections.forNew, [[0], [1], [1], [2]]);
  const topics = remapSectionTopics(r.sections, new Map([[0, ["intro-topic"]], [1, ["emunah", "avraham-avinu"]], [2, ["moshiach"]]]));
  assert.deepEqual(topics, [
    { index: 0, topicIds: ["intro-topic"] },
    { index: 1, topicIds: ["emunah", "avraham-avinu"] },
    { index: 2, topicIds: ["emunah", "avraham-avinu"] },
    { index: 3, topicIds: ["moshiach"] },
  ]);
  // A single-section reference goes to the new section covering most of the old one.
  assert.deepEqual(r.sections.forOld, [0, 1, 3]);
});

test("merged sections: an absorbed old section adds its tags, capped at 3", () => {
  const span = (start: number, end: number) => ({ recordingId: REC, start, end });
  const m = mapSections([span(0, 100), span(100, 160), span(160, 300)], [span(0, 300)]);
  assert.deepEqual(m.forNew, [[2, 0, 1]]);
  const t = remapSectionTopics(m, new Map([[0, ["a", "b"]], [1, ["c"]], [2, ["d", "a"]]]));
  assert.deepEqual(t, [{ index: 0, topicIds: ["d", "a", "b"] }]);
  // noise/singing sections get no tags
  assert.deepEqual(mapSections([span(0, 300)], [span(0, 300)], ["noise"]).forNew, [[]]);
});

test("stories: moved slightly -> mapped; vanished -> unmatched; two close together -> told apart by text", () => {
  const r = remapShiur(OLD, NEW);
  const [shepherd, wallet, candle, lamp] = r.stories;
  assert.equal(shepherd!.status, "mapped");
  assert.equal(shepherd!.new, 0);
  assert.equal(wallet!.status, "unmatched");
  assert.equal(wallet!.new, null);
  // The two Kotzker stories sit in each other's time window; the text decides.
  assert.equal(candle!.status, "mapped");
  assert.equal(candle!.new, 1);
  assert.equal(lamp!.status, "mapped");
  assert.equal(lamp!.new, 2);
  assert.ok(candle!.candidates.length >= 2);
  // The new bar mitzvah story stays unlinked.
  assert.ok(!r.stories.some((m) => m.new === 3));
  // Insight moved slightly and reworded -> mapped.
  assert.equal(r.insights[0]!.status, "mapped");
  assert.equal(r.insights[0]!.new, 0);
});

test("stories: two close candidates with near-equal similarity -> review, not a guess", () => {
  const span = (start: number, end: number) => ({ recordingId: REC, start, end });
  const item = (start: number, end: number, text: string) => ({ span: span(start, end), text, label: text });
  const res = matchItems(
    [item(100, 160, "The Kotzker Rebbe sat in silence at midnight by the candle")],
    [item(100, 130, "The Kotzker Rebbe sat in silence at midnight"), item(130, 165, "The Kotzker Rebbe sat at midnight by the candle")],
  );
  assert.equal(res[0]!.status, "review");
  assert.equal(res[0]!.new, null);
  assert.equal(res[0]!.candidates.length, 2);
  // Borderline similarity -> review; unrelated -> unmatched.
  const borderline = matchItems([item(0, 60, "The Kotzker Rebbe and the candle at midnight in Kotzk")], [item(0, 60, "A candle burned in the window all night long, every night")]);
  assert.equal(borderline[0]!.status, "review");
  const none = matchItems([item(0, 60, "The Kotzker Rebbe and the candle")], [item(40, 100, "Bar mitzvah boy at the Kosel")]);
  assert.equal(none[0]!.status, "unmatched");
  // Reworded beyond token overlap but covering the same time -> review with that candidate first.
  const reworded = matchItems(
    [item(400, 535, "He measures the battle against the definition of Moshiach: only a king of the house of David")],
    [item(330, 370, "Fear of a false geulah"), item(378, 535, "The opposition was a fight for the pure geulah, not politics")],
  );
  assert.equal(reworded[0]!.status, "review");
  assert.equal(reworded[0]!.candidates[0]!.index, 1);
  // Two old items accepting the same new item: the better one keeps it.
  const claimed = matchItems(
    [item(0, 60, "Reb Zusha and the poor widow on erev Shabbos"), item(0, 60, "Reb Zusha and the widow")],
    [item(0, 60, "Reb Zusha and the poor widow on erev Shabbos")],
  );
  assert.equal(claimed[0]!.status, "mapped");
  assert.equal(claimed[1]!.status, "review");
});

test("sources: matched by normalized work/ref, time breaks ties, ids carried, unmatched new -> null", () => {
  const r = remapShiur(OLD, NEW);
  // Tanya ch. 18 -> new 1 (case/punctuation differ); the two Tehillim 23:1 go to the nearest in time.
  assert.deepEqual(r.sources, [1, 2, 0]);
  assert.deepEqual(remapSourceWorkIds(["tanya", "tehillim", "tehillim"], r.sources, 4), ["tehillim", "tanya", "tehillim", null]);
  // Pass 2: same work, one ref missing, overlapping in time.
  const span = (start: number, end: number) => ({ recordingId: REC, start, end });
  assert.deepEqual(
    matchSources([{ work: "Zohar", ref: "Zohar 1:1a", span: span(10, 20) }, { work: "Zohar", ref: null, span: span(500, 510) }], [{ work: "Zohar", ref: null, span: span(12, 25) }]),
    [0, null],
  );
  // Pass 3: spelling and word-order variants of one work, in the time window, with compatible refs.
  assert.deepEqual(
    matchSources(
      [
        { work: "Sefer Chareidim", ref: null, span: span(30, 100) },
        { work: "Rambam, Mishneh Torah", ref: "Hilchos Melachim 11:4", span: span(400, 527) },
        { work: "Sefer HaMitzvos of the Rambam", ref: "Sefer HaMitzvos, positive commandment 1", span: span(889, 1161) },
        { work: "Halachos Gedolos", ref: null, span: span(859, 863) },
      ],
      [
        { work: "Sefer Charedim", ref: null, span: span(30, 108) },
        { work: "Rambam, Mishneh Torah", ref: "Rambam, Hilchos Melachim 11:4", span: span(389, 501) },
        { work: "Ramban's glosses on Sefer HaMitzvos", ref: "Ramban's glosses on Sefer HaMitzvos, Positive Commandment 1", span: span(741, 967) },
        { work: "Rambam, Sefer HaMitzvos", ref: "Sefer HaMitzvos, Positive Commandment 1", span: span(734, 899) },
        { work: "Sefer Mitzvos Gadol", ref: null, span: span(859, 863) },
      ],
    ),
    [0, 1, 3, null],
  );
});

test("section refs: a noise/singing new section never receives an old section's reference", () => {
  const span = (start: number, end: number) => ({ recordingId: REC, start, end });
  // The old section mostly overlaps a singing stretch; the reference goes to the main section instead.
  const m = mapSections([span(0, 300)], [span(0, 200), span(200, 300)], ["singing", "main"]);
  assert.deepEqual(m.forOld, [1]);
  // With only noise/singing to land on, the reference is dropped.
  assert.deepEqual(mapSections([span(0, 300)], [span(0, 300)], ["noise"]).forOld, [null]);
});

test("section refs: every ref is remapped before dedup, so an old index never collides with a new one", () => {
  // forOld[0] = 2 and forOld[2] = 3: {X,0} becomes {X,2} and {X,2} becomes {X,3}; both survive.
  const forOld = [2, null, 3];
  const concept = {
    exampleRefs: [
      { shiurId: "X", sectionIndex: 0 },
      { shiurId: "Y", sectionIndex: 0 },
      { shiurId: "X", sectionIndex: 2 },
      { shiurId: "X", sectionIndex: 1 },
    ],
  };
  const other = { exampleRefs: [{ shiurId: "Y", sectionIndex: 5 }] };
  assert.deepEqual(remapSectionRefs([concept, other], "X", forOld), { moved: 2, dropped: 1 });
  assert.deepEqual(concept.exampleRefs, [
    { shiurId: "X", sectionIndex: 2 },
    { shiurId: "Y", sectionIndex: 0 },
    { shiurId: "X", sectionIndex: 3 },
  ]);
  assert.deepEqual(other.exampleRefs, [{ shiurId: "Y", sectionIndex: 5 }]);
  // Two old sections merged into one new section leave one ref.
  const merged = { exampleRefs: [{ shiurId: "X", sectionIndex: 0 }, { shiurId: "X", sectionIndex: 1 }] };
  remapSectionRefs([merged], "X", [4, 4]);
  assert.deepEqual(merged.exampleRefs, [{ shiurId: "X", sectionIndex: 4 }]);
});

test("decisions: all are applied before the one-to-one check, so a swap is accepted", () => {
  const im = (old: number, nw: number | null): ItemMatch => ({ old, status: nw === null ? "unmatched" : "mapped", new: nw, sim: 0.5, reason: "", candidates: [] });
  const counts = { stories: 0, insights: 3 };
  const swap = { stories: [], insights: [im(0, 0), im(1, 1), im(2, null)] };
  const d = (old: number, nw: number | null) => ({ shiurId: "t", kind: "insight" as const, old, new: nw });
  assert.deepEqual(applyDecisions(swap, [d(0, 1), d(1, 0)], counts), []);
  assert.deepEqual(
    swap.insights.map((m) => [m.status, m.new]),
    [["mapped", 1], ["mapped", 0], ["unmatched", null]],
  );
  // A decision onto a new item another mapped item keeps is rejected.
  const clash = { stories: [], insights: [im(0, 0), im(1, 1), im(2, null)] };
  assert.equal(applyDecisions(clash, [d(2, 1)], counts).length, 1);
  // Out of range.
  assert.equal(applyDecisions({ stories: [], insights: [im(0, 0)] }, [d(0, 3)], counts).length, 1);
  assert.equal(applyDecisions({ stories: [], insights: [im(0, 0)] }, [d(5, 0)], counts).length, 1);
});
