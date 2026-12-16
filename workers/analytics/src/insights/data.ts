/**
 * The Insights dashboard's data: the D1 rollup (every day kept, through the last rolled day) and
 * the Analytics Engine SQL API (the last 3 months, through today) for what the rollup has no rows
 * for: per shiur, per file, per prop value. Counts and buckets only; no `vh` is ever read back.
 */
import { EVENTS, MILESTONES, SINCE_BUCKETS, SITE_IDS, isEventName, isSiteId, type EventName, type PropSpec, type SiteId } from "@emunas/analytics";
import { UI_LANGS } from "@emunas/i18n";
import type { Env } from "../env.ts";
import { queryAE, type Fetch } from "../rollup.ts";
import { eventDataset, pageviewDataset } from "../sql.ts";
import { CONTEXT_COLUMNS, INSIGHTS_AE, INSIGHTS_D1, TOP_N, propColumn, type DayRange } from "./sql.ts";

const DAY_MS = 86_400_000;
/** Analytics Engine keeps 3 months; the live range never reaches further back. */
export const AE_MAX_DAYS = 90;
export const RANGE_DAYS = [7, 28, 90, 365] as const;
export type RangeDays = (typeof RANGE_DAYS)[number];
export const DEFAULT_DAYS: RangeDays = 28;

export interface Params {
  readonly days: RangeDays;
  readonly site: SiteId | null;
}

type Row = Readonly<Record<string, unknown>>;

const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, n: number): string => dayOf(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);

/** Reads `days` and `site` from the query; anything not allow-listed falls back to the default. */
export function parseParams(url: URL): Params {
  const d = Number(url.searchParams.get("days"));
  const days = RANGE_DAYS.find((x) => x === d) ?? DEFAULT_DAYS;
  const s = url.searchParams.get("site");
  return { days, site: isSiteId(s) ? s : null };
}

export interface Ranges {
  /** The rollup range: the `days` days through yesterday (the cron rolls a day the morning after). */
  readonly rollup: DayRange;
  /** The Analytics Engine range: through today, at most `AE_MAX_DAYS` days. */
  readonly live: DayRange;
  /** True when `live` is shorter than asked. */
  readonly liveCapped: boolean;
}

export function ranges(days: RangeDays, now: Date): Ranges {
  const today = dayOf(now.getTime());
  const yesterday = addDays(today, -1);
  const liveDays = Math.min(days, AE_MAX_DAYS);
  return {
    rollup: { from: addDays(yesterday, -(days - 1)), to: yesterday },
    live: { from: addDays(today, -(liveDays - 1)), to: today },
    liveCapped: liveDays < days,
  };
}

/** Every day of `r`, in order. */
export function daysOf(r: DayRange): string[] {
  const out: string[] = [];
  for (let d = r.from; d <= r.to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** AE returns 64-bit numbers as strings and weighted sums as floats. */
export const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : 0;
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const day10 = (v: unknown): string => str(v).slice(0, 10);

/** A result from Analytics Engine, which can be unavailable without failing the page. */
export type Live<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

const NOT_CONFIGURED: Live<never> = { ok: false, reason: "Analytics Engine is not configured (the CF_ACCOUNT_ID and CF_BEARER_TOKEN secrets)." };

/** Runs AE queries; without the secrets every result is "not configured". */
export class AeReader {
  constructor(
    private readonly env: Env,
    private readonly fetchImpl: Fetch,
  ) {}

  get configured(): boolean {
    return (this.env.CF_ACCOUNT_ID ?? "") !== "" && (this.env.CF_BEARER_TOKEN ?? "") !== "";
  }

  async run<T>(sqls: readonly string[], shape: (rows: Row[][]) => T): Promise<Live<T>> {
    if (!this.configured) return NOT_CONFIGURED;
    try {
      const rows = await Promise.all(sqls.map((s) => queryAE(this.env, s, this.fetchImpl)));
      return { ok: true, value: shape(rows) };
    } catch (e) {
      console.error("insights:", e instanceof Error ? e.message : String(e));
      return { ok: false, reason: "The Analytics Engine query failed. See the Worker logs." };
    }
  }

  get events() {
    return eventDataset(this.env.AE_EVENTS_DATASET);
  }
  get pageviews() {
    return pageviewDataset(this.env.AE_PAGEVIEWS_DATASET);
  }
}

// ---------------------------------------------------------------------------------------------
// Overview

export interface SiteTotals {
  pageviews: number;
  /** Distinct daily visitor hashes, summed over days (visitor-days). */
  visitorDays: number;
  visits: number;
  weekly: number;
  monthly: number;
  playVisitors: number;
  listenSeconds: number;
  onwardLibrary: number;
  onwardAnalyze: number;
  onwardVisitors: number;
  /** Visitor-days that reached each milestone. */
  milestones: Record<number, number>;
  fileDownloads: number;
}

export interface Overview {
  readonly params: Params;
  readonly ranges: Ranges;
  readonly lastRolled: string | null;
  readonly sites: readonly SiteId[];
  readonly days: readonly string[];
  /** Distinct daily visitor hashes per site and day (`daily_site.vh_visitors`). */
  readonly visitorsDaily: ReadonlyMap<SiteId, readonly number[]>;
  /** Across all sites (`daily_total`); null with a site filter. */
  readonly allSitesDaily: readonly number[] | null;
  readonly minutesDaily: ReadonlyMap<SiteId, readonly number[]>;
  readonly totals: ReadonlyMap<SiteId, SiteTotals>;
  readonly allSitesVisitorDays: number | null;
  /** Events by name: total and per site, and the daily series. */
  readonly events: readonly { readonly name: string; readonly total: number; readonly bySite: Partial<Record<SiteId, number>>; readonly daily: readonly number[] }[];
  readonly since: ReadonlyMap<SiteId, Readonly<Record<string, number>>>;
  readonly landing: readonly { readonly site: SiteId; readonly path: string; readonly landings: number; readonly played: number; readonly onward: number }[];
  readonly topShiurim: Live<readonly ShiurRow[]>;
  readonly files: Live<readonly { readonly id: string; readonly n: number }[]>;
  readonly languages: Live<{ readonly pageviews: readonly LangRow[]; readonly events: readonly LangRow[] }>;
}

export interface ShiurRow {
  readonly id: string;
  readonly plays: number;
  readonly reached90: number;
  readonly minutes: number;
  readonly downloads: number;
}

export interface LangRow {
  readonly key: string;
  readonly n: number;
}

const emptyTotals = (): SiteTotals => ({
  pageviews: 0,
  visitorDays: 0,
  visits: 0,
  weekly: 0,
  monthly: 0,
  playVisitors: 0,
  listenSeconds: 0,
  onwardLibrary: 0,
  onwardAnalyze: 0,
  onwardVisitors: 0,
  milestones: Object.fromEntries(MILESTONES.map((m) => [m, 0])),
  fileDownloads: 0,
});

async function d1All(env: Env, sql: string, r: DayRange, site: SiteId | null): Promise<Row[]> {
  const stmt = env.DB.prepare(sql);
  const res = await (sql.includes("?3") ? stmt.bind(r.from, r.to, site) : stmt.bind(r.from, r.to)).all<Row>();
  return res.results;
}

export async function loadOverview(env: Env, params: Params, now: Date, fetchImpl: Fetch = fetch): Promise<Overview> {
  const rg = ranges(params.days, now);
  const { rollup, live } = rg;
  const sites = params.site === null ? [...SITE_IDS] : [params.site];
  const days = daysOf(rollup);
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const ae = new AeReader(env, fetchImpl);

  const [siteRows, totalRows, engRows, msRows, evDaily, evSite, sinceRows, landRows, last] = await Promise.all([
    d1All(env, INSIGHTS_D1.site, rollup, params.site),
    params.site === null ? d1All(env, INSIGHTS_D1.total, rollup, null) : Promise.resolve([]),
    d1All(env, INSIGHTS_D1.engagement, rollup, params.site),
    d1All(env, INSIGHTS_D1.milestones, rollup, params.site),
    d1All(env, INSIGHTS_D1.eventsDaily, rollup, params.site),
    d1All(env, INSIGHTS_D1.eventsBySite, rollup, params.site),
    d1All(env, INSIGHTS_D1.since, rollup, params.site),
    d1All(env, INSIGHTS_D1.landing, rollup, params.site),
    env.DB.prepare(INSIGHTS_D1.lastRolled).first<{ day: string | null }>(),
  ]);

  const series = (): Map<SiteId, number[]> => new Map(sites.map((s) => [s, days.map(() => 0)]));
  const visitorsDaily = series();
  const minutesDaily = series();
  const totals = new Map<SiteId, SiteTotals>(sites.map((s) => [s, emptyTotals()]));

  for (const r of siteRows) {
    const s = r["site"];
    const i = dayIndex.get(str(r["day"]));
    if (!isSiteId(s) || i === undefined) continue;
    const t = totals.get(s);
    const v = visitorsDaily.get(s);
    if (t === undefined || v === undefined) continue;
    v[i] = num(r["vh_visitors"]);
    t.pageviews += num(r["pageviews"]);
    t.visitorDays += num(r["vh_visitors"]);
    t.visits += num(r["visits"]);
    t.weekly += num(r["visits_first_week"]);
    t.monthly += num(r["visits_first_month"]);
  }
  for (const r of engRows) {
    const s = r["site"];
    const i = dayIndex.get(str(r["day"]));
    if (!isSiteId(s) || i === undefined) continue;
    const t = totals.get(s);
    const m = minutesDaily.get(s);
    if (t === undefined || m === undefined) continue;
    m[i] = num(r["listen_seconds"]) / 60;
    t.playVisitors += num(r["play_visitors"]);
    t.listenSeconds += num(r["listen_seconds"]);
    t.onwardLibrary += num(r["onward_library"]);
    t.onwardAnalyze += num(r["onward_analyze"]);
    t.onwardVisitors += num(r["onward_visitors"]);
  }
  for (const r of msRows) {
    const s = r["site"];
    const t = isSiteId(s) ? totals.get(s) : undefined;
    const pct = num(r["pct"]);
    if (t !== undefined && pct in t.milestones) t.milestones[pct] = (t.milestones[pct] ?? 0) + num(r["visitors"]);
  }

  let allSitesDaily: number[] | null = null;
  let allSitesVisitorDays: number | null = null;
  if (params.site === null) {
    allSitesDaily = days.map(() => 0);
    allSitesVisitorDays = 0;
    for (const r of totalRows) {
      const i = dayIndex.get(str(r["day"]));
      if (i === undefined) continue;
      allSitesDaily[i] = num(r["vh_visitors"]);
      allSitesVisitorDays += num(r["vh_visitors"]);
    }
  }

  const byName = new Map<string, { name: string; total: number; bySite: Partial<Record<SiteId, number>>; daily: number[] }>();
  const eventRow = (name: string) => {
    const e = byName.get(name) ?? { name, total: 0, bySite: {}, daily: days.map(() => 0) };
    byName.set(name, e);
    return e;
  };
  for (const r of evSite) {
    const name = str(r["name"]);
    const s = r["site"];
    if (!isEventName(name) || !isSiteId(s)) continue;
    const e = eventRow(name);
    e.total += num(r["events"]);
    e.bySite[s] = (e.bySite[s] ?? 0) + num(r["events"]);
    if (name === "file_download") {
      const t = totals.get(s);
      if (t !== undefined) t.fileDownloads += num(r["events"]);
    }
  }
  for (const r of evDaily) {
    const name = str(r["name"]);
    const i = dayIndex.get(str(r["day"]));
    if (!isEventName(name) || i === undefined) continue;
    const e = eventRow(name);
    e.daily[i] = (e.daily[i] ?? 0) + num(r["events"]);
  }
  const events = [...byName.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const since = new Map<SiteId, Record<string, number>>(sites.map((s) => [s, Object.fromEntries(SINCE_BUCKETS.map((b) => [b, 0]))]));
  for (const r of sinceRows) {
    const s = r["site"];
    const b = str(r["since"]);
    const row = isSiteId(s) ? since.get(s) : undefined;
    if (row !== undefined && b in row) row[b] = (row[b] ?? 0) + num(r["visits"]);
  }

  const landing = landRows.flatMap((r) => {
    const s = r["site"];
    if (!isSiteId(s)) return [];
    return [{ site: s, path: str(r["path"]), landings: num(r["landings"]), played: num(r["played"]), onward: num(r["onward"]) }];
  });

  const ev = ae.configured ? ae.events : null;
  const topShiurim: Promise<Live<ShiurRow[]>> = ev === null ? Promise.resolve(NOT_CONFIGURED) : ae.run(
    [
      INSIGHTS_AE.byId(ev, live, params.site, "play_start", TOP_N),
      INSIGHTS_AE.byId(ev, live, params.site, "listen_milestone", 500),
      INSIGHTS_AE.secondsById(ev, live, params.site, 500),
      INSIGHTS_AE.byId(ev, live, params.site, "download", 500),
    ],
    ([plays = [], done = [], secs = [], dls = []]) => {
      const m = (rows: Row[]) => new Map(rows.map((r) => [str(r["id"]), num(r["n"])]));
      const [d90, sec, dl] = [m(done), m(secs), m(dls)];
      return plays.map((r) => {
        const id = str(r["id"]);
        return { id, plays: num(r["n"]), reached90: d90.get(id) ?? 0, minutes: (sec.get(id) ?? 0) / 60, downloads: dl.get(id) ?? 0 };
      });
    },
  );
  const files: Promise<Live<{ id: string; n: number }[]>> =
    ev === null
      ? Promise.resolve(NOT_CONFIGURED)
      : params.site !== null && params.site !== "home"
        ? Promise.resolve({ ok: true, value: [] })
        : ae.run([INSIGHTS_AE.files(ev, live)], ([rows = []]) => rows.map((r) => ({ id: str(r["id"]), n: num(r["n"]) })));
  const languages =
    ev === null
      ? Promise.resolve(NOT_CONFIGURED)
      : ae.run([INSIGHTS_AE.pageviewPrefixes(ae.pageviews, live, params.site), INSIGHTS_AE.eventLangs(ev, live, params.site)], ([pv = [], evl = []]) => {
          const byLang = new Map<string, number>();
          for (const r of pv) {
            const prefix = str(r["prefix"]);
            const lang = UI_LANGS.find((l) => prefix === l || prefix.startsWith(`${l}/`)) ?? "(none)";
            byLang.set(lang, (byLang.get(lang) ?? 0) + num(r["n"]));
          }
          const sorted = (m: Map<string, number>): LangRow[] => [...m].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n);
          return { pageviews: sorted(byLang), events: sorted(new Map(evl.map((r) => [str(r["key"]) || "(none)", num(r["n"])]))) };
        });

  return {
    params,
    ranges: rg,
    lastRolled: last?.day ?? null,
    sites,
    days,
    visitorsDaily,
    allSitesDaily,
    minutesDaily,
    totals,
    allSitesVisitorDays,
    events,
    since,
    landing,
    topShiurim: await topShiurim,
    files: await files,
    languages: await languages,
  };
}

// ---------------------------------------------------------------------------------------------
// One event

export type PropBreakdown =
  | { readonly prop: string; readonly kind: "values"; readonly spec: PropSpec; readonly rows: readonly { readonly key: string; readonly n: number }[] }
  | { readonly prop: string; readonly kind: "number"; readonly spec: PropSpec; readonly n: number; readonly total: number; readonly lo: number; readonly hi: number }
  | { readonly prop: string; readonly kind: "bool"; readonly spec: PropSpec; readonly n: number; readonly yes: number };

export interface EventDetail {
  readonly params: Params;
  readonly ranges: Ranges;
  readonly name: EventName;
  readonly sites: readonly SiteId[];
  readonly days: readonly string[];
  readonly daily: Live<{ readonly bySite: ReadonlyMap<SiteId, readonly number[]>; readonly visitors: readonly number[] }>;
  readonly props: Live<readonly PropBreakdown[]>;
  readonly context: Live<readonly { readonly label: string; readonly rows: readonly { readonly key: string; readonly n: number }[] }[]>;
}

/** Number props are summed; booleans counted; enums, ids, hosts, routes and languages grouped. */
function propKind(spec: PropSpec): "values" | "number" | "bool" {
  if (spec.t === "int") return "number";
  if (spec.t === "bool") return "bool";
  return "values";
}

const CONTEXT = [
  ["UI language", CONTEXT_COLUMNS.ui],
  ["Page", CONTEXT_COLUMNS.path],
  ["Country", CONTEXT_COLUMNS.country],
  ["Device", CONTEXT_COLUMNS.device],
  ["Browser", CONTEXT_COLUMNS.browser],
] as const;

export async function loadEvent(env: Env, params: Params, name: EventName, now: Date, fetchImpl: Fetch = fetch): Promise<EventDetail> {
  const rg = ranges(params.days, now);
  const { live } = rg;
  const def = EVENTS[name];
  const allowed = SITE_IDS.filter((s) => (def.sites as readonly SiteId[]).includes(s));
  const sites = params.site === null ? [...allowed] : allowed.includes(params.site) ? [params.site] : [];
  const days = daysOf(live);
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const ae = new AeReader(env, fetchImpl);
  const site = params.site;

  if (!ae.configured) return { params, ranges: rg, name, sites, days, daily: NOT_CONFIGURED, props: NOT_CONFIGURED, context: NOT_CONFIGURED };
  const ds = ae.events;

  const daily = ae.run([INSIGHTS_AE.eventDaily(ds, live, site, name), INSIGHTS_AE.eventVisitorDays(ds, live, site, name)], ([rows = [], vis = []]) => {
    const bySite = new Map<SiteId, number[]>(sites.map((s) => [s, days.map(() => 0)]));
    for (const r of rows) {
      const s = r["site"];
      const i = dayIndex.get(day10(r["day"]));
      const arr = isSiteId(s) ? bySite.get(s) : undefined;
      if (arr !== undefined && i !== undefined) arr[i] = num(r["n"]);
    }
    const visitors = days.map(() => 0);
    for (const r of vis) {
      const i = dayIndex.get(day10(r["day"]));
      if (i !== undefined) visitors[i] = num(r["n"]);
    }
    return { bySite, visitors };
  });

  const entries = Object.entries(def.props as Readonly<Record<string, PropSpec>>);
  const sqls = entries.map(([prop, spec]) =>
    propKind(spec) === "values" ? INSIGHTS_AE.eventByColumn(ds, live, site, name, propColumn(name, prop)) : INSIGHTS_AE.eventNumber(ds, live, site, name, propColumn(name, prop)),
  );
  const props = ae.run(sqls, (results) =>
    entries.map(([prop, spec], i): PropBreakdown => {
      const rows = results[i] ?? [];
      const kind = propKind(spec);
      if (kind === "values") return { prop, kind, spec, rows: rows.map((r) => ({ key: typeof r["key"] === "number" ? String(r["key"]) : str(r["key"]), n: num(r["n"]) })) };
      const r = rows[0] ?? {};
      if (kind === "bool") return { prop, kind, spec, n: num(r["n"]), yes: num(r["total"]) };
      return { prop, kind, spec, n: num(r["n"]), total: num(r["total"]), lo: num(r["lo"]), hi: num(r["hi"]) };
    }),
  );

  const context = ae.run(
    CONTEXT.map(([, col]) => INSIGHTS_AE.eventByColumn(ds, live, site, name, col)),
    (results) => CONTEXT.map(([label], i) => ({ label, rows: (results[i] ?? []).map((r) => ({ key: str(r["key"]) || "(none)", n: num(r["n"]) })) })),
  );

  return { params, ranges: rg, name, sites, days, daily: await daily, props: await props, context: await context };
}
