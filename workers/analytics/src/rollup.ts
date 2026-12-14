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
 * - Engagement (`daily_engagement`, `daily_milestones`, `daily_landing`): the per-visitor AE rows
 *   (one per daily visitor hash) are joined here, in memory, and only counts are written.
 */
import { EVENTS, MILESTONES, SINCE_BUCKETS, SITE_IDS, isEventName, isSafePath, isSiteId, type SiteId } from "@emunas/analytics";
import { LIVE_SUBDOMAIN, LIVE_WORKER, QUIET_SUBDOMAIN, QUIET_WORKER } from "@emunas/links";
import type { Env } from "./env.ts";
import { AE, AE_VISITOR_ROW_LIMIT, SQL, eventDataset, insertRows, isDay, pageviewDataset, rowsPerInsert, type RollupTable } from "./sql.ts";
import { utcDay } from "./visitor.ts";

export const BACKFILL_DAYS = 7;
/** Landing paths kept per site and day; the rest are summed into `OTHER_PATH`. */
export const TOP_LANDING_PATHS = 50;
/** The `daily_landing` path of the landings outside the top paths (never a real pathname). */
export const OTHER_PATH = "(other)";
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
/** Throws when a per-visitor result reached `AE_VISITOR_ROW_LIMIT` (it may be truncated). */
function complete(name: string, rows: Row[]): Row[] {
  if (rows.length >= AE_VISITOR_ROW_LIMIT) throw new Error(`analytics: ${name} reached ${AE_VISITOR_ROW_LIMIT} rows; the day is not rolled`);
  return rows;
}

/** Multi-row INSERTs of `rows` into `table`, each within D1's bound-parameter limit. */
export function inserts(db: D1Database, table: RollupTable, rows: readonly (readonly (string | number)[])[]): D1PreparedStatement[] {
  const per = rowsPerInsert(table);
  const out: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    out.push(db.prepare(insertRows(table, chunk.length)).bind(...chunk.flat()));
  }
  return out;
}

const siteOf = (r: Row): SiteId | null => (isSiteId(r["site"]) ? r["site"] : null);
const SINCE: ReadonlySet<string> = new Set(SINCE_BUCKETS);

/** The site an `outbound` host belongs to: Library or Analyze, on the domain or on workers.dev. */
export type OnwardSite = "library" | "analyze";

export function onwardSite(host: unknown, domain: string): OnwardSite | null {
  if (typeof host !== "string") return null;
  const d = domain.trim().toLowerCase();
  const on = (sub: string, worker: string): boolean =>
    (d !== "" && host === `${sub}.${d}`) ||
    (host.endsWith(".workers.dev") && (host.startsWith(`${worker}.`) || host.startsWith(`${worker}-staging.`)));
  if (on(QUIET_SUBDOMAIN, QUIET_WORKER)) return "library";
  if (on(LIVE_SUBDOMAIN, LIVE_WORKER)) return "analyze";
  return null;
}

interface Engagement {
  play: number;
  seconds: number;
  library: number;
  analyze: number;
  onward: number;
}

interface Landing {
  path: string;
  landings: number;
  played: number;
  onward: number;
}

/**
 * Landing rows of one day: each (site, vh, path) of a first visit of the day counts its landings,
 * which are `played` / `onward` when that visitor had a `play_start` / an onward `outbound` on that
 * site. Top `TOP_LANDING_PATHS` paths per site by landings (then path), the rest in `OTHER_PATH`.
 */
export function landingRows(
  landing: readonly Row[],
  played: ReadonlySet<string>,
  onward: ReadonlySet<string>,
  top: number = TOP_LANDING_PATHS,
): Map<SiteId, Landing[]> {
  const bySite = new Map<SiteId, Map<string, Landing>>();
  for (const r of landing) {
    const s = siteOf(r);
    const vh = r["vh"];
    const path = r["path"];
    const n = count(r["landings"]);
    if (s === null || typeof vh !== "string" || vh === "" || !isSafePath(path) || n === 0) continue;
    const paths = bySite.get(s) ?? new Map<string, Landing>();
    bySite.set(s, paths);
    const row = paths.get(path) ?? { path, landings: 0, played: 0, onward: 0 };
    paths.set(path, row);
    const key = `${s}\u0000${vh}`;
    row.landings += n;
    if (played.has(key)) row.played += n;
    if (onward.has(key)) row.onward += n;
  }
  const out = new Map<SiteId, Landing[]>();
  for (const [s, paths] of bySite) {
    const sorted = [...paths.values()].sort((a, b) => b.landings - a.landings || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const kept = sorted.slice(0, top);
    const rest = sorted.slice(top);
    if (rest.length > 0) {
      kept.push(
        rest.reduce<Landing>(
          (acc, r) => ({ path: OTHER_PATH, landings: acc.landings + r.landings, played: acc.played + r.played, onward: acc.onward + r.onward }),
          { path: OTHER_PATH, landings: 0, played: 0, onward: 0 },
        ),
      );
    }
    out.set(s, kept);
  }
  return out;
}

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
  const [pageviews, visits, since, events, vhBySite, vhAll, playVisitors, milestoneVisitors, listenSeconds, outboundByVisitor, playByVisitor, landingByVisitor] =
    await Promise.all([
      q(AE.pageviews(pv, day)),
      q(AE.visits(ev, day)),
      q(AE.since(ev, day)),
      q(AE.events(ev, day)),
      q(AE.vhBySite(ev, day)),
      q(AE.vhAll(ev, day)),
      q(AE.playVisitors(ev, day)),
      q(AE.milestoneVisitors(ev, day)),
      q(AE.listenSeconds(ev, day)),
      q(AE.outboundByVisitor(ev, day)).then((r) => complete("outboundByVisitor", r)),
      q(AE.playByVisitor(ev, day)).then((r) => complete("playByVisitor", r)),
      q(AE.landingByVisitor(ev, day)).then((r) => complete("landingByVisitor", r)),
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

  // Engagement. Sites are any site id: which sites send which event is the schema's business.
  const engagement = new Map<SiteId, Engagement>(SITE_IDS.map((s) => [s, { play: 0, seconds: 0, library: 0, analyze: 0, onward: 0 }]));
  const engagementOf = (r: Row): Engagement | undefined => {
    const s = siteOf(r);
    return s === null ? undefined : engagement.get(s);
  };
  for (const r of playVisitors) {
    const row = engagementOf(r);
    if (row !== undefined) row.play += count(r["play_visitors"]);
  }
  for (const r of listenSeconds) {
    const row = engagementOf(r);
    if (row !== undefined) row.seconds += count(r["listen_seconds"]);
  }
  const milestoneRows = new Map<string, { site: SiteId; pct: number; visitors: number }>();
  for (const r of milestoneVisitors) {
    const s = siteOf(r);
    const pct = Number(r["pct"]);
    if (s === null || !(MILESTONES as readonly number[]).includes(pct)) continue;
    const key = `${s}\u0000${pct}`;
    const prev = milestoneRows.get(key);
    milestoneRows.set(key, { site: s, pct, visitors: (prev?.visitors ?? 0) + count(r["milestone_visitors"]) });
  }
  // Onward: distinct (site, vh) with an outbound to Library, to Analyze, to either.
  const domain = env.EMUNAS_DOMAIN;
  const onwardTo = { library: new Set<string>(), analyze: new Set<string>() };
  const onward = new Set<string>();
  for (const r of outboundByVisitor) {
    const s = siteOf(r);
    const vh = r["vh"];
    const to = onwardSite(r["host"], domain);
    if (s === null || typeof vh !== "string" || vh === "" || to === null || count(r["outbound"]) === 0) continue;
    const key = `${s}\u0000${vh}`;
    onwardTo[to].add(key);
    onward.add(key);
  }
  const countBySite = (keys: ReadonlySet<string>, s: SiteId): number => {
    let n = 0;
    for (const k of keys) if (k.startsWith(`${s}\u0000`)) n++;
    return n;
  };
  for (const [s, row] of engagement) {
    row.library = countBySite(onwardTo.library, s);
    row.analyze = countBySite(onwardTo.analyze, s);
    row.onward = countBySite(onward, s);
  }
  const played = new Set<string>();
  for (const r of playByVisitor) {
    const s = siteOf(r);
    const vh = r["vh"];
    if (s !== null && typeof vh === "string" && vh !== "" && count(r["plays"]) > 0) played.add(`${s}\u0000${vh}`);
  }
  const landings = landingRows(landingByVisitor, played, onward);

  const db = env.DB;
  const stmts: D1PreparedStatement[] = [
    db.prepare(SQL.d1.deleteSiteDay).bind(day),
    db.prepare(SQL.d1.deleteTotalDay).bind(day),
    db.prepare(SQL.d1.deleteSinceDay).bind(day),
    db.prepare(SQL.d1.deleteEventsDay).bind(day),
    db.prepare(SQL.d1.deleteEngagementDay).bind(day),
    db.prepare(SQL.d1.deleteMilestonesDay).bind(day),
    db.prepare(SQL.d1.deleteLandingDay).bind(day),
  ];
  stmts.push(
    ...inserts(db, "daily_site", [...sites].map(([site, r]) => [day, site, r.pageviews, r.visitors, r.visits, r.d, r.w, r.m, r.vh])),
    ...inserts(db, "daily_total", [[day, count(vhAll[0]?.["visitors"])]]),
    ...inserts(db, "daily_since", [...sinceRows.values()].map((r) => [day, r.site, r.since, r.visits])),
    ...inserts(db, "daily_events", [...eventRows.values()].map((r) => [day, r.site, r.name, r.events])),
    ...inserts(db, "daily_engagement", [...engagement].map(([site, r]) => [day, site, r.play, r.seconds, r.library, r.analyze, r.onward])),
    ...inserts(db, "daily_milestones", [...milestoneRows.values()].map((r) => [day, r.site, r.pct, r.visitors])),
    ...inserts(db, "daily_landing", [...landings].flatMap(([site, rows]) => rows.map((r) => [day, site, r.path, r.landings, r.played, r.onward]))),
  );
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
