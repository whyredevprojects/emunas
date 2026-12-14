import { beforeAll, describe, expect, it } from "vitest";
import { MAX_BATCH_EVENTS, MAX_BODY_BYTES } from "@emunas/analytics";
import { collectorFetch } from "../src/index.ts";
import { CHROME_WIN, ctx, forwarded, makeDeps, makeEnv, migrate } from "./helpers.ts";

beforeAll(migrate);

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1.1 Mobile/15E148 Safari/604.1";
const batch = (ev: unknown[], ui = "yi"): string => JSON.stringify({ v: 1, ui, ev });
const post = (body: string, opts: Parameters<typeof forwarded>[1] = {}) => forwarded("/_e/event", { body, ...opts });

describe("POST /_e/event: writes", () => {
  it("writes one point per event in the D4 layout, with country, device, browser and vh", async () => {
    const e = makeEnv();
    const body = batch([
      { n: "visit", p: "/yi/", d: true, w: false, m: true, since: "2-7d" },
      { n: "play_start", p: "/yi/shiur/x/", id: "yi-parsha-noach-01", version: "c", resume: false },
    ]);
    const res = await collectorFetch(post(body, { ua: IPHONE, country: "US", ip: "203.0.113.9" }), e, ctx, makeDeps());
    expect(res.status).toBe(204);
    expect(e.WEB_COUNTER_AE.points).toHaveLength(0);
    const [visit, play] = e.EVENTS_AE.points;
    const vh = visit?.blobs[12] ?? "";
    expect(vh).toMatch(/^[0-9a-f]{16}$/);
    expect(visit).toEqual({
      indexes: ["library"],
      blobs: ["visit", "library", "yi", "/yi/", "", "2-7d", "", "", "US", "mobile", "Safari", "", vh],
      doubles: [1, 0, 1, 1],
    });
    expect(play).toEqual({
      indexes: ["library"],
      blobs: ["play_start", "library", "yi", "/yi/shiur/x/", "yi-parsha-noach-01", "c", "", "", "US", "mobile", "Safari", "", vh],
      doubles: [0, 0, 1, 0],
    });
    for (const p of e.EVENTS_AE.points) expect(p.blobs).not.toContain(IPHONE);
    expect(JSON.stringify(e.EVENTS_AE.points)).not.toContain("203.0.113.9");
  });

  it("gives every row of the same browser the same vh, across sites, and another browser another", async () => {
    const e = makeEnv();
    const deps = makeDeps();
    const ev = batch([{ n: "visit", p: "/", d: true, w: true, m: true, since: "first" }]);
    await collectorFetch(post(ev, { ip: "203.0.113.20", site: "library" }), e, ctx, deps);
    await collectorFetch(post(ev, { ip: "203.0.113.20", site: "home" }), e, ctx, deps);
    await collectorFetch(post(ev, { ip: "203.0.113.20", site: "analyze", ua: IPHONE }), e, ctx, deps);
    await collectorFetch(post(ev, { ip: "203.0.113.21", site: "library" }), e, ctx, deps);
    const vhs = e.EVENTS_AE.points.map((p) => p.blobs[12]);
    expect(vhs[0]).toBe(vhs[1]);
    expect(new Set(vhs).size).toBe(3);
  });

  it("writes an empty vh without an IP", async () => {
    const e = makeEnv();
    await collectorFetch(post(batch([{ n: "transcript_open", p: "/en/" }]), { ip: null }), e, ctx, makeDeps());
    expect(e.EVENTS_AE.points[0]?.blobs[12]).toBe("");
  });

  it("keeps the valid events of a batch and drops the rest", async () => {
    const e = makeEnv();
    const body = batch([
      { n: "transcript_open", p: "/en/" },
      { n: "search", p: "/en/", results: "0", qlen: "3-5", zero: true, q: "free text" },
      { n: "room_tab", p: "/en/", tab: "read" }, // Analyze only
      { n: "file_download", p: "/", id: "a.pdf" }, // Worker only
      { n: "nope", p: "/" },
      { n: "transcript_open", p: "/en/?q=x" },
    ]);
    expect((await collectorFetch(post(body), e, ctx, makeDeps())).status).toBe(204);
    expect(e.EVENTS_AE.points.map((p) => p.blobs[0])).toEqual(["transcript_open"]);
    expect(JSON.stringify(e.EVENTS_AE.points)).not.toContain("free text");
  });

  it("204 without writing when no event survives", async () => {
    const e = makeEnv();
    const res = await collectorFetch(post(batch([{ n: "nope", p: "/" }])), e, ctx, makeDeps());
    expect(res.status).toBe(204);
    expect(e.EVENTS_AE.points).toHaveLength(0);
  });
});

describe("POST /_e/event: rejections", () => {
  const bad: [string, string][] = [
    ["not JSON", "{"],
    ["an array", "[]"],
    ["wrong version", JSON.stringify({ v: 2, ui: "en", ev: [{ n: "transcript_open", p: "/" }] })],
    ["unknown UI language", JSON.stringify({ v: 1, ui: "fr", ev: [{ n: "transcript_open", p: "/" }] })],
    ["extra envelope key", JSON.stringify({ v: 1, ui: "en", ev: [{ n: "transcript_open", p: "/" }], q: "x" })],
    ["empty batch", batch([], "en")],
    ["too many events", batch(Array.from({ length: MAX_BATCH_EVENTS + 1 }, () => ({ n: "transcript_open", p: "/" })), "en")],
  ];
  for (const [name, body] of bad) {
    it(`${name}: 400`, async () => {
      const e = makeEnv();
      expect((await collectorFetch(post(body), e, ctx, makeDeps())).status).toBe(400);
      expect(e.EVENTS_AE.points).toHaveLength(0);
    });
  }

  it(`over ${MAX_BODY_BYTES} bytes: 413`, async () => {
    const e = makeEnv();
    const body = batch([{ n: "transcript_open", p: `/${"a".repeat(MAX_BODY_BYTES)}` }], "en");
    expect((await collectorFetch(post(body), e, ctx, makeDeps())).status).toBe(413);
    expect(e.EVENTS_AE.points).toHaveLength(0);
  });

  it("the full user agent never lands in a blob", async () => {
    const e = makeEnv();
    await collectorFetch(post(batch([{ n: "transcript_open", p: "/" }], "en"), { ua: CHROME_WIN }), e, ctx, makeDeps());
    expect(e.EVENTS_AE.points[0]?.blobs).not.toContain(CHROME_WIN);
  });
});
