/**
 * Every SQL string of the Worker: the D1 statements (salts, rollup tables; schema in
 * migrations/) and the Analytics Engine SQL API queries of the daily rollup.
 *
 * Nothing untrusted is ever put into a string here. D1 values go through `bind`. The AE SQL API
 * has no bind parameters, so its queries take only two things, both checked before use:
 * - a dataset name from the fixed allow-lists below (the env var must be one of them);
 * - a day that the Worker computed itself, re-checked as a real `YYYY-MM-DD` date.
 * Site ids, event names and `since` buckets are never put into a query; the results are filtered
 * against `SITE_IDS`, `EVENTS` and `SINCE_BUCKETS` instead.
 */

/** Counterscale's pageview dataset (the name is hardcoded in its dashboard) and its staging twin. */
export const PAGEVIEW_DATASETS = ["metricsDataset", "metricsDataset_staging"] as const;
/** Our custom-event dataset and its staging twin. */
export const EVENT_DATASETS = ["emunas_events", "emunas_events_staging"] as const;
export type PageviewDataset = (typeof PAGEVIEW_DATASETS)[number];
export type EventDataset = (typeof EVENT_DATASETS)[number];

export function pageviewDataset(name: string): PageviewDataset {
  const d = PAGEVIEW_DATASETS.find((x) => x === name);
  if (d === undefined) throw new Error(`analytics: AE_PAGEVIEWS_DATASET ${JSON.stringify(name)} is not an allowed dataset`);
  return d;
}

export function eventDataset(name: string): EventDataset {
  const d = EVENT_DATASETS.find((x) => x === name);
  if (d === undefined) throw new Error(`analytics: AE_EVENTS_DATASET ${JSON.stringify(name)} is not an allowed dataset`);
  return d;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar day written `YYYY-MM-DD`. */
export function isDay(day: string): boolean {
  return DAY_RE.test(day) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
}

/** The day after `day` (UTC). */
export function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** `timestamp` range of one UTC day; throws on anything but a real day. */
function dayRange(day: string): string {
  if (!isDay(day)) throw new Error(`analytics: not a day: ${JSON.stringify(day)}`);
  return `timestamp >= toDateTime('${day} 00:00:00') AND timestamp < toDateTime('${nextDay(day)} 00:00:00')`;
}

/**
 * Row cap of the per-visitor AE queries (one row per daily visitor hash, and path or host). The
 * AE SQL API documents no default or maximum row limit, so the cap is explicit: a result that
 * reaches it may be truncated, and the rollup fails that day instead of writing partial counts.
 */
export const AE_VISITOR_ROW_LIMIT = 100_000;

/**
 * Analytics Engine SQL of one day. Columns: metricsDataset per Counterscale 3.4.1
 * (`index1`/`blob8` site id, `double1` newVisitor, `double3` bounce); emunas_events per
 * `@emunas/analytics/server` (`blob1` name, `blob2` site, `blob6` k1 = `since` on `visit`,
 * `blob13` vh, `double1`/`double2`/`double4` the visit's d/w/m flags). Every count is weighted by
 * `_sample_interval`.
 */
export const AE = {
  /** Pageviews and Counterscale's cache-daily visitors (`newVisitor`), per site. */
  pageviews: (ds: PageviewDataset, day: string): string =>
    `SELECT blob8 AS site, SUM(_sample_interval) AS pageviews, SUM(_sample_interval * double1) AS visitors FROM ${ds} WHERE ${dayRange(day)} GROUP BY site`,
  /** `visit` rows and the sums of their day/week/month first-visit flags, per site. */
  visits: (ds: EventDataset, day: string): string =>
    `SELECT blob2 AS site, SUM(_sample_interval) AS visits, SUM(_sample_interval * double1) AS d, SUM(_sample_interval * double2) AS w, SUM(_sample_interval * double4) AS m FROM ${ds} WHERE ${dayRange(day)} AND blob1 = 'visit' GROUP BY site`,
  /** The `since` distribution of `visit` rows, per site. */
  since: (ds: EventDataset, day: string): string =>
    `SELECT blob2 AS site, blob6 AS since, SUM(_sample_interval) AS visits FROM ${ds} WHERE ${dayRange(day)} AND blob1 = 'visit' GROUP BY site, since`,
  /** Event counts by name, per site. */
  events: (ds: EventDataset, day: string): string =>
    `SELECT blob2 AS site, blob1 AS name, SUM(_sample_interval) AS events FROM ${ds} WHERE ${dayRange(day)} GROUP BY site, name`,
  /** Distinct daily visitor hashes, per site (AE SQL supports `count(DISTINCT …)`). */
  vhBySite: (ds: EventDataset, day: string): string =>
    `SELECT blob2 AS site, count(DISTINCT blob13) AS visitors FROM ${ds} WHERE ${dayRange(day)} AND blob13 != '' GROUP BY site`,
  /** Distinct daily visitor hashes across all sites. */
  vhAll: (ds: EventDataset, day: string): string =>
    `SELECT count(DISTINCT blob13) AS visitors FROM ${ds} WHERE ${dayRange(day)} AND blob13 != ''`,

  // Engagement (analytics.md "Engagement: what to watch instead of bounce"). The per-visitor
  // queries return one row per `vh` (or `vh` and path/host); the rollup joins and counts them in
  // memory and writes counts only. No `vh` ever reaches D1.

  /** Distinct visitors with a `play_start`, per site. */
  playVisitors: (ds: EventDataset, day: string): string =>
    `SELECT blob2 AS site, count(DISTINCT blob13) AS play_visitors FROM ${ds} WHERE ${dayRange(day)} AND blob1 = 'play_start' AND blob13 != '' GROUP BY site`,
  /** Distinct visitors per `listen_milestone` percentage (`double1`), per site. */
  milestoneVisitors: (ds: EventDataset, day: string): string =>
    `SELECT blob2 AS site, double1 AS pct, count(DISTINCT blob13) AS milestone_visitors FROM ${ds} WHERE ${dayRange(day)} AND blob1 = 'listen_milestone' AND blob13 != '' GROUP BY site, pct`,
  /** Seconds listened (`listen` rows, `sec` in `double1`), per site; every row, with or without `vh`. */
  listenSeconds: (ds: EventDataset, day: string): string =>
    `SELECT blob2 AS site, SUM(_sample_interval * double1) AS listen_seconds FROM ${ds} WHERE ${dayRange(day)} AND blob1 = 'listen' GROUP BY site`,
  /** Per site and visitor: the hosts of their `outbound` events (`host` in `blob6`). */
  outboundByVisitor: (ds: EventDataset, day: string): string =>
    `SELECT blob2 AS site, blob13 AS vh, blob6 AS host, SUM(_sample_interval) AS outbound FROM ${ds} WHERE ${dayRange(day)} AND blob1 = 'outbound' AND blob13 != '' GROUP BY site, vh, host LIMIT ${AE_VISITOR_ROW_LIMIT}`,
  /** Per site and visitor: the visitors who started playing. */
  playByVisitor: (ds: EventDataset, day: string): string =>
    `SELECT blob2 AS site, blob13 AS vh, SUM(_sample_interval) AS plays FROM ${ds} WHERE ${dayRange(day)} AND blob1 = 'play_start' AND blob13 != '' GROUP BY site, vh LIMIT ${AE_VISITOR_ROW_LIMIT}`,
  /** Per site and visitor: the path of their first `visit` of the day (`d` = 1 in `double1`). */
  landingByVisitor: (ds: EventDataset, day: string): string =>
    `SELECT blob2 AS site, blob13 AS vh, blob4 AS path, SUM(_sample_interval) AS landings FROM ${ds} WHERE ${dayRange(day)} AND blob1 = 'visit' AND double1 = 1 AND blob13 != '' GROUP BY site, vh, path LIMIT ${AE_VISITOR_ROW_LIMIT}`,
} as const;

/** D1 statements (bind parameters only). */
export const SQL = {
  d1: {
    insertSalt: "INSERT OR IGNORE INTO salts (day, salt) VALUES (?1, ?2)",
    selectSalt: "SELECT salt FROM salts WHERE day = ?1",
    /** Salts of days before `?1` (yesterday): today's and yesterday's stay, about 48 hours. */
    deleteOldSalts: "DELETE FROM salts WHERE day < ?1",
    rolledDaysSince: "SELECT day FROM rollup_days WHERE day >= ?1",
    deleteSiteDay: "DELETE FROM daily_site WHERE day = ?1",
    deleteTotalDay: "DELETE FROM daily_total WHERE day = ?1",
    deleteSinceDay: "DELETE FROM daily_since WHERE day = ?1",
    deleteEventsDay: "DELETE FROM daily_events WHERE day = ?1",
    deleteEngagementDay: "DELETE FROM daily_engagement WHERE day = ?1",
    deleteMilestonesDay: "DELETE FROM daily_milestones WHERE day = ?1",
    deleteLandingDay: "DELETE FROM daily_landing WHERE day = ?1",
    markRolled: "INSERT OR REPLACE INTO rollup_days (day, rolled_at) VALUES (?1, ?2)",
  },
} as const;

/** D1's maximum bound parameters per statement (developers.cloudflare.com/d1/platform/limits). */
export const D1_MAX_PARAMS = 100;

/** The rollup tables and their columns, in insert order (schema in migrations/). */
export const ROLLUP_TABLES = {
  daily_site: ["day", "site", "pageviews", "visitors", "visits", "visits_first_day", "visits_first_week", "visits_first_month", "vh_visitors"],
  daily_total: ["day", "vh_visitors"],
  daily_since: ["day", "site", "since", "visits"],
  daily_events: ["day", "site", "name", "events"],
  daily_engagement: ["day", "site", "play_visitors", "listen_seconds", "onward_library", "onward_analyze", "onward_visitors"],
  daily_milestones: ["day", "site", "pct", "visitors"],
  daily_landing: ["day", "site", "path", "landings", "played", "onward"],
} as const;
export type RollupTable = keyof typeof ROLLUP_TABLES;

/** Rows per multi-row INSERT of `table`, within `D1_MAX_PARAMS`. */
export const rowsPerInsert = (table: RollupTable): number => Math.floor(D1_MAX_PARAMS / ROLLUP_TABLES[table].length);

/** `INSERT INTO <table> (…) VALUES (?1, …), (…)` for `rows` rows (1 ≤ rows ≤ `rowsPerInsert`). */
export function insertRows(table: RollupTable, rows: number): string {
  const cols = ROLLUP_TABLES[table];
  if (!Number.isInteger(rows) || rows < 1 || rows > rowsPerInsert(table)) throw new Error(`analytics: ${rows} rows do not fit one INSERT into ${table}`);
  const values = Array.from({ length: rows }, (_, r) => `(${cols.map((_c, i) => `?${r * cols.length + i + 1}`).join(", ")})`);
  return `INSERT INTO ${table} (${cols.join(", ")}) VALUES ${values.join(", ")}`;
}
