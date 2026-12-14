/**
 * The daily visitor hash (owner decision 2026-12-11):
 *
 *   vh = first 16 hex characters of SHA-256(salt ‖ ip ‖ 0x00 ‖ full user agent)
 *
 * - No site in the input, so the same browser on the same day has the same vh on all three sites
 *   (daily uniques per site and across sites).
 * - The salt is 32 random bytes per UTC day, created on first use and stored in D1
 *   (`salts(day, salt)`), so every isolate uses the same salt that day: each one inserts its own
 *   candidate with INSERT OR IGNORE and then reads back whichever row won. Isolates cache it in
 *   memory for the day. The rollup cron deletes salts older than yesterday, after which no vh of
 *   those days can be recomputed from an IP.
 * - The IP and the full user agent are used here in memory only; neither is stored anywhere.
 * - No IP: no hash (null), and the event row gets an empty vh.
 */
import { SQL } from "./sql.ts";

export const SALT_BYTES = 32;
const VH_HEX = 16;

/** `YYYY-MM-DD` (UTC) of a time. */
export function utcDay(at: Date | number = Date.now()): string {
  return new Date(at).toISOString().slice(0, 10);
}

function toBytes(v: unknown): Uint8Array | null {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (Array.isArray(v) && v.every((x) => typeof x === "number")) return Uint8Array.from(v as number[]);
  return null;
}

/** Daily salts from D1 with a per-isolate memory cache (one day kept). */
export class SaltStore {
  private cached: { day: string; salt: Uint8Array } | null = null;
  private pending: { day: string; salt: Promise<Uint8Array> } | null = null;

  /** The salt of `day`, creating it if no isolate has yet. */
  async get(db: D1Database, day: string): Promise<Uint8Array> {
    if (this.cached?.day === day) return this.cached.salt;
    if (this.pending?.day === day) return this.pending.salt;
    const salt = this.load(db, day);
    this.pending = { day, salt };
    try {
      const s = await salt;
      this.cached = { day, salt: s };
      return s;
    } finally {
      if (this.pending?.salt === salt) this.pending = null;
    }
  }

  private async load(db: D1Database, day: string): Promise<Uint8Array> {
    const candidate = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    await db.prepare(SQL.d1.insertSalt).bind(day, candidate).run();
    const row = await db.prepare(SQL.d1.selectSalt).bind(day).first<{ salt: unknown }>();
    const salt = toBytes(row?.salt);
    if (salt === null || salt.byteLength !== SALT_BYTES) throw new Error("analytics: daily salt missing after insert");
    return salt;
  }
}

/** The vh of one request, or null without an IP or user agent. */
export async function visitorHash(salt: Uint8Array, ip: string | null, ua: string | null): Promise<string | null> {
  if (ip === null || ip === "" || ua === null || ua === "") return null;
  const enc = new TextEncoder();
  const ipBytes = enc.encode(ip);
  const uaBytes = enc.encode(ua);
  const input = new Uint8Array(salt.byteLength + ipBytes.byteLength + 1 + uaBytes.byteLength);
  input.set(salt, 0);
  input.set(ipBytes, salt.byteLength);
  input[salt.byteLength + ipBytes.byteLength] = 0;
  input.set(uaBytes, salt.byteLength + ipBytes.byteLength + 1);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  let hex = "";
  for (const b of digest.subarray(0, VH_HEX / 2)) hex += b.toString(16).padStart(2, "0");
  return hex;
}
