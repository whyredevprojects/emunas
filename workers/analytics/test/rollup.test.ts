import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.ts";
import { OTHER_PATH, daysToRoll, landingRows, onwardSite, rollupDay, runDaily, type Fetch } from "../src/rollup.ts";
import { AE, AE_VISITOR_ROW_LIMIT, D1_MAX_PARAMS, ROLLUP_TABLES, eventDataset, insertRows, isDay, pageviewDataset, rowsPerInsert } from "../src/sql.ts";
import { EVENT_NAMES, MILESTONES, SINCE_BUCKETS, SITE_IDS } from "@emunas/analytics";
import { ctx, flushWaitUntil, makeEnv, migrate } from "./helpers.ts";

beforeAll(migrate);

const NOW = new Date("2026-12-11T03:17:00Z");
const YESTERDAY = "2026-12-10";
const TABLES = ["salts", "rollup_days", "daily_site", "daily_total", "daily_since", "daily_events", "daily_engagement", "daily_milestones", "daily_landing"];

beforeEach(async () => {
  for (const t of TABLES) await env.DB.prepare(`DELETE FROM ${t}`).run();
});
afterEach(() => {
  vi.restoreAllMocks();
});

type Rows = Record<string, unknown>[];
interface Fixture {
  pageviews: Rows;
  visits: Rows;
  since: Rows;
  events: Rows;
  vhBySite: Rows;
  vhAll: Rows;
  playVisitors: Rows;
  milestoneVisitors: Rows;
  listenSeconds: Rows;
  outboundByVisitor: Rows;
  playByVisitor: Rows;
  landingByVisitor: Rows;
}

const VH = { a: "aaaaaaaaaaaaaaaa", b: "bbbbbbbbbbbbbbbb", c: "cccccccccccccccc", d: "dddddddddddddddd" };

const DATA: Fixture = {
  pageviews: [
    { site: "library", pageviews: "120", visitors: "40" },
    { site: "home", pageviews: 10, visitors: 3.0000001 },
    { site: "evil", pageviews: 5, visitors: 5 },
  ],
  visits: [{ site: "library", visits: 30, d: 30, w: 12, m: 8 }],
  since: [
    { site: "library", since: "first", visits: 10 },
    { site: "library", since: "1d", visits: 20 },
    { site: "library", since: "bogus'; DROP TABLE x", visits: 1 },
  ],
  events: [
    { site: "library", name: "play_start", events: "7" },
    { site: "library", name: "visit", events: 30 },
    { site: "home", name: "file_download", events: 2 },
    { site: "library", name: "room_tab", events: 1 },
    { site: "nowhere", name: "visit", events: 9 },
  ],
  vhBySite: [
    { site: "library", visitors: 25 },
    { site: "home", visitors: 3 },
  ],
  vhAll: [{ visitors: 26 }],
  playVisitors: [
    { site: "library", play_visitors: "9" },
    { site: "home", play_visitors: 1 },
    { site: "evil", play_visitors: 4 },
  ],
  milestoneVisitors: [
    { site: "library", pct: 25, milestone_visitors: 6 },
    { site: "library", pct: "50", milestone_visitors: 4 },
    { site: "library", pct: 33, milestone_visitors: 2 },
    { site: "analyze", pct: 90, milestone_visitors: 1 },
  ],
  listenSeconds: [{ site: "library", listen_seconds: "5400" }],
  outboundByVisitor: [
    { site: "home", vh: VH.a, host: "library.emunas.com", outbound: 1 },
    { site: "home", vh: VH.a, host: "analyze.emunas.com", outbound: 2 },
    { site: "home", vh: VH.b, host: "analyze.emunas.com", outbound: 1 },
    { site: "home", vh: VH.c, host: "example.org", outbound: 1 },
    { site: "home", vh: "", host: "library.emunas.com", outbound: 1 },
    { site: "library", vh: VH.a, host: "emunas-live-staging.acct.workers.dev", outbound: 1 },
  ],
  playByVisitor: [
    { site: "library", vh: VH.a, plays: 2 },
    { site: "home", vh: VH.b, plays: 1 },
  ],
  landingByVisitor: [
    { site: "home", vh: VH.a, path: "/", landings: 1 },
    { site: "home", vh: VH.b, path: "/", landings: 1 },
    { site: "home", vh: VH.c, path: "/yi/", landings: 1 },
    { site: "library", vh: VH.a, path: "/yi/shiur/s1/", landings: 1 },
    { site: "library", vh: VH.d, path: "/yi/shiur/s1/", landings: 2 },
    { site: "library", vh: VH.c, path: "/x?q=secret", landings: 1 },
  ],
};

/** A fake AE SQL API: answers by the shape of the query, with data only for `dataDay`. */
function fakeAE(dataDay: string, data: Fixture = DATA) {
  const calls: { url: string; auth: string | null; sql: string }[] = [];
  const impl: Fetch = async (url, init) => {
    const sql = String(init.body);
    calls.push({ url, auth: new Headers(init.headers).get("authorization"), sql });
    const pick = (): Rows => {
      if (!sql.includes(`timestamp >= toDateTime('${dataDay} 00:00:00')`)) return [];
      if (sql.includes("AS play_visitors")) return data.playVisitors;
      if (sql.includes("AS milestone_visitors")) return data.milestoneVisitors;
      if (sql.includes("AS listen_seconds")) return data.listenSeconds;
      if (sql.includes("AS outbound")) return data.outboundByVisitor;
      if (sql.includes("AS plays")) return data.playByVisitor;
      if (sql.includes("AS landings")) return data.landingByVisitor;
      if (sql.includes("AS pageviews")) return data.pageviews;
      if (sql.includes("AS d,")) return data.visits;
      if (sql.includes("AS since")) return data.since;
      if (sql.includes("AS name")) return data.events;
      if (sql.includes("GROUP BY site")) return data.vhBySite;
      return data.vhAll;
    };
    return Response.json({ meta: [], data: pick(), rows: 0 });
  };
  return { impl, calls };
}

const secrets = { CF_ACCOUNT_ID: "acc123", CF_BEARER_TOKEN: "tok" };

async function dump(day: string) {
  const site = await env.DB.prepare("SELECT * FROM daily_site WHERE day = ?1 ORDER BY site").bind(day).all();
  const total = await env.DB.prepare("SELECT vh_visitors FROM daily_total WHERE day = ?1").bind(day).all();
  const since = await env.DB.prepare("SELECT site, since, visits FROM daily_since WHERE day = ?1 ORDER BY site, since").bind(day).all();
  const events = await env.DB.prepare("SELECT site, name, events FROM daily_events WHERE day = ?1 ORDER BY site, name").bind(day).all();
  const engagement = await env.DB.prepare(
    "SELECT site, play_visitors, listen_seconds, onward_library, onward_analyze, onward_visitors FROM daily_engagement WHERE day = ?1 ORDER BY site",
  )
    .bind(day)
    .all();
  const milestones = await env.DB.prepare("SELECT site, pct, visitors FROM daily_milestones WHERE day = ?1 ORDER BY site, pct").bind(day).all();
  const landing = await env.DB.prepare("SELECT site, path, landings, played, onward FROM daily_landing WHERE day = ?1 ORDER BY site, path").bind(day).all();
  return {
    site: site.results,
    total: total.results,
    since: since.results,
    events: events.results,
    engagement: engagement.results,
    milestones: milestones.results,
    landing: landing.results,
  };
}

describe("rollupDay", () => {
  it("writes per-site rows, the all-sites vh, since and event counts", async () => {
    const e = makeEnv(secrets);
    const { impl, calls } = fakeAE(YESTERDAY);
    await rollupDay(e, YESTERDAY, impl, NOW);
    expect(calls).toHaveLength(12);
    for (const c of calls) {
      expect(c.url).toBe("https://api.cloudflare.com/client/v4/accounts/acc123/analytics_engine/sql");
      expect(c.auth).toBe("Bearer tok");
    }
    const d = await dump(YESTERDAY);
    expect(d.site).toEqual([
      { day: YESTERDAY, site: "analyze", pageviews: 0, visitors: 0, visits: 0, visits_first_day: 0, visits_first_week: 0, visits_first_month: 0, vh_visitors: 0 },
      { day: YESTERDAY, site: "home", pageviews: 10, visitors: 3, visits: 0, visits_first_day: 0, visits_first_week: 0, visits_first_month: 0, vh_visitors: 3 },
      { day: YESTERDAY, site: "library", pageviews: 120, visitors: 40, visits: 30, visits_first_day: 30, visits_first_week: 12, visits_first_month: 8, vh_visitors: 25 },
    ]);
    expect(d.total).toEqual([{ vh_visitors: 26 }]);
    expect(d.since).toEqual([
      { site: "library", since: "1d", visits: 20 },
      { site: "library", since: "first", visits: 10 },
    ]);
    expect(d.events).toEqual([
      { site: "home", name: "file_download", events: 2 },
      { site: "library", name: "play_start", events: 7 },
      { site: "library", name: "visit", events: 30 },
    ]);
    const rolled = await env.DB.prepare("SELECT day, rolled_at FROM rollup_days").all();
    expect(rolled.results).toEqual([{ day: YESTERDAY, rolled_at: NOW.toISOString() }]);
  });

  it("writes engagement: play visitors, listened seconds, onward visitors, milestones and landing paths", async () => {
    const e = makeEnv(secrets);
    await rollupDay(e, YESTERDAY, fakeAE(YESTERDAY).impl, NOW);
    const d = await dump(YESTERDAY);
    // home: a went on to Library and Analyze (counted once), b to Analyze, c elsewhere (not onward).
    // library: a went on to Analyze on workers.dev staging. Unknown sites are dropped.
    expect(d.engagement).toEqual([
      { site: "analyze", play_visitors: 0, listen_seconds: 0, onward_library: 0, onward_analyze: 0, onward_visitors: 0 },
      { site: "home", play_visitors: 1, listen_seconds: 0, onward_library: 1, onward_analyze: 2, onward_visitors: 2 },
      { site: "library", play_visitors: 9, listen_seconds: 5400, onward_library: 0, onward_analyze: 1, onward_visitors: 1 },
    ]);
    // Only the schema's milestones; a stray pct is dropped.
    expect(d.milestones).toEqual([
      { site: "analyze", pct: 90, visitors: 1 },
      { site: "library", pct: 25, visitors: 6 },
      { site: "library", pct: 50, visitors: 4 },
    ]);
    // Landings joined on site + vh; a path with a query string is not a pathname and is dropped.
    expect(d.landing).toEqual([
      { site: "home", path: "/", landings: 2, played: 1, onward: 2 },
      { site: "home", path: "/yi/", landings: 1, played: 0, onward: 0 },
      { site: "library", path: "/yi/shiur/s1/", landings: 3, played: 1, onward: 1 },
    ]);
    // No visitor hash is stored anywhere.
    for (const t of ["daily_engagement", "daily_milestones", "daily_landing"]) {
      const rows = await env.DB.prepare(`SELECT * FROM ${t}`).all();
      expect(JSON.stringify(rows.results)).not.toMatch(/[0-9a-f]{16}/);
    }
  });

  it("is idempotent: a re-run replaces the day, never adds to it", async () => {
    const e = makeEnv(secrets);
    await rollupDay(e, YESTERDAY, fakeAE(YESTERDAY).impl, NOW);
    const first = await dump(YESTERDAY);
    await rollupDay(e, YESTERDAY, fakeAE(YESTERDAY).impl, NOW);
    expect(await dump(YESTERDAY)).toEqual(first);
    const changed: Fixture = { ...DATA, pageviews: [{ site: "library", pageviews: 1, visitors: 1 }], events: [] };
    await rollupDay(e, YESTERDAY, fakeAE(YESTERDAY, changed).impl, NOW);
    const d = await dump(YESTERDAY);
    expect(d.site.find((r) => r["site"] === "library")?.["pageviews"]).toBe(1);
    expect(d.site.find((r) => r["site"] === "home")?.["pageviews"]).toBe(0);
    expect(d.events).toEqual([]);
  });

  it("fails the day when a per-visitor result reaches the row cap (it may be truncated)", async () => {
    const e = makeEnv(secrets);
    await rollupDay(e, YESTERDAY, fakeAE(YESTERDAY).impl, NOW);
    const before = await dump(YESTERDAY);
    const capped: Fixture = { ...DATA, playByVisitor: Array.from({ length: AE_VISITOR_ROW_LIMIT }, () => ({ site: "library", vh: VH.a, plays: 1 })) };
    await expect(rollupDay(e, YESTERDAY, fakeAE(YESTERDAY, capped).impl, NOW)).rejects.toThrow(/playByVisitor reached/);
    expect(await dump(YESTERDAY)).toEqual(before);
  });

  it("leaves the day untouched when the SQL API fails", async () => {
    const e = makeEnv(secrets);
    await rollupDay(e, YESTERDAY, fakeAE(YESTERDAY).impl, NOW);
    const before = await dump(YESTERDAY);
    const failing: Fetch = async () => new Response("no", { status: 403 });
    await expect(rollupDay(e, YESTERDAY, failing, NOW)).rejects.toThrow(/403/);
    expect(await dump(YESTERDAY)).toEqual(before);
  });
});

describe("runDaily", () => {
  it("rolls yesterday and backfills missing days of the last 7, oldest first", async () => {
    const e = makeEnv(secrets);
    for (const day of ["2026-12-04", "2026-12-06", "2026-12-10"]) {
      await env.DB.prepare("INSERT INTO rollup_days (day, rolled_at) VALUES (?1, 'x')").bind(day).run();
    }
    expect(await daysToRoll(env.DB, NOW)).toEqual(["2026-12-05", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
    const res = await runDaily(e, NOW, fakeAE(YESTERDAY).impl);
    expect(res).toEqual({ rolled: ["2026-12-05", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"], failed: [], skipped: false });
    const days = await env.DB.prepare("SELECT day FROM rollup_days ORDER BY day").all<{ day: string }>();
    expect(days.results.map((r) => r.day)).toEqual(["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
    // A backfilled day with no data still gets its (zero) site rows.
    expect((await dump("2026-12-05")).site).toHaveLength(3);
  });

  it("deletes salts older than yesterday, keeping yesterday's and today's", async () => {
    const e = makeEnv(secrets);
    for (const day of ["2026-11-01", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]) {
      await env.DB.prepare("INSERT INTO salts (day, salt) VALUES (?1, ?2)").bind(day, new Uint8Array(32)).run();
    }
    await runDaily(e, NOW, fakeAE(YESTERDAY).impl);
    const left = await env.DB.prepare("SELECT day FROM salts ORDER BY day").all<{ day: string }>();
    expect(left.results.map((r) => r.day)).toEqual(["2026-12-10", "2026-12-11"]);
  });

  it("without the API secrets: skips the rollup but still deletes old salts", async () => {
    const e = makeEnv();
    await env.DB.prepare("INSERT INTO salts (day, salt) VALUES ('2026-12-01', ?1)").bind(new Uint8Array(32)).run();
    const { impl, calls } = fakeAE(YESTERDAY);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await runDaily(e, NOW, impl)).toEqual({ rolled: [], failed: [], skipped: true });
    expect(calls).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM salts").first<{ n: number }>())?.n).toBe(0);
  });

  it("a failing day is reported and the others still roll; salts are still deleted", async () => {
    const e = makeEnv(secrets);
    await env.DB.prepare("INSERT INTO salts (day, salt) VALUES ('2026-12-01', ?1)").bind(new Uint8Array(32)).run();
    const ok = fakeAE(YESTERDAY).impl;
    const flaky: Fetch = async (url, init) => (String(init.body).includes("timestamp >= toDateTime('2026-12-07 00:00:00')") ? new Response("x", { status: 500 }) : ok(url, init));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await runDaily(e, NOW, flaky);
    expect(res.failed).toEqual(["2026-12-07"]);
    expect(res.rolled).toContain(YESTERDAY);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM salts").first<{ n: number }>())?.n).toBe(0);
  });

  it("the scheduled handler runs it (global fetch to the SQL API)", async () => {
    const e = makeEnv(secrets);
    const { impl, calls } = fakeAE(YESTERDAY);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => impl(String(input instanceof Request ? input.url : input), init ?? {}));
    worker.scheduled({ scheduledTime: NOW.getTime(), cron: "17 3 * * *", noRetry: () => {} } as ScheduledController, e, ctx);
    await flushWaitUntil();
    expect(calls.length).toBeGreaterThanOrEqual(12);
    expect((await dump(YESTERDAY)).total).toEqual([{ vh_visitors: 26 }]);
  });
});

/** D1's per-invocation query limit on Workers Paid (developers.cloudflare.com/d1/platform/limits). */
const D1_QUERIES_PER_INVOCATION = 1000;

describe("D1 limits", () => {
  it("multi-row inserts stay within the bound-parameter limit", () => {
    for (const table of Object.keys(ROLLUP_TABLES) as (keyof typeof ROLLUP_TABLES)[]) {
      const n = rowsPerInsert(table);
      expect(n * ROLLUP_TABLES[table].length).toBeLessThanOrEqual(D1_MAX_PARAMS);
      expect(insertRows(table, n)).toContain(`?${n * ROLLUP_TABLES[table].length})`);
      expect(() => insertRows(table, n + 1)).toThrow();
    }
  });

  it("a full 7-day backfill of a busy day stays under D1's queries per invocation", async () => {
    const busy: Fixture = {
      ...DATA,
      since: SITE_IDS.flatMap((site) => SINCE_BUCKETS.map((since) => ({ site, since, visits: 1 }))),
      events: SITE_IDS.flatMap((site) => EVENT_NAMES.map((name) => ({ site, name, events: 1 }))),
      milestoneVisitors: SITE_IDS.flatMap((site) => MILESTONES.map((pct) => ({ site, pct, milestone_visitors: 1 }))),
      landingByVisitor: SITE_IDS.flatMap((site) =>
        Array.from({ length: 200 }, (_, i) => ({ site, vh: i.toString(16).padStart(16, "0"), path: `/p/${i}/`, landings: 1 })),
      ),
    };
    let queries = 0;
    const db = {
      prepare: (q: string) => {
        queries++;
        return env.DB.prepare(q);
      },
      batch: (stmts: D1PreparedStatement[]) => env.DB.batch(stmts),
    } as unknown as D1Database;
    // Every day of the backfill gets the busy data.
    const all: Fetch = async (url, init) => {
      const sql = String(init.body).replace(/toDateTime\('\d{4}-\d{2}-\d{2} 00:00:00'\)/, `toDateTime('${YESTERDAY} 00:00:00')`);
      return fakeAE(YESTERDAY, busy).impl(url, { ...init, body: sql });
    };
    const res = await runDaily(makeEnv({ ...secrets, DB: db }), NOW, all);
    expect(res.rolled).toHaveLength(7);
    expect(queries).toBeLessThan(D1_QUERIES_PER_INVOCATION / 2);
  });
});

describe("engagement helpers", () => {
  it("onwardSite: Library and Analyze on the domain and on workers.dev, nothing else", () => {
    expect(onwardSite("library.emunas.com", "emunas.com")).toBe("library");
    expect(onwardSite("analyze.emunas.com", "emunas.com")).toBe("analyze");
    expect(onwardSite("emunas-quiet.acct.workers.dev", "emunas.com")).toBe("library");
    expect(onwardSite("emunas-live-staging.acct.workers.dev", "emunas.com")).toBe("analyze");
    for (const h of ["emunas.com", "media.emunas.com", "library.example.org", "emunas-quiet.example.org", "emunas-home.acct.workers.dev", 3]) {
      expect(onwardSite(h, "emunas.com")).toBeNull();
    }
    expect(onwardSite("library.", "")).toBeNull();
  });

  it("landingRows keeps the top paths per site and sums the rest into (other)", () => {
    const rows = [
      { site: "library", vh: VH.a, path: "/a/", landings: 3 },
      { site: "library", vh: VH.b, path: "/b/", landings: 2 },
      { site: "library", vh: VH.c, path: "/c/", landings: 1 },
      { site: "library", vh: VH.d, path: "/d/", landings: 1 },
    ];
    const key = (vh: string) => `library\u0000${vh}`;
    const out = landingRows(rows, new Set([key(VH.a), key(VH.c)]), new Set([key(VH.d)]), 2);
    expect(out.get("library")).toEqual([
      { path: "/a/", landings: 3, played: 3, onward: 0 },
      { path: "/b/", landings: 2, played: 0, onward: 0 },
      { path: OTHER_PATH, landings: 2, played: 1, onward: 1 },
    ]);
  });
});

describe("SQL safety", () => {
  it("accepts only allow-listed datasets and real days", () => {
    expect(pageviewDataset("metricsDataset")).toBe("metricsDataset");
    expect(() => pageviewDataset("metricsDataset; DROP")).toThrow();
    expect(() => eventDataset("other")).toThrow();
    expect(isDay("2026-12-10")).toBe(true);
    for (const bad of ["2026-02-30", "2026-12-10' OR 1=1 --", "20261210", ""]) {
      expect(isDay(bad)).toBe(false);
      expect(() => AE.events("emunas_events", bad)).toThrow();
    }
  });

  it("queries name the env's datasets and the day's bounds", () => {
    expect(AE.pageviews("metricsDataset_staging", "2026-12-31")).toContain(
      "FROM metricsDataset_staging WHERE timestamp >= toDateTime('2026-12-31 00:00:00') AND timestamp < toDateTime('2027-01-01 00:00:00')",
    );
    expect(AE.vhAll("emunas_events", "2026-12-10")).toContain("count(DISTINCT blob13)");
    for (const q of [AE.playVisitors, AE.milestoneVisitors, AE.outboundByVisitor, AE.playByVisitor, AE.landingByVisitor]) {
      const sql = q("emunas_events_staging", "2026-12-10");
      expect(sql).toContain("FROM emunas_events_staging WHERE timestamp >= toDateTime('2026-12-10 00:00:00')");
      expect(sql).toContain("blob13 != ''");
    }
    for (const q of [AE.outboundByVisitor, AE.playByVisitor, AE.landingByVisitor]) {
      expect(q("emunas_events", "2026-12-10")).toMatch(new RegExp(`LIMIT ${AE_VISITOR_ROW_LIMIT}$`));
    }
    expect(AE.landingByVisitor("emunas_events", "2026-12-10")).toContain("blob1 = 'visit' AND double1 = 1");
  });
});
