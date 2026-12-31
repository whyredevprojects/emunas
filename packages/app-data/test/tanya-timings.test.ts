import { describe, expect, it } from "vitest";
import timings from "../tanya-timings.json" with { type: "json" };
import starts from "../tanya-starts.json" with { type: "json" };
import { tanyaTimingsOf } from "../src/tanya-timings.ts";
import type { AppClass } from "../src/types.ts";

const cls = (id: string, duration: number) => ({ id, duration }) as AppClass;
const line = (start: number, end: number) => ({ line: "usvuu2g7", chapter: 1, start, end, confidence: 1, from: 0 });

const none = { classes: [] };

describe("tanyaTimingsOf", () => {
  it("keeps ids and times only, and drops a class the app doesn't have", () => {
    const file = { classes: [{ id: "a", lines: [line(1, 2)] }, { id: "gone", lines: [line(1, 2)] }] };
    expect(tanyaTimingsOf(file, none, [cls("a", 10)]).classes).toEqual([
      { id: "a", readings: [{ line: "usvuu2g7", chapter: 1, t: 1, end: 2, confidence: 1 }] },
    ]);
  });

  it("ends a reading with its recording, and refuses one that starts after it", () => {
    expect(tanyaTimingsOf({ classes: [{ id: "a", lines: [line(9, 11)] }] }, none, [cls("a", 10)]).classes[0]!.readings[0]!.end).toBe(10);
    expect(() => tanyaTimingsOf({ classes: [{ id: "a", lines: [line(11, 12)] }] }, none, [cls("a", 10)])).toThrow(/outside/);
  });

  it("says where the chapters of a class without timings begin", () => {
    const at = (...s: number[]) => ({ classes: [{ id: "a", chapters: s.map((start, i) => ({ chapter: i, start, why: "test" })) }] });
    expect(tanyaTimingsOf(none, at(0, 5), [cls("a", 10)]).starts).toEqual([{ id: "a", chapters: [{ chapter: 0, t: 0 }, { chapter: 1, t: 5 }] }]);
    expect(tanyaTimingsOf(none, at(0, 5), []).starts).toEqual([]);
    expect(() => tanyaTimingsOf(none, at(0, 11), [cls("a", 10)])).toThrow(/outside/);
    expect(() => tanyaTimingsOf(none, at(5, 5), [cls("a", 10)])).toThrow(/order/);
    expect(() => tanyaTimingsOf({ classes: [{ id: "a", lines: [line(1, 2)] }] }, at(0, 5), [cls("a", 10)])).toThrow(/has timings/);
  });
});

it("the committed starts give the introduction and chapter 18 of the class on both", () => {
  expect(starts.classes.find((c) => c.id === "yi-tanya-2-01")!.chapters.map((c) => [c.chapter, c.start])).toEqual([[0, 306.16], [18, 632.24]]);
  for (const c of starts.classes) expect(c.chapters.length, c.id).toBeGreaterThan(1);
});

it("the committed timings are in order and name real chapters", () => {
  expect(timings.classes.length).toBeGreaterThan(40);
  for (const c of timings.classes) {
    expect(c.lines.map((l) => l.start), c.id).toEqual(c.lines.map((l) => l.start).sort((a, b) => a - b));
    for (const l of c.lines) {
      expect(l.line, c.id).toMatch(/^[a-z0-9]{8}$/);
      expect(l.chapter, c.id).toBeGreaterThanOrEqual(0);
      expect(l.chapter, c.id).toBeLessThanOrEqual(53);
      expect(l.end, c.id).toBeGreaterThanOrEqual(l.start);
    }
  }
});
