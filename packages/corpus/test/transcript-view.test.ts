import { describe, expect, it } from "vitest";
import {
  PLAY_LEAD_SEC,
  activeCueIndex,
  parsePublicTranscript,
  transcriptParagraphs,
  type PublicTranscriptFile,
} from "../src/transcript-view.ts";

const REC = "y-synthetic-view-01";
const file = (over: Partial<PublicTranscriptFile> = {}): PublicTranscriptFile => ({
  schemaVersion: 1,
  recordingId: REC,
  quality: "high-asr",
  lang: "yi",
  version: "0123456789abcdef",
  cues: [[0, 2, "synthetic one"]],
  gaps: [],
  ...over,
});

describe("parsePublicTranscript", () => {
  it("accepts the public shape for the right id", () => {
    expect(parsePublicTranscript(file(), REC)).toEqual(file());
    expect(parsePublicTranscript(file({ lang: null, gaps: [[3, 5]] }), REC)?.lang).toBeNull();
  });

  it.each([
    ["not an object", []],
    ["wrong id", file({ recordingId: "y-other" })],
    ["missing gaps", (({ gaps: _g, ...rest }) => rest)(file())],
    ["extra key", { ...file(), model: "sofer.ai/v1" }],
    ["bad quality", { ...file(), quality: "asr" }],
    ["bad version", file({ version: "xyz" })],
    ["bad cue", { ...file(), cues: [[0, 1]] }],
    ["negative time", { ...file(), cues: [[-1, 1, "x"]] }],
    ["gap with a count", { ...file(), gaps: [[1, 2, 3]] }],
    ["schemaVersion", { ...file(), schemaVersion: 2 }],
  ])("rejects %s", (_name, body) => {
    expect(parsePublicTranscript(body, REC)).toBeNull();
  });
});

describe("transcriptParagraphs", () => {
  it("adds the offset to every time", () => {
    const p = transcriptParagraphs(file({ cues: [[1, 2, "a"], [3, 4, "b"]], gaps: [] }), 100);
    expect(p).toEqual([{ start: 101, cues: [{ t: 101, end: 102, text: "a" }, { t: 103, end: 104, text: "b" }], gapBefore: null }]);
  });

  it("breaks after a sentence end once the paragraph is 30 s long, not before", () => {
    const p = transcriptParagraphs(
      file({
        cues: [
          [0, 10, "short sentence."],
          [10, 31, "now long enough?"],
          [31, 40, "next paragraph"],
          [40, 70, "still going ׃"],
          [70, 72, "third"],
        ],
      }),
      0,
    );
    expect(p.map((x) => x.cues.map((c) => c.text))).toEqual([
      ["short sentence.", "now long enough?"],
      ["next paragraph", "still going ׃"],
      ["third"],
    ]);
  });

  it("caps a paragraph at 75 s without a sentence end", () => {
    const cues: [number, number, string][] = [];
    for (let s = 0; s < 200; s += 10) cues.push([s, s + 10, `phrase ${s}`]);
    const p = transcriptParagraphs(file({ cues }), 0);
    expect(p.map((x) => x.start)).toEqual([0, 80, 160]);
    for (const para of p) expect(para.cues.at(-1)!.t - para.start).toBeLessThan(75);
  });

  it("starts a paragraph at every flagged gap and attaches it (joined) as gapBefore", () => {
    const p = transcriptParagraphs(
      file({
        cues: [[0, 5, "a"], [5, 10, "b"], [20, 25, "c"], [25, 30, "d"]],
        gaps: [[10, 13], [14, 19]],
      }),
      50,
    );
    expect(p).toHaveLength(2);
    expect(p[0]!.gapBefore).toBeNull();
    expect(p[1]).toMatchObject({ start: 70, gapBefore: [60, 69] });
    expect(p[1]!.cues.map((c) => c.text)).toEqual(["c", "d"]);
  });

  it("a gap after the last phrase becomes a last paragraph with no phrases", () => {
    const p = transcriptParagraphs(file({ cues: [[0, 5, "a"]], gaps: [[6, 9]] }), 0);
    expect(p).toEqual([
      { start: 0, cues: [{ t: 0, end: 5, text: "a" }], gapBefore: null },
      { start: 6, cues: [], gapBefore: [6, 9] },
    ]);
  });

  it("each recording starts its own paragraphs (one call per recording)", () => {
    const a = transcriptParagraphs(file({ cues: [[0, 5, "a"]] }), 0);
    const b = transcriptParagraphs(file({ cues: [[0, 5, "b"]] }), 600);
    expect([...a, ...b].map((x) => x.start)).toEqual([0, 600]);
  });

  it("an empty file gives no paragraphs", () => {
    expect(transcriptParagraphs(file({ cues: [], gaps: [] }), 0)).toEqual([]);
  });
});

describe("activeCueIndex", () => {
  const starts = [0, 5, 10, 20];
  it("is the last start at or before now", () => {
    expect(activeCueIndex(starts, -1)).toBe(-1);
    expect(activeCueIndex(starts, 0)).toBe(0);
    expect(activeCueIndex(starts, 9.99)).toBe(1);
    expect(activeCueIndex(starts, 10)).toBe(2);
    expect(activeCueIndex(starts, 15)).toBe(2);
    expect(activeCueIndex(starts, 1e6)).toBe(3);
    expect(activeCueIndex([], 3)).toBe(-1);
  });

  it("lead-in is 1.5 s", () => {
    expect(PLAY_LEAD_SEC).toBe(1.5);
  });
});
