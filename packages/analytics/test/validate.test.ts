import { UI_LANGS } from "@emunas/i18n";
import { describe, expect, it } from "vitest";
import { MAX_BATCH_EVENTS, MAX_BODY_BYTES } from "../src/events.ts";
import { parseBatch, parseEvent } from "../src/validate.ts";

const batch = (ev: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ v: 1, ui: "en", ev, ...extra });
const play = { n: "play_start", p: "/en/shiur/abc/", id: "abc", version: "c", resume: true };
const search = { n: "search", p: "/en/search/", results: "2-5", qlen: "6-12", zero: false };

describe("parseBatch: envelope", () => {
  it("accepts a good batch", () => {
    expect(parseBatch("library", batch([play]))).toEqual({ ui: "en", ev: [play] });
  });
  it("accepts every UI language and nothing else", () => {
    for (const ui of UI_LANGS) expect(parseBatch("library", JSON.stringify({ v: 1, ui, ev: [play] }))?.ui).toBe(ui);
    for (const ui of ["fr", "EN", "", null, 1]) expect(parseBatch("library", JSON.stringify({ v: 1, ui, ev: [play] }))).toBeNull();
  });
  it.each([
    ["not JSON", "{"],
    ["an array", JSON.stringify([play])],
    ["wrong version", JSON.stringify({ v: 2, ui: "en", ev: [play] })],
    ["no events", batch([])],
    ["ev not an array", JSON.stringify({ v: 1, ui: "en", ev: play })],
    ["too many events", batch(Array.from({ length: MAX_BATCH_EVENTS + 1 }, () => play))],
    ["an unknown envelope key", batch([play], { tab: "abc123" })],
    ["a client visitor hash in the envelope", batch([play], { vh: "0123456789abcdef" })],
    ["a bad site id", batch([play], { s: "evil" })],
    ["an oversized body", batch([{ ...play, pad: "x".repeat(MAX_BODY_BYTES) }])],
  ])("rejects %s", (_label, body) => {
    expect(parseBatch("library", body)).toBeNull();
  });
  it("counts the body in UTF-8 bytes", () => {
    const body = batch([{ ...play, x: "א".repeat(2100) }]);
    expect(body.length).toBeLessThan(MAX_BODY_BYTES);
    expect(parseBatch("library", body)).toBeNull();
  });
  it("ignores a valid `s`: the site comes from the Worker", () => {
    expect(parseBatch("library", batch([play], { s: "analyze" }))?.ev).toEqual([play]);
  });
});

describe("parseBatch: events", () => {
  const one = (e: Record<string, unknown>, site: "home" | "library" | "analyze" = "library") => parseBatch(site, batch([e]))?.ev ?? null;

  it("drops a bad event and keeps the rest", () => {
    expect(parseBatch("library", batch([{ n: "nope", p: "/" }, play]))?.ev).toEqual([play]);
  });
  it.each([
    ["an unknown name", { n: "nope", p: "/" }],
    ["an unknown key", { ...play, extra: 1 }],
    ["a client visitor hash", { ...play, vh: "0123456789abcdef" }],
    ["a client visitorHash", { ...play, visitorHash: "0123456789abcdef" }],
    ["a missing prop", { n: "play_start", p: "/", id: "abc", version: "c" }],
    ["free text in an enum", { ...play, version: "the listener's words" }],
    ["free text in an id", { ...play, id: "two words" }],
    ["a query in the path", { ...play, p: "/en/search/?q=secret" }],
    ["a relative path", { ...play, p: "en/" }],
    ["a long path", { ...play, p: `/${"a".repeat(200)}` }],
    ["a string number", { n: "search_pick", p: "/", rank: "1", kind: "shiur" }],
    ["a rank out of range", { n: "search_pick", p: "/", rank: 101, kind: "shiur" }],
    ["a fraction", { n: "search_pick", p: "/", rank: 1.5, kind: "shiur" }],
    ["listen seconds off the 10 s grid", { n: "listen", p: "/", id: "a", sec: 15 }],
    ["listen seconds over the cap", { n: "listen", p: "/", id: "a", sec: 14_410 }],
    ["a milestone not in the list", { n: "listen_milestone", p: "/", id: "a", pct: 100 }],
    ["a language outside UI_LANGS", { n: "ui_switch", p: "/", from: "en", to: "fr" }],
    ["a host with a path", { n: "outbound", p: "/", host: "example.com/x" }],
    ["a query on search", { ...search, q: "emunah" }],
    ["an empty query on search", { ...search, q: "" }],
    ["a query under another name", { ...search, query: "emunah" }],
    ["typed text in a search event", { ...search, text: "emunah" }],
    ["a visit with a date", { n: "visit", p: "/", d: true, w: true, m: true, since: "first", last: "2026-12-10" }],
    ["a visit with a bad bucket", { n: "visit", p: "/", d: true, w: true, m: true, since: "3d" }],
    ["a boolean as a number", { n: "visit", p: "/", d: 1, w: 1, m: 1, since: "first" }],
  ])("drops %s", (_label, e) => {
    expect(one(e)).toEqual([]);
  });
  it("applies the per-site allow-list", () => {
    expect(one({ n: "room_tab", p: "/", tab: "read" }, "analyze")).toHaveLength(1);
    expect(one({ n: "room_tab", p: "/", tab: "read" }, "library")).toEqual([]);
    expect(one({ n: "transcript_open", p: "/" }, "analyze")).toEqual([]);
    expect(one({ n: "outbound", p: "/", host: "sefaria.org" }, "home")).toHaveLength(1);
    // home's This week players send the listening events; downloads stay Library and Analyze only
    expect(one(play, "home")).toHaveLength(1);
    expect(one({ n: "listen_milestone", p: "/", id: "a", pct: 50 }, "home")).toHaveLength(1);
    expect(one({ n: "listen_end", p: "/", id: "a" }, "home")).toHaveLength(1);
    expect(one({ n: "download", p: "/", id: "a", version: "o" }, "home")).toEqual([]);
  });
  it("never accepts the Worker-only file_download from a client", () => {
    expect(one({ n: "file_download", p: "/files/a.pdf", id: "essays/a.pdf" }, "home")).toEqual([]);
  });
  it("accepts optional props and visit rows from every site", () => {
    expect(one({ n: "download", p: "/", id: "a", version: "o", part: 2 })).toHaveLength(1);
    for (const site of ["home", "library", "analyze"] as const) {
      expect(one({ n: "visit", p: "/", d: true, w: false, m: false, since: "1d" }, site)).toHaveLength(1);
    }
  });
});

describe("parseBatch: search", () => {
  it("keeps the buckets", () => {
    const full = { ...search, mode: "pagefind", filters: 2, script: "he" };
    expect(parseEvent("library", full)).toEqual(full);
  });
  it("rejects any query text, on search and elsewhere", () => {
    expect(parseEvent("library", { ...search, q: "emunah" })).toBeNull();
    expect(parseEvent("analyze", { ...search, q: "emunah" })).toBeNull();
    expect(parseEvent("library", { ...play, q: "emunah" })).toBeNull();
    expect(parseBatch("library", batch([{ ...search, q: "emunah" }, search]))?.ev).toEqual([search]);
  });
});
