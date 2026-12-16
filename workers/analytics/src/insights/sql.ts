/**
 * The SQL of the Insights dashboard (`/insights` on stats.<domain>, ./index.ts).
 *
 * The same rule as ../sql.ts: nothing from the request is put into a string. D1 values go
 * through `bind`. The Analytics Engine SQL API has no bind parameters, so its queries take only
 * values checked first against fixed allow-lists:
 * - a dataset name from `PAGEVIEW_DATASETS` / `EVENT_DATASETS`;
 * - days the Worker computed itself, re-checked as real `YYYY-MM-DD` dates;
 * - a site id from `SITE_IDS` and an event name from `EVENTS` (the query parameter must equal one
 *   of them, and the constant is used, never the parameter);
 * - a column name from `sqlColumn` of `@emunas/analytics/server`.
 */
import { EVENTS, SITE_IDS, isEventName, isSiteId, type EventName, type PropSpec, type SiteId } from "@emunas/analytics";
import { sqlColumn } from "@emunas/analytics/server";
import { isDay, nextDay, type EventDataset, type PageviewDataset } from "../sql.ts";

/** An inclusive range of whole UTC days. */
export interface DayRange {
  readonly from: string;
  readonly to: string;
}

function checkRange(r: DayRange): DayRange {
  if (!isDay(r.from) || !isDay(r.to) || r.from > r.to) throw new Error(`insights: bad range ${JSON.stringify(r)}`);
  return r;
}

/** The allow-listed constant equal to `site`, or throws. */
function siteConst(site: SiteId): SiteId {
  const s = SITE_IDS.find((x) => x === site);
  if (s === undefined || !isSiteId(s)) throw new Error(`insights: not a site: ${JSON.stringify(site)}`);
  return s;
}

/** The allow-listed constant equal to `name`, or throws. */
function eventConst(name: EventName): EventName {
  const n = (Object.keys(EVENTS) as EventName[]).find((x) => x === name);
  if (n === undefined || !isEventName(n)) throw new Error(`insights: not an event: ${JSON.stringify(name)}`);
  return n;
}

const aeRange = (r: DayRange): string => {
  const { from, to } = checkRange(r);
  return `timestamp >= toDateTime('${from} 00:00:00') AND timestamp < toDateTime('${nextDay(to)} 00:00:00')`;
};
const aeSite = (site: SiteId | null): string => (site === null ? "" : ` AND index1 = '${siteConst(site)}'`);
const aeEvent = (name: EventName): string => ` AND blob1 = '${eventConst(name)}'`;
const AE_DAY = "toStartOfInterval(timestamp, INTERVAL '1' DAY)";

/** Rows per breakdown table. */
export const TOP_N = 25;

/** The column (`blob6`, `double1`, …) of prop `prop` of event `name`, or throws. */
export function propColumn(name: EventName, prop: string): string {
  const props: Readonly<Record<string, PropSpec>> = EVENTS[eventConst(name)].props;
  const spec = Object.hasOwn(props, prop) ? props[prop] : undefined;
  if (spec === undefined) throw new Error(`insights: ${name} has no prop ${JSON.stringify(prop)}`);
  return sqlColumn(spec.col);
}

/** Analytics Engine queries (the last 3 months). Every count is weighted by `_sample_interval`. */
export const INSIGHTS_AE = {
  /** Per shiur id: the weighted count of one event, or of `listen_milestone` 90; top `limit`. */
  byId: (ds: EventDataset, r: DayRange, site: SiteId | null, name: "play_start" | "download" | "listen_milestone", limit: number): string =>
    `SELECT blob5 AS id, SUM(_sample_interval) AS n FROM ${ds} WHERE ${aeRange(r)}${aeSite(site)}${aeEvent(name)}${name === "listen_milestone" ? " AND double1 = 90" : ""} AND blob5 != '' GROUP BY id ORDER BY n DESC LIMIT ${Math.max(1, Math.floor(limit))}`,
  /** Per shiur id: seconds listened (`listen` rows); top `limit`. */
  secondsById: (ds: EventDataset, r: DayRange, site: SiteId | null, limit: number): string =>
    `SELECT blob5 AS id, SUM(_sample_interval * double1) AS n FROM ${ds} WHERE ${aeRange(r)}${aeSite(site)}${aeEvent("listen")} AND blob5 != '' GROUP BY id ORDER BY n DESC LIMIT ${Math.max(1, Math.floor(limit))}`,
  /** Home's served files (`file_download`) by file key. */
  files: (ds: EventDataset, r: DayRange): string =>
    `SELECT blob5 AS id, SUM(_sample_interval) AS n FROM ${ds} WHERE ${aeRange(r)}${aeEvent("file_download")} GROUP BY id ORDER BY n DESC LIMIT ${TOP_N}`,
  /** Pageviews by the first path segment (the UI language prefix). */
  pageviewPrefixes: (ds: PageviewDataset, r: DayRange, site: SiteId | null): string =>
    `SELECT blob8 AS site, substring(blob3, 2, 3) AS prefix, SUM(_sample_interval) AS n FROM ${ds} WHERE ${aeRange(r)}${aeSite(site)} GROUP BY site, prefix`,
  /** Events by the UI language they were sent from (`blob3`). */
  eventLangs: (ds: EventDataset, r: DayRange, site: SiteId | null): string =>
    `SELECT blob3 AS key, SUM(_sample_interval) AS n FROM ${ds} WHERE ${aeRange(r)}${aeSite(site)} GROUP BY key ORDER BY n DESC`,

  // One event (the detail page)

  /** The weighted count of `name` per day and site. */
  eventDaily: (ds: EventDataset, r: DayRange, site: SiteId | null, name: EventName): string =>
    `SELECT ${AE_DAY} AS day, blob2 AS site, SUM(_sample_interval) AS n FROM ${ds} WHERE ${aeRange(r)}${aeSite(site)}${aeEvent(name)} GROUP BY day, site ORDER BY day, site`,
  /** Distinct daily visitor hashes that sent `name`, summed over days (visitor-days). */
  eventVisitorDays: (ds: EventDataset, r: DayRange, site: SiteId | null, name: EventName): string =>
    `SELECT ${AE_DAY} AS day, count(DISTINCT blob13) AS n FROM ${ds} WHERE ${aeRange(r)}${aeSite(site)}${aeEvent(name)} AND blob13 != '' GROUP BY day`,
  /** `name` grouped by one string column (a prop, or `ui`/`country`/`deviceType`/`path`); top `TOP_N`. */
  eventByColumn: (ds: EventDataset, r: DayRange, site: SiteId | null, name: EventName, column: string): string =>
    `SELECT ${checkColumn(column)} AS key, SUM(_sample_interval) AS n FROM ${ds} WHERE ${aeRange(r)}${aeSite(site)}${aeEvent(name)} GROUP BY key ORDER BY n DESC LIMIT ${TOP_N}`,
  /** `name` summed over one number column: weighted count, sum, min and max. */
  eventNumber: (ds: EventDataset, r: DayRange, site: SiteId | null, name: EventName, column: string): string =>
    `SELECT SUM(_sample_interval) AS n, SUM(_sample_interval * ${checkColumn(column)}) AS total, min(${checkColumn(column)}) AS lo, max(${checkColumn(column)}) AS hi FROM ${ds} WHERE ${aeRange(r)}${aeSite(site)}${aeEvent(name)}`,
} as const;

const COLUMN_RE = /^(?:blob(?:[1-9]|1[0-3])|double[1-4])$/;
function checkColumn(column: string): string {
  if (!COLUMN_RE.test(column)) throw new Error(`insights: not a column: ${JSON.stringify(column)}`);
  return column;
}

/** The fixed columns every event row has, besides its props (`toPoint`, @emunas/analytics/server). */
export const CONTEXT_COLUMNS = {
  site: sqlColumn("site"),
  ui: sqlColumn("ui"),
  path: sqlColumn("path"),
  country: sqlColumn("country"),
  device: sqlColumn("deviceType"),
  browser: sqlColumn("browserName"),
} as const;

/** D1 statements over the rollup tables. `?1`/`?2` are the first and last day; `?3` the site or null (all). */
export const INSIGHTS_D1 = {
  site: "SELECT day, site, pageviews, visitors, visits, visits_first_day, visits_first_week, visits_first_month, vh_visitors FROM daily_site WHERE day >= ?1 AND day <= ?2 AND (?3 IS NULL OR site = ?3) ORDER BY day, site",
  total: "SELECT day, vh_visitors FROM daily_total WHERE day >= ?1 AND day <= ?2 ORDER BY day",
  engagement:
    "SELECT day, site, play_visitors, listen_seconds, onward_library, onward_analyze, onward_visitors FROM daily_engagement WHERE day >= ?1 AND day <= ?2 AND (?3 IS NULL OR site = ?3) ORDER BY day, site",
  milestones: "SELECT site, pct, SUM(visitors) AS visitors FROM daily_milestones WHERE day >= ?1 AND day <= ?2 AND (?3 IS NULL OR site = ?3) GROUP BY site, pct",
  eventsDaily: "SELECT day, name, SUM(events) AS events FROM daily_events WHERE day >= ?1 AND day <= ?2 AND (?3 IS NULL OR site = ?3) GROUP BY day, name ORDER BY day",
  eventsBySite: "SELECT site, name, SUM(events) AS events FROM daily_events WHERE day >= ?1 AND day <= ?2 AND (?3 IS NULL OR site = ?3) GROUP BY site, name",
  since: "SELECT site, since, SUM(visits) AS visits FROM daily_since WHERE day >= ?1 AND day <= ?2 AND (?3 IS NULL OR site = ?3) GROUP BY site, since",
  landing: `SELECT site, path, landings, played, onward FROM (
  SELECT site, path, SUM(landings) AS landings, SUM(played) AS played, SUM(onward) AS onward,
         ROW_NUMBER() OVER (PARTITION BY site ORDER BY SUM(landings) DESC, path) AS n
  FROM daily_landing WHERE day >= ?1 AND day <= ?2 AND (?3 IS NULL OR site = ?3) GROUP BY site, path
) WHERE n <= 15 ORDER BY site, landings DESC`,
  lastRolled: "SELECT MAX(day) AS day FROM rollup_days",
} as const;
