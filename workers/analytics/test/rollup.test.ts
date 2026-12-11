import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.ts";
import { daysToRoll, rollupDay, runDaily, type Fetch } from "../src/rollup.ts";
import { AE, eventDataset, isDay, pageviewDataset } from "../src/sql.ts";
import { ctx, flushWaitUntil, makeEnv, migrate } from "./helpers.ts";

beforeAll(migrate);

const NOW = new Date("2026-12-11T03:17:00Z");
const YESTERDAY = "2026-12-10";
const TABLES = ["salts", "rollup_days", "daily_site", "daily_total", "daily_since", "daily_events"];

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
}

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
};

/** A fake AE SQL API: answers by the shape of the query, with data only for `dataDay`. */
function fakeAE(dataDay: string, data: Fixture = DATA) {
  const calls: { url: string; auth: string | null; sql: string }[] = [];
  const impl: Fetch = async (url, init) => {
    const sql = String(init.body);
    calls.push({ url, auth: new Headers(init.headers).get("authorization"), sql });
    const pick = (): Rows => {
      if (!sql.includes(`timestamp >= toDateTime('${dataDay} 00:00:00')`)) return [];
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
  return { site: site.results, total: total.results, since: since.results, events: events.results };
}

describe("rollupDay", () => {
  it("writes per-site rows, the all-sites vh, since and event counts", async () => {
    const e = makeEnv(secrets);
    const { impl, calls } = fakeAE(YESTERDAY);
    await rollupDay(e, YESTERDAY, impl, NOW);
    expect(calls).toHaveLength(6);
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
    expect(calls.length).toBeGreaterThanOrEqual(6);
    expect((await dump(YESTERDAY)).total).toEqual([{ vh_visitors: 26 }]);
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
  });
});
