/**
 * The daily rollup (cron "17 3 * * *", wrangler.jsonc): Analytics Engine keeps 3 months, so each
 * UTC day is summarised into D1 `emunas-analytics` and kept indefinitely. Replaces Counterscale's
 * R2 rollup, which stays off.
 *
 * - Always rolls yesterday, and any day of the 7 before today that `rollup_days` lacks.
 * - Idempotent: a day's rows are deleted and rewritten in one D1 batch (a transaction).
 * - Reads the AE SQL API with the CF_ACCOUNT_ID / CF_BEARER_TOKEN secrets. Without them it skips
 *   the rollup (logged) but still deletes old salts.
 * - Then deletes the salts of days before yesterday, whatever happened before.
 */
import { EVENTS, SINCE_BUCKETS, SITE_IDS, isEventName, isSiteId, type SiteId } from "@emunas/analytics";
import type { Env } from "./env.ts";
import { AE, SQL, eventDataset, isDay, pageviewDataset } from "./sql.ts";
import { utcDay } from "./visitor.ts";

export const BACKFILL_DAYS = 7;
const DAY_MS = 86_400_000;

type Row = Readonly<Record<string, unknown>>;
export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/** Posts one query to the AE SQL API; the `data` rows of the JSON result. */
export async function queryAE(env: Env, sql: string, fetchImpl: Fetch = fetch): Promise<Row[]> {
  const res = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID ?? "")}/analytics_engine/sql`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.CF_BEARER_TOKEN ?? ""}`, "content-type": "text/plain;charset=UTF-8" },
    body: sql,
  });
  if (!res.ok) throw new Error(`analytics: AE SQL API ${res.status}`);
  const body = (await res.json()) as { data?: unknown };
  if (!Array.isArray(body.data)) throw new Error("analytics: AE SQL API returned no data");
  return body.data.filter((r): r is Row => typeof r === "object" && r !== null);
}

/** AE returns 64-bit numbers as strings and weighted sums as floats. */
const count = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : 0;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};
const siteOf = (r: Row): SiteId | null => (isSiteId(r["site"]) ? r["site"] : null);
const SINCE: ReadonlySet<string> = new Set(SINCE_BUCKETS);

interface SiteDay {
  pageviews: number;
  visitors: number;
  visits: number;
  d: number;
  w: number;
  m: number;
  vh: number;
}

/** Rolls one UTC day into D1, replacing whatever that day held. */
export async function rollupDay(env: Env, day: string, fetchImpl: Fetch = fetch, now: Date = new Date()): Promise<void> {
  if (!isDay(day)) throw new Error(`analytics: not a day: ${JSON.stringify(day)}`);
  const pv = pageviewDataset(env.AE_PAGEVIEWS_DATASET);
  const ev = eventDataset(env.AE_EVENTS_DATASET);
  const q = (sql: string) => queryAE(env, sql, fetchImpl);
  const [pageviews, visits, since, events, vhBySite, vhAll] = await Promise.all([
    q(AE.pageviews(pv, day)),
    q(AE.visits(ev, day)),
    q(AE.since(ev, day)),
    q(AE.events(ev, day)),
    q(AE.vhBySite(ev, day)),
    q(AE.vhAll(ev, day)),
  ]);

  const sites = new Map<SiteId, SiteDay>(SITE_IDS.map((s) => [s, { pageviews: 0, visitors: 0, visits: 0, d: 0, w: 0, m: 0, vh: 0 }]));
  for (const r of pageviews) {
    const s = siteOf(r);
    const row = s === null ? undefined : sites.get(s);
    if (row === undefined) continue;
    row.pageviews += count(r["pageviews"]);
    row.visitors += count(r["visitors"]);
  }
  for (const r of visits) {
    const s = siteOf(r);
    const row = s === null ? undefined : sites.get(s);
    if (row === undefined) continue;
    row.visits += count(r["visits"]);
    row.d += count(r["d"]);
    row.w += count(r["w"]);
    row.m += count(r["m"]);
  }
  for (const r of vhBySite) {
    const s = siteOf(r);
    const row = s === null ? undefined : sites.get(s);
    if (row !== undefined) row.vh += count(r["visitors"]);
  }

  const sinceRows = new Map<string, { site: SiteId; since: string; visits: number }>();
  for (const r of since) {
    const s = siteOf(r);
    const b = r["since"];
    if (s === null || typeof b !== "string" || !SINCE.has(b)) continue;
    const key = `${s}\u0000${b}`;
    const prev = sinceRows.get(key);
    sinceRows.set(key, { site: s, since: b, visits: (prev?.visits ?? 0) + count(r["visits"]) });
  }
  const eventRows = new Map<string, { site: SiteId; name: string; events: number }>();
  for (const r of events) {
    const s = siteOf(r);
    const n = r["name"];
    if (s === null || !isEventName(n) || !(EVENTS[n].sites as readonly string[]).includes(s)) continue;
    const key = `${s}\u0000${n}`;
    const prev = eventRows.get(key);
    eventRows.set(key, { site: s, name: n, events: (prev?.events ?? 0) + count(r["events"]) });
  }

  const db = env.DB;
  const stmts: D1PreparedStatement[] = [
    db.prepare(SQL.d1.deleteSiteDay).bind(day),
    db.prepare(SQL.d1.deleteTotalDay).bind(day),
    db.prepare(SQL.d1.deleteSinceDay).bind(day),
    db.prepare(SQL.d1.deleteEventsDay).bind(day),
  ];
  for (const [site, r] of sites) {
    stmts.push(db.prepare(SQL.d1.insertSite).bind(day, site, r.pageviews, r.visitors, r.visits, r.d, r.w, r.m, r.vh));
  }
  stmts.push(db.prepare(SQL.d1.insertTotal).bind(day, count(vhAll[0]?.["visitors"])));
  for (const r of sinceRows.values()) stmts.push(db.prepare(SQL.d1.insertSince).bind(day, r.site, r.since, r.visits));
  for (const r of eventRows.values()) stmts.push(db.prepare(SQL.d1.insertEvents).bind(day, r.site, r.name, r.events));
  stmts.push(db.prepare(SQL.d1.markRolled).bind(day, now.toISOString()));
  await db.batch(stmts);
}

/** Yesterday plus the missing days of the last `BACKFILL_DAYS`, oldest first. */
export async function daysToRoll(db: D1Database, now: Date): Promise<string[]> {
  const days: string[] = [];
  for (let i = BACKFILL_DAYS; i >= 1; i--) days.push(utcDay(now.getTime() - i * DAY_MS));
  const oldest = days[0] ?? utcDay(now);
  const { results } = await db.prepare(SQL.d1.rolledDaysSince).bind(oldest).all<{ day: string }>();
  const done = new Set(results.map((r) => r.day));
  const yesterday = utcDay(now.getTime() - DAY_MS);
  return days.filter((d) => d === yesterday || !done.has(d));
}

export interface DailyResult {
  readonly rolled: string[];
  readonly failed: string[];
  readonly skipped: boolean;
}

/** The cron job: rollup (see module doc), then delete salts older than yesterday. */
export async function runDaily(env: Env, now: Date = new Date(), fetchImpl: Fetch = fetch): Promise<DailyResult> {
  const rolled: string[] = [];
  const failed: string[] = [];
  let skipped = false;
  try {
    if (!env.CF_ACCOUNT_ID || !env.CF_BEARER_TOKEN) {
      skipped = true;
      console.warn("analytics rollup skipped: CF_ACCOUNT_ID / CF_BEARER_TOKEN not set");
    } else {
      for (const day of await daysToRoll(env.DB, now)) {
        try {
          await rollupDay(env, day, fetchImpl, now);
          rolled.push(day);
        } catch (err) {
          failed.push(day);
          console.error(`analytics rollup ${day} failed`, err instanceof Error ? err.message : String(err));
        }
      }
    }
  } finally {
    await env.DB.prepare(SQL.d1.deleteOldSalts).bind(utcDay(now.getTime() - DAY_MS)).run();
  }
  return { rolled, failed, skipped };
}
