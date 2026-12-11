import { describe, expect, it } from "vitest";
import { VISIT_KEY } from "../src/events.ts";
import { forgetVisit, recordVisit, utcDay, visitFlags, visitProps, type StorageLike } from "../src/visit.ts";

const at = (iso: string) => new Date(`${iso}T12:00:00Z`);
const flags = (last: string | null, now: string) => {
  const f = visitFlags(last, at(now));
  return [f.day, f.week, f.month];
};
const since = (last: string | null, now: string) => visitFlags(last, at(now)).since;

class MemStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}
const throwing: StorageLike = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {
    throw new Error("SecurityError");
  },
};

describe("visitFlags", () => {
  it("first visit: all three, since first", () => {
    expect(visitFlags(null, at("2026-12-11"))).toEqual({ day: true, week: true, month: true, since: "first" });
  });
  it("same day: none", () => {
    expect(flags("2026-12-11", "2026-12-11")).toEqual([false, false, false]);
    expect(since("2026-12-11", "2026-12-11")).toBe("today");
  });
  it("next day in the same ISO week: day only", () => {
    // 2026-12-07 is a Monday
    expect(flags("2026-12-07", "2026-12-08")).toEqual([true, false, false]);
    expect(flags("2026-12-07", "2026-12-13")).toEqual([true, false, false]); // Sunday
  });
  it("across a Monday: week", () => {
    expect(flags("2026-12-13", "2026-12-14")).toEqual([true, true, false]);
  });
  it("across a month boundary: month", () => {
    // Wed 2026-09-30 → Thu 2026-10-01: same ISO week, new month
    expect(flags("2026-09-30", "2026-10-01")).toEqual([true, false, true]);
    expect(since("2026-09-30", "2026-10-01")).toBe("1d");
  });
  it("across a year boundary", () => {
    // Thu 2026-12-31 → Fri 2027-01-01: ISO week 53 of 2026 continues; new month
    expect(flags("2026-12-31", "2027-01-01")).toEqual([true, false, true]);
    expect(since("2026-12-31", "2027-01-01")).toBe("1d");
    // Sun 2027-01-03 (still ISO 2026-W53) → Mon 2027-01-04 (2027-W01)
    expect(flags("2027-01-03", "2027-01-04")).toEqual([true, true, false]);
  });
  it("ISO week 1 that starts in the previous year", () => {
    // Mon 2024-12-30 is 2025-W01; Wed 2025-01-01 is the same week
    expect(flags("2024-12-30", "2025-01-01")).toEqual([true, false, true]);
    // Sun 2024-12-29 is 2024-W52
    expect(flags("2024-12-29", "2024-12-30")).toEqual([true, true, false]);
  });
  it("the same weekday a year apart is a new week", () => {
    expect(flags("2025-12-11", "2026-12-11")).toEqual([true, true, true]);
  });
  it.each(["garbage", "", "2026-13-01", "2026-02-30", "2026-1-1", "12/11/2026", '{"d":1}'])("corrupt %j: a first visit", (v) => {
    expect(visitFlags(v, at("2026-12-11"))).toEqual({ day: true, week: true, month: true, since: "first" });
  });
  it("a future date (clock skew): today", () => {
    expect(visitFlags("2027-01-05", at("2026-12-11"))).toEqual({ day: false, week: false, month: false, since: "today" });
  });
  it("buckets the days since the last visit", () => {
    const now = "2026-12-31";
    expect(since("2026-12-30", now)).toBe("1d");
    expect(since("2026-12-29", now)).toBe("2-7d");
    expect(since("2026-12-24", now)).toBe("2-7d");
    expect(since("2026-12-23", now)).toBe("8-30d");
    expect(since("2026-12-01", now)).toBe("8-30d");
    expect(since("2026-11-30", now)).toBe("31d+");
    expect(since("2020-01-01", now)).toBe("31d+");
  });
  it("buckets across month and year boundaries in UTC calendar days", () => {
    expect(since("2026-11-30", "2026-12-07")).toBe("2-7d");
    expect(since("2026-12-25", "2027-01-02")).toBe("8-30d");
    expect(since("2026-12-02", "2027-01-01")).toBe("8-30d");
    expect(since("2026-12-01", "2027-01-01")).toBe("31d+");
  });
  it("counts UTC days, not local hours", () => {
    expect(visitFlags("2026-12-10", new Date("2026-12-11T00:00:01Z")).since).toBe("1d");
    expect(visitFlags("2026-12-11", new Date("2026-12-11T23:59:59Z")).since).toBe("today");
  });
});

describe("recordVisit", () => {
  it("stores today's UTC date and returns the flags", () => {
    const s = new MemStorage();
    expect(recordVisit(s, at("2026-12-11"))?.since).toBe("first");
    expect(s.map.get(VISIT_KEY)).toBe("2026-12-11");
    expect(recordVisit(s, at("2026-12-11"))).toEqual({ day: false, week: false, month: false, since: "today" });
    expect(recordVisit(s, at("2026-12-12"))?.since).toBe("1d");
    expect([...s.map.keys()]).toEqual([VISIT_KEY]);
  });
  it("overwrites a corrupt or future value with today", () => {
    const s = new MemStorage();
    s.setItem(VISIT_KEY, "2099-01-01");
    recordVisit(s, at("2026-12-11"));
    expect(s.getItem(VISIT_KEY)).toBe("2026-12-11");
  });
  it("storage missing or throwing: no flags, no visit row", () => {
    expect(recordVisit(null, at("2026-12-11"))).toBeNull();
    expect(recordVisit(undefined, at("2026-12-11"))).toBeNull();
    expect(recordVisit(throwing, at("2026-12-11"))).toBeNull();
    const readOnly = new MemStorage();
    readOnly.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(recordVisit(readOnly, at("2026-12-11"))).toBeNull();
  });
  it("forgetVisit removes the key and never throws", () => {
    const s = new MemStorage();
    recordVisit(s, at("2026-12-11"));
    forgetVisit(s);
    expect(s.map.size).toBe(0);
    expect(() => forgetVisit(throwing)).not.toThrow();
    expect(() => forgetVisit(null)).not.toThrow();
  });
  it("utcDay and visitProps carry no date to the wire", () => {
    expect(utcDay(new Date("2026-12-11T23:30:00-05:00"))).toBe("2026-12-12");
    expect(visitProps({ day: true, week: false, month: true, since: "8-30d" })).toEqual({ d: true, w: false, m: true, since: "8-30d" });
  });
});
