/** Pure parts of the shiur page's resume store (lib/resume-store.ts, scripts/continue.ts). */
import { describe, expect, it } from "vitest";
import { RESUME_MARGIN, RESUME_MAX, parseResume, withPosition } from "../src/lib/resume-store.ts";
import { resumeAt } from "../src/scripts/continue.ts";

describe("parseResume", () => {
  it("reads a map of positive finite seconds and drops anything else", () => {
    expect(parseResume('{"a":120,"b":-1,"c":"x","d":0,"e":45.5}')).toEqual({ a: 120, e: 45.5 });
  });

  it("reads null, malformed JSON, arrays and scalars as empty", () => {
    expect(parseResume(null)).toEqual({});
    expect(parseResume("{")).toEqual({});
    expect(parseResume("[1,2]")).toEqual({});
    expect(parseResume("7")).toEqual({});
  });
});

describe("withPosition", () => {
  it("keeps a position past the opening margin, floored, as the newest entry", () => {
    const m = withPosition({ a: 100, b: 200 }, "a", 754.9, 3600);
    expect(m).toEqual({ b: 200, a: 754 });
    expect(Object.keys(m)).toEqual(["b", "a"]);
  });

  it("forgets the shiur at the start, near the end, and when cleared", () => {
    expect(withPosition({ a: 100 }, "a", RESUME_MARGIN - 1, 3600)).toEqual({});
    expect(withPosition({ a: 100 }, "a", 3600 - RESUME_MARGIN + 1, 3600)).toEqual({});
    expect(withPosition({ a: 100, b: 5 }, "a", null, 3600)).toEqual({ b: 5 });
  });

  it("keeps a position when the total is not known yet", () => {
    expect(withPosition({}, "a", 500, 0)).toEqual({ a: 500 });
  });

  it("keeps only the newest entries", () => {
    const full = Object.fromEntries(Array.from({ length: RESUME_MAX }, (_, i) => [`s${i}`, 100]));
    const m = withPosition(full, "new", 300, 0);
    expect(Object.keys(m)).toHaveLength(RESUME_MAX);
    expect(m["s0"]).toBeUndefined();
    expect(m["new"]).toBe(300);
  });
});

describe("resumeAt", () => {
  it("gives the time itself for a one-part shiur", () => {
    expect(resumeAt([0], 754)).toEqual({ index: 0, part: null, local: 754 });
  });

  it("finds the part and the time within it", () => {
    expect(resumeAt([0, 1855.5], 2400)).toEqual({ index: 1, part: 2, local: 544.5 });
    expect(resumeAt([0, 1855.5], 100)).toEqual({ index: 0, part: 1, local: 100 });
  });
});
