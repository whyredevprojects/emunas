import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EVENT_NAMES } from "@emunas/analytics";
import { insightsFetch } from "../src/insights/index.ts";
import { esc, lineChart } from "../src/insights/html.ts";
import { AE_MAX_DAYS, parseParams, ranges } from "../src/insights/data.ts";
import { INSIGHTS_AE, propColumn } from "../src/insights/sql.ts";
import type { Fetch } from "../src/rollup.ts";
import { makeEnv, migrate } from "./helpers.ts";

const NOW = new Date("2026-12-16T12:00:00Z");
const TABLES = ["rollup_days", "daily_site", "daily_total", "daily_since", "daily_events", "daily_engagement", "daily_milestones", "daily_landing"];
const SECRETS = { CF_ACCOUNT_ID: "acc", CF_BEARER_TOKEN: "tok" };

beforeAll(migrate);
beforeEach(async () => {
  for (const t of TABLES) await env.DB.prepare(`DELETE FROM ${t}`).run();
});

async function seed(): Promise<void> {
  const db = env.DB;
  await db.batch([
    db.prepare("INSERT INTO rollup_days VALUES ('2026-12-15', 'x')"),
    db.prepare("INSERT INTO daily_site VALUES ('2026-12-14', 'library', 300, 90, 120, 80, 40, 20, 100)"),
    db.prepare("INSERT INTO daily_site VALUES ('2026-12-15', 'library', 200, 70, 100, 60, 10, 5, 80)"),
    db.prepare("INSERT INTO daily_site VALUES ('2026-12-15', 'home', 50, 20, 30, 25, 9, 4, 25)"),
    db.prepare("INSERT INTO daily_total VALUES ('2026-12-15', 95)"),
    db.prepare("INSERT INTO daily_engagement VALUES ('2026-12-15', 'library', 40, 36000, 0, 0, 0)"),
    db.prepare("INSERT INTO daily_engagement VALUES ('2026-12-15', 'home', 5, 600, 10, 4, 12)"),
    db.prepare("INSERT INTO daily_milestones VALUES ('2026-12-15', 'library', 50, 20)"),
    db.prepare("INSERT INTO daily_events VALUES ('2026-12-15', 'library', 'play_start', 55)"),
    db.prepare("INSERT INTO daily_events VALUES ('2026-12-15', 'home', 'file_download', 7)"),
    db.prepare("INSERT INTO daily_since VALUES ('2026-12-15', 'library', 'first', 30)"),
    db.prepare("INSERT INTO daily_since VALUES ('2026-12-15', 'library', '1d', 70)"),
    db.prepare("INSERT INTO daily_landing VALUES ('2026-12-15', 'library', '/en/shiur/abc/', 40, 20, 0)"),
  ]);
}

/** A fake AE SQL API: answers by the event in the query, and records every query. */
function fakeAE(): { fetch: Fetch; sqls: string[] } {
  const sqls: string[] = [];
  const fetchImpl: Fetch = async (_url, init) => {
    const sql = String(init.body);
    sqls.push(sql);
    let data: Record<string, unknown>[] = [];
    if (sql.includes("blob1 = 'play_start'") && sql.includes("blob5 AS id")) data = [{ id: "rec-1", n: "12" }, { id: "<b>x</b>", n: 3 }];
    else if (sql.includes("blob1 = 'listen_milestone'")) data = [{ id: "rec-1", n: 6 }];
    else if (sql.includes("blob1 = 'listen'")) data = [{ id: "rec-1", n: 1200 }];
    else if (sql.includes("substring(blob3")) data = [{ site: "library", prefix: "en/", n: 10 }, { site: "library", prefix: "yi/", n: 30 }];
    else if (sql.includes("AS day, blob2 AS site")) data = [{ day: "2026-12-15 00:00:00", site: "library", n: 9 }];
    else if (sql.includes("blob6 AS key")) data = [{ key: "o", n: 8 }, { key: "c", n: 2 }];
    else if (sql.includes("SUM(_sample_interval * double1) AS total")) data = [{ n: 10, total: 4, lo: 0, hi: 1 }];
    return Response.json({ data });
  };
  return { fetch: fetchImpl, sqls };
}

const get = (path: string) => new Request(`https://stats.emunas.com${path}`);

describe("Insights", () => {
  it("renders the rollup: tiles, engagement, events, landing pages", async () => {
    await seed();
    const ae = fakeAE();
    const res = await insightsFetch(get("/insights?days=7"), makeEnv(SECRETS), NOW, ae.fetch);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const html = await res.text();
    expect(html).toContain("2026-12-09 to 2026-12-15 UTC");
    expect(html).toContain("last rolled day 2026-12-15");
    // Visitor-days across all sites come from daily_total (95), not the per-site sum.
    expect(html).toMatch(/<div class="v">95<\/div><div class="l">Visitor-days/);
    expect(html).toContain("/insights/events/play_start?days=7");
    expect(html).toContain("/en/shiur/abc/");
    // Library: 40 of 180 visitor-days played; 20 of 180 reached 50%.
    expect(html).toContain("22.2%");
    expect(html).toContain("11.1%");
    // Returning: 70 of 100 Library visits.
    expect(html).toContain("70% returning");
    expect(html).toContain("לעילוי נשמת אשר בן ישראל");
  });

  it("joins the live per-recording rows and escapes what Analytics Engine returns", async () => {
    await seed();
    const ae = fakeAE();
    const html = await (await insightsFetch(get("/insights"), makeEnv(SECRETS), NOW, ae.fetch)).text();
    expect(html).toContain("<code>rec-1</code>");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).not.toContain("<b>x</b>");
    // rec-1: 12 plays, 6 reached 90% (50%), 1200 s = 20 minutes.
    expect(html).toMatch(/rec-1<\/code><\/td><td class="n">12[^]*?<td class="n">6<\/td><td class="n">50%<\/td><td class="n">20<\/td>/);
    expect(html).toMatch(/yi<\/td><td class="n">30<\/td><td class="n">75%/);
  });

  it("says Analytics Engine is not configured without the secrets, and still shows the rollup", async () => {
    await seed();
    const ae = fakeAE();
    const html = await (await insightsFetch(get("/insights"), makeEnv(), NOW, ae.fetch)).text();
    expect(ae.sqls).toEqual([]);
    expect(html).toContain("Analytics Engine is not configured");
    expect(html).toContain("play_start");
  });

  it("puts only allow-listed values into Analytics Engine SQL", async () => {
    const ae = fakeAE();
    for (const path of ["/insights?site=library'--&days=9999", "/insights/events/audio_version?site=x%27%20OR%201=1"]) {
      expect((await insightsFetch(get(path), makeEnv(SECRETS), NOW, ae.fetch)).status).toBe(200);
    }
    expect(ae.sqls.length).toBeGreaterThan(0);
    for (const sql of ae.sqls) {
      expect(sql).not.toMatch(/OR 1=1|'--/);
      expect(sql).toMatch(/FROM (?:emunas_events|metricsDataset)_staging WHERE timestamp >= toDateTime\('\d{4}-\d{2}-\d{2} 00:00:00'\)/);
    }
    // An unknown site falls back to all sites; an unknown range to 28 days.
    expect(parseParams(new URL("https://x/insights?site=evil&days=9999"))).toEqual({ days: 28, site: null });
    expect(parseParams(new URL("https://x/insights?site=home&days=7"))).toEqual({ days: 7, site: "home" });
  });

  it("an event page breaks down every prop, and its context", async () => {
    const ae = fakeAE();
    const res = await insightsFetch(get("/insights/events/play_start?site=library"), makeEnv(SECRETS), NOW, ae.fetch);
    const html = await res.text();
    expect(res.status).toBe(200);
    for (const prop of ["id", "version", "resume", "from"]) expect(html).toContain(`<code>${prop}</code>`);
    expect(html).toContain("UI language");
    expect(html).toContain("Country");
    // resume is a boolean: 4 of 10 yes.
    expect(html).toMatch(/yes<\/td><td class="n">4<\/td><td class="n">40%/);
    expect(ae.sqls.every((s) => !s.includes("index1") || s.includes("index1 = 'library'"))).toBe(true);
  });

  it("every event has a page", async () => {
    for (const name of EVENT_NAMES) {
      const res = await insightsFetch(get(`/insights/events/${name}`), makeEnv(SECRETS), NOW, fakeAE().fetch);
      expect(res.status, name).toBe(200);
    }
    expect((await insightsFetch(get("/insights/events/__proto__"), makeEnv(SECRETS), NOW, fakeAE().fetch)).status).toBe(404);
    expect((await insightsFetch(new Request("https://stats.emunas.com/insights", { method: "POST" }), makeEnv(), NOW)).status).toBe(405);
  });

  it("an AE failure shows a note in its section, not an error page", async () => {
    await seed();
    const failing: Fetch = async () => new Response("boom", { status: 500 });
    const res = await insightsFetch(get("/insights"), makeEnv(SECRETS), NOW, failing);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("The Analytics Engine query failed");
  });
});

describe("Insights helpers", () => {
  it("ranges: the rollup ends yesterday; live ends today and keeps at most 90 days", () => {
    expect(ranges(7, NOW)).toEqual({ rollup: { from: "2026-12-09", to: "2026-12-15" }, live: { from: "2026-12-10", to: "2026-12-16" }, liveCapped: false });
    const year = ranges(365, NOW);
    expect(year.rollup.from).toBe("2025-12-16");
    expect(year.liveCapped).toBe(true);
    expect(Date.parse(year.live.to) - Date.parse(year.live.from)).toBe((AE_MAX_DAYS - 1) * 86_400_000);
  });

  it("SQL builders refuse anything off the allow-lists", () => {
    const r = { from: "2026-12-01", to: "2026-12-07" };
    expect(() => INSIGHTS_AE.eventDaily("emunas_events", r, "evil" as never, "visit")).toThrow();
    expect(() => INSIGHTS_AE.eventDaily("emunas_events", r, null, "nope" as never)).toThrow();
    expect(() => INSIGHTS_AE.eventDaily("emunas_events", { from: "2026-02-30", to: "2026-03-01" }, null, "visit")).toThrow();
    expect(() => INSIGHTS_AE.eventByColumn("emunas_events", r, null, "visit", "blob1; DROP")).toThrow();
    expect(() => propColumn("visit", "nope")).toThrow();
    expect(propColumn("visit", "m")).toBe("double4");
    expect(propColumn("search", "script")).toBe("blob12");
  });

  it("escapes and charts", () => {
    expect(esc(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
    const svg = lineChart(["2026-12-01", "2026-12-02"], [{ label: "A<", color: "red", values: [1, 3] }], "t");
    expect(svg).toContain("<title>2026-12-02\nA&lt;: 3</title>");
    expect(lineChart([], [], "t")).toContain("No data");
  });
});
