import { describe, expect, it } from "vitest";
import type { Event } from "../src/events.ts";
import { BLOB_COLUMNS, COLUMN_MAP, DOUBLE_COLUMNS, parseUA, sqlColumn, toPoint, type PointContext } from "../src/server.ts";

const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const ctx: PointContext = { site: "library", ui: "yi", country: "US", ua: CHROME, visitorHash: "0123456789abcdef" };

describe("toPoint", () => {
  it("lays out the documented columns", () => {
    expect(BLOB_COLUMNS).toEqual(["name", "site", "ui", "path", "id", "k1", "k2", "k3", "country", "deviceType", "browserName", "k4", "vh"]);
    expect(DOUBLE_COLUMNS).toEqual(["v1", "v2", "weight", "v3"]);
    const ev = { n: "play_start", p: "/yi/shiur/abc/", id: "abc", version: "c", resume: true, from: "s/:shiurId" } as Event;
    expect(toPoint(ev, ctx)).toEqual({
      indexes: ["library"],
      blobs: ["play_start", "library", "yi", "/yi/shiur/abc/", "abc", "c", "s/:shiurId", "", "US", "desktop", "Chrome", "", "0123456789abcdef"],
      doubles: [1, 0, 1, 0],
    });
  });
  it("maps search buckets to k1–k4, v1 and v2, with no query column", () => {
    const ev = { n: "search", p: "/en/search/", results: "0", qlen: "3-5", zero: true, mode: "pagefind", filters: 2, script: "he" } as Event;
    const pt = toPoint(ev, ctx);
    expect(pt.blobs.slice(5, 8)).toEqual(["0", "3-5", "pagefind"]);
    expect(pt.blobs[11]).toBe("he");
    expect(pt.blobs).toHaveLength(BLOB_COLUMNS.length);
    expect(pt.doubles).toEqual([1, 2, 1, 0]);
    expect(Object.keys(COLUMN_MAP["search"] ?? {}).sort()).toEqual(["filters", "mode", "qlen", "results", "script", "zero"]);
  });
  it("puts the visit flags in v1–v3 and since in k1", () => {
    const ev = { n: "visit", p: "/", d: true, w: true, m: false, since: "2-7d" } as Event;
    const pt = toPoint(ev, ctx);
    expect(pt.doubles).toEqual([1, 1, 1, 0]);
    expect(pt.blobs[5]).toBe("2-7d");
    expect(COLUMN_MAP["visit"]).toEqual({ d: "double1", w: "double2", m: "double4", since: "blob6" });
  });
  it("writes file_download for home", () => {
    const ev = { n: "file_download", p: "/files/essays/noach.pdf", id: "essays/noach.pdf", ref: "library.emunas.com" } as Event;
    const pt = toPoint(ev, { site: "home", ui: null, country: null, ua: null, visitorHash: null });
    expect(pt.blobs).toEqual(["file_download", "home", "", "/files/essays/noach.pdf", "essays/noach.pdf", "library.emunas.com", "", "", "", "", "", "", ""]);
  });
  it("sets vh only from a well-formed server hash", () => {
    const ev = { n: "listen_end", p: "/", id: "a" } as Event;
    for (const visitorHash of [null, "short", "0123456789ABCDEF", "0123456789abcdef0", "zzzzzzzzzzzzzzzz"]) {
      expect(toPoint(ev, { ...ctx, visitorHash }).blobs[12]).toBe("");
    }
  });
  it("keeps a valid country only, and never the raw user agent", () => {
    const ev = { n: "listen_end", p: "/", id: "a" } as Event;
    expect(toPoint(ev, { ...ctx, country: "T1" }).blobs[8]).toBe("");
    expect(toPoint(ev, ctx).blobs).not.toContain(CHROME);
  });
  it("names SQL columns", () => {
    expect(sqlColumn("vh")).toBe("blob13");
    expect(sqlColumn("weight")).toBe("double3");
  });
});

describe("parseUA", () => {
  it.each([
    [CHROME, "desktop", "Chrome"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1", "mobile", "Safari"],
    ["Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/604.1", "tablet", "Safari"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0", "desktop", "Firefox"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0", "desktop", "Edge"],
    ["Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36", "mobile", "Chrome"],
  ])("%s", (ua, deviceType, browserName) => {
    expect(parseUA(ua)).toEqual({ deviceType, browserName });
  });
});
