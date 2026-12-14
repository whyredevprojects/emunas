import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SALT_BYTES, SaltStore, utcDay, visitorHash } from "../src/visitor.ts";
import { migrate } from "./helpers.ts";

beforeAll(migrate);
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM salts").run();
});

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const fixed = (b: number) => new Uint8Array(SALT_BYTES).fill(b);

describe("visitorHash", () => {
  it("is 16 lowercase hex, deterministic for a fixed salt, IP and user agent", async () => {
    const a = await visitorHash(fixed(1), "203.0.113.5", UA);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(await visitorHash(fixed(1), "203.0.113.5", UA)).toBe(a);
  });

  it("differs with another salt (day), IP or user agent", async () => {
    const a = await visitorHash(fixed(1), "203.0.113.5", UA);
    expect(await visitorHash(fixed(2), "203.0.113.5", UA)).not.toBe(a);
    expect(await visitorHash(fixed(1), "203.0.113.6", UA)).not.toBe(a);
    expect(await visitorHash(fixed(1), "203.0.113.5", `${UA} x`)).not.toBe(a);
    // The separator keeps IP and user agent apart.
    expect(await visitorHash(fixed(1), "1.2.3.4", "5x")).not.toBe(await visitorHash(fixed(1), "1.2.3.45", "x"));
  });

  it("is null without an IP or user agent", async () => {
    expect(await visitorHash(fixed(1), null, UA)).toBeNull();
    expect(await visitorHash(fixed(1), "", UA)).toBeNull();
    expect(await visitorHash(fixed(1), "203.0.113.5", null)).toBeNull();
  });

  it("matches SHA-256(salt ‖ ip ‖ 0x00 ‖ ua) truncated to 16 hex", async () => {
    const enc = new TextEncoder();
    const input = new Uint8Array([...fixed(7), ...enc.encode("203.0.113.5"), 0, ...enc.encode(UA)]);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
    const hex = [...digest.subarray(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(await visitorHash(fixed(7), "203.0.113.5", UA)).toBe(hex);
  });
});

describe("SaltStore", () => {
  it("creates a 32-byte salt per UTC day on first use, stored in D1", async () => {
    const s = new SaltStore();
    const a = await s.get(env.DB, "2026-12-10");
    const b = await s.get(env.DB, "2026-12-11");
    expect(a.byteLength).toBe(32);
    expect(b.byteLength).toBe(32);
    expect([...a]).not.toEqual([...b]);
    const { results } = await env.DB.prepare("SELECT day FROM salts ORDER BY day").all<{ day: string }>();
    expect(results.map((r) => r.day)).toEqual(["2026-12-10", "2026-12-11"]);
  });

  it("concurrent isolates (separate caches) agree on one salt", async () => {
    const stores = Array.from({ length: 6 }, () => new SaltStore());
    const salts = await Promise.all(stores.map((s) => s.get(env.DB, "2026-12-11")));
    for (const s of salts) expect([...s]).toEqual([...(salts[0] ?? [])]);
    const { results } = await env.DB.prepare("SELECT COUNT(*) AS n FROM salts WHERE day = '2026-12-11'").all<{ n: number }>();
    expect(results[0]?.n).toBe(1);
  });

  it("an isolate that lost the race reads the winner's salt", async () => {
    const winner = await new SaltStore().get(env.DB, "2026-12-11");
    const late = await new SaltStore().get(env.DB, "2026-12-11");
    expect([...late]).toEqual([...winner]);
  });

  it("caches per day in memory", async () => {
    const s = new SaltStore();
    const a = await s.get(env.DB, "2026-12-11");
    await env.DB.prepare("DELETE FROM salts").run();
    expect(await s.get(env.DB, "2026-12-11")).toBe(a);
  });

  it("gives the same browser a different vh on different days", async () => {
    const s = new SaltStore();
    const d1 = await visitorHash(await s.get(env.DB, "2026-12-10"), "203.0.113.5", UA);
    const d2 = await visitorHash(await s.get(env.DB, "2026-12-11"), "203.0.113.5", UA);
    expect(d1).not.toBe(d2);
  });

  it("utcDay is the UTC calendar day", () => {
    expect(utcDay(Date.parse("2026-12-11T23:59:59Z"))).toBe("2026-12-11");
    expect(utcDay(Date.parse("2026-12-12T00:00:00Z"))).toBe("2026-12-12");
  });
});
