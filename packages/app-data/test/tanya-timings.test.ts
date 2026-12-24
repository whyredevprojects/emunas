import { describe, expect, it } from "vitest";
import timings from "../tanya-timings.json" with { type: "json" };
import { tanyaTimingsOf } from "../src/tanya-timings.ts";
import type { AppClass } from "../src/types.ts";

const cls = (id: string, duration: number) => ({ id, duration }) as AppClass;
const line = (start: number, end: number) => ({ line: "usvuu2g7", chapter: 1, start, end, confidence: 1, from: 0 });

describe("tanyaTimingsOf", () => {
  it("keeps ids and times only, and drops a class the app doesn't have", () => {
    const file = { classes: [{ id: "a", lines: [line(1, 2)] }, { id: "gone", lines: [line(1, 2)] }] };
    expect(tanyaTimingsOf(file, [cls("a", 10)]).classes).toEqual([
      { id: "a", readings: [{ line: "usvuu2g7", chapter: 1, t: 1, end: 2, confidence: 1 }] },
    ]);
  });

  it("ends a reading with its recording, and refuses one that starts after it", () => {
    expect(tanyaTimingsOf({ classes: [{ id: "a", lines: [line(9, 11)] }] }, [cls("a", 10)]).classes[0]!.readings[0]!.end).toBe(10);
    expect(() => tanyaTimingsOf({ classes: [{ id: "a", lines: [line(11, 12)] }] }, [cls("a", 10)])).toThrow(/outside/);
  });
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
