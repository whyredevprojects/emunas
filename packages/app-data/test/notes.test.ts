import { describe, expect, it } from "vitest";
import type { LayerWork, PublicShiur, PublicSource } from "@emunas/corpus/public";
import { notesOf, sourceLabel } from "../src/notes.ts";

const text = (s: string) => ({ en: s, yi: s });
const moment = (id: string, t: number | null, end: number | null = null) => ({ id, text: text(id), t, end });
const source = (idx: number, t: number, over: Partial<PublicSource> = {}): PublicSource => ({
  idx,
  id: `s~src${idx}`,
  work: "Tanya",
  workKey: "tanya",
  ref: null,
  sefariaRef: null,
  resolution: "resolved",
  mention: "quoted",
  t,
  ...over,
});
const work = (titleHe: string) => ({ titleHe }) as LayerWork;

/** Two recordings, 100 s and 50 s. */
function twoParts(): PublicShiur {
  const chapter = (idx: number, recordingId: string, t: number, end: number) =>
    ({ idx, id: `s~s${idx}`, recordingId, t, end, title: text(`c${idx}`), summary: text(""), kind: "main", catalogTopicIdx: [], sub: [] }) as const;
  const block = (sectionIndex: number, t: number, src: number[]) => ({ sectionIndex, heading: null, paragraphs: [{ id: "", text: `p${sectionIndex}`, src, t, end: t + 5 }] });
  const writeup = [block(0, 10, [0]), block(1, 100, [1, 0]), block(2, 140, [])];
  const recording = (id: string, order: number, offset: number, duration: number) =>
    ({ id, order, offset, duration, transcript: { eligible: false }, audioUrl: `https://media.test/${id}.mp3`, cleanedUrl: null, playable: true }) as unknown as PublicShiur["recordings"][number];
  return {
    id: "s",
    recordings: [recording("a", 0, 0, 100), recording("b", 1, 100, 50)],
    notes: {
      summary: { oneLiner: text("one"), abstract: text("abstract"), keyPoints: [moment("k0", 20, 30), moment("k1", 100, 200)] },
      chapters: [chapter(0, "a", 0, 100), chapter(1, "b", 100, 130), chapter(2, "b", 130, 150)],
      skip: [],
      sources: [source(0, 5), source(1, 110)],
      insights: [moment("untimed", null)],
      takeaways: [],
      questions: [{ id: "q", q: text("q"), a: text("a"), tq: 90, ta: 105 }],
      stories: [],
      writeup: { en: writeup, yi: writeup },
    },
  } as unknown as PublicShiur;
}

describe("notesOf", () => {
  const [a, b] = notesOf(twoParts(), new Map());

  it("gives each part its own items, timed from the part's start", () => {
    expect([a!.id, b!.id]).toEqual(["s-part-1", "s-part-2"]);
    expect(a!.keyPoints.map((k) => [k.text.en, k.t, k.end])).toEqual([["k0", 20, 30]]);
    // Clamped to the part's length.
    expect(b!.keyPoints.map((k) => [k.text.en, k.t, k.end])).toEqual([["k1", 0, 50]]);
    expect(b!.chapters.map((c) => [c.t, c.end])).toEqual([[0, 30], [30, 50]]);
  });

  it("points the write-up at the part's own chapters and sources", () => {
    expect(b!.writeup.en!.map((x) => x.chapter)).toEqual([0, 1]);
    // Source 0 is heard in part 1 but cited in part 2.
    expect(b!.sources).toHaveLength(2);
    expect(b!.writeup.en![0]!.paragraphs[0]!.sources).toEqual([1, 0]);
    expect(a!.sources).toHaveLength(1);
  });

  it("drops the time of an answer given in a later part", () => {
    expect(a!.questions[0]).toMatchObject({ t: 90 });
    expect(a!.questions[0]).not.toHaveProperty("answerAt");
    expect(b!.questions).toEqual([]);
  });

  it("keeps an untimed item in every part", () => {
    expect([a, b].map((n) => n!.insights[0]!.t)).toEqual([0, 0]);
  });

  it("keeps the shiur id for a single recording, and gives none without notes", () => {
    const { notes, ...rest } = twoParts();
    const one = { ...rest, recordings: rest.recordings.slice(0, 1) };
    expect(notesOf({ ...one, notes: notes! }, new Map())[0]!.id).toBe("s");
    expect(notesOf(one, new Map())).toEqual([]);
  });
});

describe("sourceLabel", () => {
  it("uses the Hebrew reference where Sefaria's parses", () => {
    expect(sourceLabel(source(0, 0, { ref: "Bereishis 12:6", sefariaRef: "Genesis 12:6" }), undefined)).toEqual({
      en: "Bereishis 12:6",
      yi: "בראשית יב, ו",
      he: "בראשית יב, ו",
    });
  });

  it("names the commentator, whichever way the work is titled", () => {
    const rashi = source(0, 0, { work: "Rashi", ref: "Rashi on Bereishis 1:1", sefariaRef: "Rashi on Genesis 1:1" });
    for (const title of ["רש״י", "רש״י על בראשית"]) expect(sourceLabel(rashi, work(title)).he).toBe("רש״י על בראשית א, א");
    expect(sourceLabel(rashi, undefined)).toEqual({ en: "Rashi on Bereishis 1:1" });
  });

  it("does not lose a chapter it cannot translate", () => {
    expect(sourceLabel(source(0, 0, { ref: "Tanya ch. 29" }), work("תניא"))).toEqual({ en: "Tanya ch. 29" });
    expect(sourceLabel(source(0, 0), work("תניא")).he).toBe("תניא");
  });
});
