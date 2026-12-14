// Analytics report: runs the saved queries of docs/sites/analytics.md and prints tables.
//
//   npx tsx scripts/analytics-report.ts [report ...] [options]
//
// Reports (default: all that the source has): pageviews, uniques, since, cross-site, events,
// top-shiurim, completion, downloads, search, languages. `--list` describes them.
//
// Options:
//   --days <n>            the last n UTC days, today included (default 7)
//   --from <YYYY-MM-DD>   first day (UTC, inclusive); --to <YYYY-MM-DD> last day (default today)
//   --site <id>           one site only (home, library, analyze)
//   --source ae|d1        ae (default): the Analytics Engine SQL API, which keeps 3 months;
//                         d1: the daily rollup in D1 emunas-analytics (kept indefinitely; read
//                         with `wrangler d1 execute --remote`; no per-shiur or per-path reports)
//   --staging             the staging datasets and emunas-analytics-staging
//   --sql                 print the queries and exit (no network, no credentials)
//   --json                print the rows as JSON instead of tables
//
// Credentials, from the environment or else from .env (same parsing as scripts/ingest.ts loadEnv),
// and never printed:
//   - account id: CF_ACCOUNT_ID, else CLOUDFLARE_ACCOUNT_ID;
//   - Analytics Engine (--source ae): an "Account Analytics: Read" token in CF_ANALYTICS_TOKEN,
//     else CF_BEARER_TOKEN, else CLOUDFLARE_API_TOKEN;
//   - D1 (--source d1): wrangler's own login, or CLOUDFLARE_API_TOKEN with D1 read.
//
// Every value put into a query is checked first: days are real `YYYY-MM-DD` dates, the site an id
// of lowercase letters, the dataset one of four fixed names. Rows hold ids, counts and buckets only;
// no search text, IP or user agent is ever recorded (docs/sites/analytics.md).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WRANGLER = "wrangler@4.156.0";
const ANALYTICS_CONFIG = "workers/analytics/wrangler.jsonc";
const DAY_MS = 86_400_000;
const TOP = 25;

type Row = Record<string, unknown>;
type Source = "ae" | "d1";

interface Options {
  reports: string[];
  from: string;
  to: string;
  site: string | null;
  source: Source;
  staging: boolean;
  sqlOnly: boolean;
  json: boolean;
  list: boolean;
}

interface Ctx {
  readonly from: string;
  readonly to: string;
  readonly site: string | null;
  readonly pv: string;
  readonly ev: string;
  readonly langs: readonly string[];
}

/** One saved query: its SQL for a source, and how its rows are printed. */
interface Query {
  readonly title: string;
  readonly sql: string;
  /** Turns the rows into printable tables (default: one table of the rows). */
  readonly shape?: (rows: Row[], ctx: Ctx) => Table[];
}

interface Table {
  readonly title?: string;
  readonly rows: Row[];
}

interface Report {
  readonly about: string;
  readonly ae?: (c: Ctx) => Query[];
  readonly d1?: (c: Ctx) => Query[];
}

class UsageError extends Error {}

// ---------------------------------------------------------------------------------------------
// Values that go into SQL

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const SITE_RE = /^[a-z][a-z0-9-]{0,31}$/;

export function isDay(day: string): boolean {
  return DAY_RE.test(day) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
}

const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, n: number): string => dayOf(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);

/** AE `timestamp` range of [from, to] (whole UTC days). */
const aeRange = (c: Ctx): string => `timestamp >= toDateTime('${c.from} 00:00:00') AND timestamp < toDateTime('${addDays(c.to, 1)} 00:00:00')`;
const aeSite = (c: Ctx): string => (c.site === null ? "" : ` AND index1 = '${c.site}'`);
/** Start of the UTC day; AE returns `YYYY-MM-DD hh:mm:ss`, which `run` cuts to the day. */
const AE_DAY = "toStartOfInterval(timestamp, INTERVAL '1' DAY)";
const d1Range = (c: Ctx): string => `day >= '${c.from}' AND day <= '${c.to}'`;
const d1Site = (c: Ctx): string => (c.site === null ? "" : ` AND site = '${c.site}'`);

// ---------------------------------------------------------------------------------------------
// Shaping helpers

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : 0;
  return Number.isFinite(n) ? Math.round(n) : 0;
};
const pct = (a: number, b: number): string => (b > 0 ? `${((100 * a) / b).toFixed(1)}%` : "-");

/** ISO week of a day, as `YYYY-Www`, and its Monday. */
export function isoWeek(day: string): { week: string; monday: string } {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  const monday = addDays(day, -dow);
  const thursday = new Date(Date.parse(`${monday}T00:00:00Z`) + 3 * DAY_MS);
  const year = thursday.getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  const week = Math.floor((thursday.getTime() - jan1) / DAY_MS / 7) + 1;
  return { week: `${year}-W${String(week).padStart(2, "0")}`, monday };
}

/** Per-day rows with `day`, `site`, `d`, `w`, `m` → daily, weekly (ISO) and monthly unique tables. */
export function uniquesTables(rows: Row[], c: Ctx): Table[] {
  const daily = new Map<string, Row>();
  const weekly = new Map<string, Row>();
  const monthly = new Map<string, Row>();
  const add = (m: Map<string, Row>, key: string, site: string, v: number, extra: Row): void => {
    const row = m.get(key) ?? { ...extra };
    row[site] = num(row[site]) + v;
    m.set(key, row);
  };
  for (const r of rows) {
    const day = String(r["day"]);
    const site = String(r["site"]);
    const { week, monday } = isoWeek(day);
    const month = day.slice(0, 7);
    const weekPartial = monday < c.from || addDays(monday, 6) > c.to;
    const monthPartial = `${month}-01` < c.from || lastOfMonth(month) > c.to;
    add(daily, day, site, num(r["d"]), { day });
    add(weekly, week, site, num(r["w"]), { week: weekPartial ? `${week} (partial)` : week });
    add(monthly, month, site, num(r["m"]), { month: monthPartial ? `${month} (partial)` : month });
  }
  const sorted = (m: Map<string, Row>) => [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, r]) => r);
  return [
    { title: "daily uniques (visits with d = 1)", rows: sorted(daily) },
    { title: "weekly uniques (visits with w = 1, ISO weeks, UTC)", rows: sorted(weekly) },
    { title: "monthly uniques (visits with m = 1, UTC months)", rows: sorted(monthly) },
  ];
}

function lastOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return dayOf(Date.UTC(y, m, 0));
}

/** Rows grouped by `key` with one column per site value (`site` → `col`). */
function pivot(rows: Row[], key: string, col: string, value: string, total?: string): Row[] {
  const out = new Map<string, Row>();
  for (const r of rows) {
    const k = String(r[key]);
    const row = out.get(k) ?? { [key]: k };
    row[String(r[col])] = num(r[value]);
    if (total !== undefined) row[total] = num(row[total]) + num(r[value]);
    out.set(k, row);
  }
  return [...out.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, r]) => r);
}

/** Adds a `share` column per site to rows of `site`, `<bucket>`, `<count>`. */
function withShare(rows: Row[], count: string): Row[] {
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(String(r["site"]), (totals.get(String(r["site"])) ?? 0) + num(r[count]));
  return rows.map((r) => ({ ...r, [count]: num(r[count]), share: pct(num(r[count]), totals.get(String(r["site"])) ?? 0) }));
}

// ---------------------------------------------------------------------------------------------
// The saved queries (docs/sites/analytics.md §5 has the same SQL)

const REPORTS: Readonly<Record<string, Report>> = {
  pageviews: {
    about: "pageviews and Counterscale's cache-daily visitors per site and day",
    ae: (c) => [
      {
        title: `${c.pv}: pageviews and visitors (Counterscale newVisitor) per site and day`,
        sql: `SELECT ${AE_DAY} AS day, blob8 AS site, SUM(_sample_interval) AS pageviews, SUM(_sample_interval * double1) AS visitors FROM ${c.pv} WHERE ${aeRange(c)}${aeSite(c)} GROUP BY day, site ORDER BY day, site`,
      },
    ],
    d1: (c) => [
      {
        title: "daily_site: pageviews, Counterscale visitors, visits and distinct visitor hashes per site and day",
        sql: `SELECT day, site, pageviews, visitors, visits, vh_visitors FROM daily_site WHERE ${d1Range(c)}${d1Site(c)} ORDER BY day, site`,
      },
    ],
  },
  uniques: {
    about: "daily, weekly and monthly unique visitors per site from the visit flags (d/w/m)",
    ae: (c) => [
      {
        title: `${c.ev}: visit flags per site and day`,
        sql: `SELECT ${AE_DAY} AS day, blob2 AS site, SUM(_sample_interval * double1) AS d, SUM(_sample_interval * double2) AS w, SUM(_sample_interval * double4) AS m FROM ${c.ev} WHERE ${aeRange(c)}${aeSite(c)} AND blob1 = 'visit' GROUP BY day, site ORDER BY day, site`,
        shape: uniquesTables,
      },
    ],
    d1: (c) => [
      {
        title: "daily_site: visit flags per site and day",
        sql: `SELECT day, site, visits_first_day AS d, visits_first_week AS w, visits_first_month AS m FROM daily_site WHERE ${d1Range(c)}${d1Site(c)} ORDER BY day, site`,
        shape: uniquesTables,
      },
    ],
  },
  since: {
    about: "time since the previous visit (first, today, 1d, 2-7d, 8-30d, 31d+) per site",
    ae: (c) => [
      {
        title: `${c.ev}: visits by 'since' per site`,
        sql: `SELECT blob2 AS site, blob6 AS since, SUM(_sample_interval) AS visits FROM ${c.ev} WHERE ${aeRange(c)}${aeSite(c)} AND blob1 = 'visit' GROUP BY site, since ORDER BY site, since`,
        shape: (rows) => [{ rows: withShare(rows, "visits") }],
      },
    ],
    d1: (c) => [
      {
        title: "daily_since: visits by 'since' per site",
        sql: `SELECT site, since, SUM(visits) AS visits FROM daily_since WHERE ${d1Range(c)}${d1Site(c)} GROUP BY site, since ORDER BY site, since`,
        shape: (rows) => [{ rows: withShare(rows, "visits") }],
      },
    ],
  },
  "cross-site": {
    about: "distinct daily visitor hashes (vh) per site and across all sites",
    ae: (c) => [
      {
        title: `${c.ev}: distinct visitor hashes per day, per site and all sites`,
        sql: `SELECT ${AE_DAY} AS day, blob2 AS site, count(DISTINCT blob13) AS visitors FROM ${c.ev} WHERE ${aeRange(c)}${aeSite(c)} AND blob13 != '' GROUP BY day, site ORDER BY day, site`,
        shape: (rows) => [{ title: "per site", rows: pivot(rows, "day", "site", "visitors") }],
      },
      {
        title: `${c.ev}: distinct visitor hashes per day, all sites together`,
        sql: `SELECT ${AE_DAY} AS day, count(DISTINCT blob13) AS all_sites FROM ${c.ev} WHERE ${aeRange(c)} AND blob13 != '' GROUP BY day ORDER BY day`,
      },
    ],
    d1: (c) => [
      {
        title: "daily_site.vh_visitors per day",
        sql: `SELECT day, site, vh_visitors AS visitors FROM daily_site WHERE ${d1Range(c)}${d1Site(c)} ORDER BY day, site`,
        shape: (rows) => [{ title: "per site", rows: pivot(rows, "day", "site", "visitors") }],
      },
      { title: "daily_total: all sites together", sql: `SELECT day, vh_visitors AS all_sites FROM daily_total WHERE ${d1Range(c)} ORDER BY day` },
    ],
  },
  events: {
    about: "custom event counts by name per site",
    ae: (c) => [
      {
        title: `${c.ev}: events by name per site`,
        sql: `SELECT blob2 AS site, blob1 AS name, SUM(_sample_interval) AS events FROM ${c.ev} WHERE ${aeRange(c)}${aeSite(c)} GROUP BY site, name ORDER BY site, events DESC`,
      },
    ],
    d1: (c) => [
      {
        title: "daily_events: events by name per site",
        sql: `SELECT site, name, SUM(events) AS events FROM daily_events WHERE ${d1Range(c)}${d1Site(c)} GROUP BY site, name ORDER BY site, events DESC`,
      },
    ],
  },
  "top-shiurim": {
    about: `the ${TOP} most started shiurim (play_start) per site`,
    ae: (c) => [
      {
        title: `${c.ev}: play_start by shiur id`,
        sql: `SELECT blob2 AS site, blob5 AS id, SUM(_sample_interval) AS plays FROM ${c.ev} WHERE ${aeRange(c)}${aeSite(c)} AND blob1 = 'play_start' GROUP BY site, id ORDER BY plays DESC LIMIT ${TOP}`,
      },
    ],
  },
  completion: {
    about: "listens that reached 90% of the duration (listen_milestone pct 90) against play_start",
    ae: (c) => [
      {
        title: `${c.ev}: play_start and listen_milestone 90 per site`,
        sql: `SELECT blob2 AS site, blob1 AS name, SUM(_sample_interval) AS n FROM ${c.ev} WHERE ${aeRange(c)}${aeSite(c)} AND (blob1 = 'play_start' OR (blob1 = 'listen_milestone' AND double1 = 90)) GROUP BY site, name ORDER BY site, name`,
        shape: (rows) => {
          const by = new Map<string, { starts: number; done: number }>();
          for (const r of rows) {
            const s = by.get(String(r["site"])) ?? { starts: 0, done: 0 };
            if (r["name"] === "play_start") s.starts += num(r["n"]);
            else s.done += num(r["n"]);
            by.set(String(r["site"]), s);
          }
          return [{ rows: [...by].map(([site, s]) => ({ site, play_start: s.starts, reached_90: s.done, completion: pct(s.done, s.starts) })) }];
        },
      },
      {
        title: `${c.ev}: listen_milestone 90 by shiur id (top ${TOP})`,
        sql: `SELECT blob2 AS site, blob5 AS id, SUM(_sample_interval) AS reached_90 FROM ${c.ev} WHERE ${aeRange(c)}${aeSite(c)} AND blob1 = 'listen_milestone' AND double1 = 90 GROUP BY site, id ORDER BY reached_90 DESC LIMIT ${TOP}`,
      },
    ],
  },
  downloads: {
    about: "audio downloads (download) and home's PDF downloads (file_download) by id",
    ae: (c) => [
      {
        title: `${c.ev}: downloads by id`,
        sql: `SELECT blob2 AS site, blob1 AS name, blob5 AS id, SUM(_sample_interval) AS downloads FROM ${c.ev} WHERE ${aeRange(c)}${aeSite(c)} AND (blob1 = 'download' OR blob1 = 'file_download') GROUP BY site, name, id ORDER BY downloads DESC LIMIT ${2 * TOP}`,
      },
    ],
  },
  search: {
    about: "searches, the share with zero results, and the result-count buckets per site (never search text)",
    ae: (c) => [
      {
        title: `${c.ev}: searches and zero-result share per site`,
        sql: `SELECT blob2 AS site, SUM(_sample_interval) AS searches, SUM(_sample_interval * double1) AS zero FROM ${c.ev} WHERE ${aeRange(c)}${aeSite(c)} AND blob1 = 'search' GROUP BY site ORDER BY site`,
        shape: (rows) => [{ rows: rows.map((r) => ({ site: r["site"], searches: num(r["searches"]), zero: num(r["zero"]), zero_share: pct(num(r["zero"]), num(r["searches"])) })) }],
      },
      {
        title: `${c.ev}: searches by result-count bucket`,
        sql: `SELECT blob2 AS site, blob6 AS results, SUM(_sample_interval) AS searches FROM ${c.ev} WHERE ${aeRange(c)}${aeSite(c)} AND blob1 = 'search' GROUP BY site, results ORDER BY site, results`,
        shape: (rows) => [{ rows: withShare(rows, "searches") }],
      },
    ],
  },
  languages: {
    about: "pageviews by UI language, from the path prefix (/en/, /yi/, …; home's default-language pages have none)",
    ae: (c) => [
      {
        title: `${c.pv}: pageviews by the first path segment`,
        sql: `SELECT blob8 AS site, substring(blob3, 2, 3) AS prefix, SUM(_sample_interval) AS pageviews FROM ${c.pv} WHERE ${aeRange(c)}${aeSite(c)} GROUP BY site, prefix`,
        shape: (rows, ctx) => {
          const out = new Map<string, Row>();
          for (const r of rows) {
            const prefix = String(r["prefix"]);
            const lang = ctx.langs.find((l) => prefix === l || prefix.startsWith(`${l}/`)) ?? "(no prefix)";
            const key = `${String(r["site"])}\u0000${lang}`;
            const row = out.get(key) ?? { site: r["site"], lang, pageviews: 0 };
            row["pageviews"] = num(row["pageviews"]) + num(r["pageviews"]);
            out.set(key, row);
          }
          const sorted = [...out.values()].sort((a, b) => String(a["site"]).localeCompare(String(b["site"])) || num(b["pageviews"]) - num(a["pageviews"]));
          return [{ rows: withShare(sorted, "pageviews") }];
        },
      },
    ],
  },
};

// ---------------------------------------------------------------------------------------------
// Arguments, credentials, sources

export function parseArgs(argv: readonly string[], today: string = dayOf(Date.now())): Options {
  const o: Options = { reports: [], from: "", to: today, site: null, source: "ae", staging: false, sqlOnly: false, json: false, list: false };
  let days = 7;
  let from: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case "--days":
        days = Number(value());
        if (!Number.isInteger(days) || days < 1 || days > 3660) throw new UsageError("--days needs a whole number from 1 to 3660");
        break;
      case "--from":
        from = value();
        break;
      case "--to":
        o.to = value();
        break;
      case "--site":
        o.site = value();
        if (!SITE_RE.test(o.site)) throw new UsageError(`--site: not a site id: ${JSON.stringify(o.site)}`);
        break;
      case "--source": {
        const v = value();
        if (v !== "ae" && v !== "d1") throw new UsageError("--source needs ae or d1");
        o.source = v;
        break;
      }
      case "--staging":
        o.staging = true;
        break;
      case "--sql":
        o.sqlOnly = true;
        break;
      case "--json":
        o.json = true;
        break;
      case "--list":
        o.list = true;
        break;
      default:
        if (a.startsWith("-")) throw new UsageError(`unknown option ${a}`);
        if (!Object.hasOwn(REPORTS, a)) throw new UsageError(`unknown report ${a} (see --list)`);
        o.reports.push(a);
    }
  }
  if (!isDay(o.to)) throw new UsageError(`--to: not a day: ${JSON.stringify(o.to)}`);
  o.from = from ?? addDays(o.to, -(days - 1));
  if (!isDay(o.from)) throw new UsageError(`--from: not a day: ${JSON.stringify(o.from)}`);
  if (o.from > o.to) throw new UsageError("--from is after --to");
  if (o.reports.length === 0) o.reports = Object.keys(REPORTS).filter((r) => REPORTS[r]![o.source] !== undefined);
  for (const r of o.reports) {
    if (REPORTS[r]![o.source] === undefined) throw new UsageError(`report ${r} needs --source ae (the D1 rollup has no per-id or per-path rows)`);
  }
  return o;
}

/** Same .env parsing as scripts/ingest.ts loadEnv. Values stay in memory; nothing is printed. */
function readDotEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const path = join(ROOT, ".env");
  if (!existsSync(path)) return env;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    env[m[1]!] = m[2]!.replace(/^(["'])(.*)\1$/, "$2");
  }
  return env;
}

function pick(dotEnv: Record<string, string>, names: readonly string[]): string | null {
  for (const n of names) {
    const v = process.env[n] ?? dotEnv[n];
    if (v !== undefined && v.trim() !== "") return v.trim();
  }
  return null;
}

/** The AE SQL API: one query, JSON rows. Errors carry the status and Cloudflare's message only. */
async function queryAE(account: string, token: string, sql: string): Promise<Row[]> {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/analytics_engine/sql`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "text/plain;charset=UTF-8" },
    body: `${sql} FORMAT JSON`,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Analytics Engine SQL API ${res.status}: ${text.slice(0, 300).replace(/\s+/g, " ")}`);
  const body = JSON.parse(text) as { data?: unknown };
  if (!Array.isArray(body.data)) throw new Error("Analytics Engine SQL API returned no data");
  return body.data.filter((r): r is Row => typeof r === "object" && r !== null);
}

/** D1 through `wrangler d1 execute --remote --json` on the analytics Worker's DB binding. */
function queryD1(staging: boolean, sql: string, env: NodeJS.ProcessEnv): Row[] {
  const r = spawnSync(
    "npx",
    ["--yes", WRANGLER, "d1", "execute", "DB", "--remote", "--config", ANALYTICS_CONFIG, `--env=${staging ? "staging" : ""}`, "--json", "--command", sql],
    { cwd: ROOT, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.error) throw new Error(`could not run wrangler: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`wrangler d1 execute failed (exit ${r.status ?? "signal"}):\n${(r.stderr || r.stdout).slice(0, 2000)}`);
  const out = JSON.parse(r.stdout) as { results?: unknown }[];
  return out.flatMap((x) => (Array.isArray(x.results) ? x.results.filter((y): y is Row => typeof y === "object" && y !== null) : []));
}

/** UI languages from @emunas/i18n (`UI_LANGS`), loaded at run time so this script never lists them. */
async function uiLangs(): Promise<readonly string[]> {
  const spec = "@emunas/i18n";
  const mod = (await import(spec)) as { UI_LANGS?: unknown };
  if (!Array.isArray(mod.UI_LANGS)) throw new Error("@emunas/i18n has no UI_LANGS");
  return mod.UI_LANGS.filter((x): x is string => typeof x === "string");
}

// ---------------------------------------------------------------------------------------------
// Output

export function formatTable(rows: Row[]): string {
  if (rows.length === 0) return "  (no rows)";
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  const cell = (v: unknown): string => (v === undefined || v === null ? "" : typeof v === "number" ? String(Math.round(v)) : String(v));
  const numeric = cols.map((c) => rows.every((r) => r[c] === undefined || typeof r[c] === "number" || /^-?\d+(\.\d+)?%?$/.test(cell(r[c])) || cell(r[c]) === "-"));
  const width = cols.map((c) => Math.max(c.length, ...rows.map((r) => cell(r[c]).length)));
  const line = (vals: string[]) => `  ${vals.map((v, i) => (numeric[i] ? v.padStart(width[i]!) : v.padEnd(width[i]!))).join("  ")}`.trimEnd();
  return [line(cols), line(width.map((w) => "-".repeat(w))), ...rows.map((r) => line(cols.map((c) => cell(r[c]))))].join("\n");
}

const HELP = `usage: npx tsx scripts/analytics-report.ts [report ...] [--days n | --from YYYY-MM-DD] [--to YYYY-MM-DD]
       [--site id] [--source ae|d1] [--staging] [--sql] [--json] [--list]`;

async function main(argv: readonly string[]): Promise<number> {
  let o: Options;
  try {
    o = parseArgs(argv);
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`analytics-report: ${e.message}\n${HELP}`);
      return 2;
    }
    throw e;
  }
  if (o.list) {
    for (const [name, r] of Object.entries(REPORTS)) console.log(`${name.padEnd(12)} ${r.about} [${[r.ae && "ae", r.d1 && "d1"].filter(Boolean).join(", ")}]`);
    return 0;
  }
  const ctx: Ctx = {
    from: o.from,
    to: o.to,
    site: o.site,
    pv: o.staging ? "metricsDataset_staging" : "metricsDataset",
    ev: o.staging ? "emunas_events_staging" : "emunas_events",
    langs: await uiLangs(),
  };
  const where = `${o.source === "ae" ? "Analytics Engine" : `D1 ${o.staging ? "emunas-analytics-staging" : "emunas-analytics"}`}, ${o.from} to ${o.to} (UTC)${o.site ? `, site ${o.site}` : ""}`;

  let run: (sql: string) => Promise<Row[]>;
  if (o.sqlOnly) {
    run = () => Promise.resolve([]);
  } else {
    const dotEnv = readDotEnv();
    const account = pick(dotEnv, ["CF_ACCOUNT_ID", "CLOUDFLARE_ACCOUNT_ID"]);
    if (o.source === "ae") {
      const token = pick(dotEnv, ["CF_ANALYTICS_TOKEN", "CF_BEARER_TOKEN", "CLOUDFLARE_API_TOKEN"]);
      if (account === null || token === null) {
        console.error("analytics-report: set CF_ACCOUNT_ID (or CLOUDFLARE_ACCOUNT_ID) and CF_ANALYTICS_TOKEN (Account Analytics: Read) in .env");
        return 2;
      }
      run = (sql) => queryAE(account, token, sql);
    } else {
      const env: NodeJS.ProcessEnv = { ...process.env, WRANGLER_SEND_METRICS: "false" };
      const deployToken = pick(dotEnv, ["CLOUDFLARE_API_TOKEN"]);
      if (account !== null) env["CLOUDFLARE_ACCOUNT_ID"] = account;
      if (deployToken !== null) env["CLOUDFLARE_API_TOKEN"] = deployToken;
      run = (sql) => Promise.resolve(queryD1(o.staging, sql, env));
    }
  }

  const all: Record<string, Row[]> = {};
  let failed = 0;
  if (!o.json) console.log(`# analytics report: ${where}`);
  for (const name of o.reports) {
    const queries = REPORTS[name]![o.source]!(ctx);
    if (!o.json) console.log(`\n## ${name}: ${REPORTS[name]!.about}`);
    for (const q of queries) {
      if (o.sqlOnly) {
        console.log(`\n-- ${q.title}\n${q.sql};`);
        continue;
      }
      try {
        const rows = (await run(q.sql)).map((r) => (typeof r["day"] === "string" ? { ...r, day: r["day"].slice(0, 10) } : r));
        if (o.json) {
          all[`${name}: ${q.title}`] = rows;
          continue;
        }
        console.log(`\n${q.title}`);
        for (const t of q.shape ? q.shape(rows, ctx) : [{ rows }]) {
          if (t.title) console.log(`\n  ${t.title}`);
          console.log(formatTable(t.rows));
        }
      } catch (e) {
        failed++;
        console.error(`\n${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  if (o.json) console.log(JSON.stringify(all, null, 2));
  return failed > 0 ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      console.error(`analytics-report: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    },
  );
}
