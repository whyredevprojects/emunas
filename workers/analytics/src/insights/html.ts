/**
 * Server-rendered HTML of the Insights dashboard: no script, no outside request. Charts are
 * inline SVG with native `<title>` tooltips (a hover column per day); every chart has its numbers
 * in a table or in its labels too. Colours follow the entity, never its rank: each site keeps its
 * slot (home, library, analyze = categorical slots 1, 2, 3) whatever the filter.
 */
import { EVENTS, MILESTONES, SINCE_BUCKETS, SITE_IDS, type EventName, type PropSpec, type SiteId } from "@emunas/analytics";
import { RANGE_DAYS, type EventDetail, type Live, type Overview, type Params, type PropBreakdown, type SiteTotals } from "./data.ts";
import { INSIGHTS_PATH } from "./paths.ts";

// ---------------------------------------------------------------------------------------------
// Basics

const ESC: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Escapes text for HTML content and quoted attributes. */
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);

const NF = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const NF1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
export const fmt = (n: number): string => NF.format(Math.round(n));
const fmt1 = (n: number): string => NF1.format(n);
export const pct = (a: number, b: number): string => (b > 0 ? `${NF1.format((100 * a) / b)}%` : "–");

export const SITE_LABEL: Readonly<Record<SiteId, string>> = { home: "Home", library: "Library", analyze: "Analyze" };
/** CSS variable of each site's series colour (fixed per site). */
const SITE_VAR: Readonly<Record<SiteId, string>> = { home: "--series-1", library: "--series-2", analyze: "--series-3" };

export function href(params: Params, path: string = INSIGHTS_PATH, change: Partial<Params> = {}): string {
  const p = { ...params, ...change };
  const q = new URLSearchParams();
  q.set("days", String(p.days));
  if (p.site !== null) q.set("site", p.site);
  return `${path}?${q.toString()}`;
}

const CSS = `
:root{color-scheme:light;--surface-0:#f7f7f5;--surface-1:#ffffff;--border:#e4e4e0;--grid:#ececea;--text-primary:#191919;--text-secondary:#666666;--accent:#257de0;
--series-1:#257de0;--series-2:#f47230;--series-3:#00b894;--seq-1:#84b9f3;--seq-2:#519ced;--seq-3:#257de0;--seq-4:#1b64be;--seq-5:#0f4a96;--seq-6:#0e3d7e;--neutral:#8a8a8a}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--surface-0:#111111;--surface-1:#191919;--border:#2e2e2e;--grid:#262626;--text-primary:#efefef;--text-secondary:#9c9c9c;--accent:#338ced;
--series-1:#338ced;--series-2:#e76624;--series-3:#00a888;--seq-1:#1757ac;--seq-2:#1b64be;--seq-3:#2370cd;--seq-4:#338ced;--seq-5:#6aabf1;--seq-6:#9dc8f7;--neutral:#8a8a8a}}
*{box-sizing:border-box}
body{margin:0;background:var(--surface-0);color:var(--text-primary);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--accent)}
header.top{display:flex;flex-wrap:wrap;gap:8px 24px;align-items:baseline;padding:16px 24px;border-bottom:1px solid var(--border);background:var(--surface-1)}
header.top h1{font-size:18px;margin:0}
header.top nav{display:flex;gap:16px}
main{max-width:1180px;margin:0 auto;padding:16px 24px 32px}
.filters{display:flex;flex-wrap:wrap;gap:12px 24px;align-items:center;margin:0 0 8px}
.seg{display:inline-flex;border:1px solid var(--border);border-radius:8px;overflow:hidden;background:var(--surface-1)}
.seg a{padding:4px 12px;text-decoration:none;color:var(--text-primary);border-left:1px solid var(--border)}
.seg a:first-child{border-left:0}
.seg a[aria-current]{background:var(--text-primary);color:var(--surface-1)}
.note{color:var(--text-secondary);font-size:12px;margin:4px 0}
section.card{background:var(--surface-1);border:1px solid var(--border);border-radius:12px;padding:16px 20px;margin:16px 0}
section.card h2{font-size:15px;margin:0 0 2px}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,520px),1fr));gap:0 16px}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px;margin-top:12px}
.tile{border:1px solid var(--border);border-radius:10px;padding:10px 12px}
.tile .v{font-size:24px;font-weight:600;font-variant-numeric:tabular-nums}
.tile .l{color:var(--text-secondary);font-size:12px}
.tile .s{color:var(--text-secondary);font-size:12px;font-variant-numeric:tabular-nums}
table{border-collapse:collapse;width:100%;margin-top:8px;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--grid);vertical-align:top}
th{font-weight:600;color:var(--text-secondary);font-size:12px}
td.n,th.n{text-align:right}
code{font-size:12px}
.legend{display:flex;flex-wrap:wrap;gap:4px 16px;margin:8px 0 0;padding:0;list-style:none;font-size:12px;color:var(--text-secondary)}
.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
.legend i.dash{height:2px;border-top:2px dashed var(--neutral);background:none;border-radius:0;vertical-align:3px}
svg.chart{display:block;width:100%;height:auto;margin-top:8px}
svg.chart text{fill:var(--text-secondary);font-size:11px}
svg.chart .gl{stroke:var(--grid);stroke-width:1}
svg.chart .hit{fill:transparent}
svg.chart .hit:hover{fill:var(--text-primary);fill-opacity:.06}
.bar{position:relative;height:6px;border-radius:3px;background:var(--grid);margin-top:3px;min-width:60px}
.bar span{position:absolute;inset:0 auto 0 0;border-radius:3px;background:var(--seq-3)}
.stack{display:flex;gap:2px;height:14px;margin:6px 0 2px}
.stack span{display:block;height:100%}
.stack span:first-child{border-radius:4px 0 0 4px}.stack span:last-child{border-radius:0 4px 4px 0}
.muted{color:var(--text-secondary)}
footer{margin:32px 0 16px;text-align:center}
footer .dedication{font-size:11px;color:var(--text-secondary)}
`;

function page(title: string, body: string, nav: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<header class="top"><h1>emunas insights</h1><nav>${nav}</nav></header>
<main>
${body}
<footer><p class="dedication" dir="rtl" lang="he">לעילוי נשמת אשר בן ישראל</p></footer>
</main>
</body>
</html>
`;
}

function topNav(params: Params, current: "insights" | "event"): string {
  return [
    `<a href="${esc(href(params))}"${current === "insights" ? ' aria-current="page"' : ""}>Custom events</a>`,
    `<a href="/dashboard">Pageviews (Counterscale)</a>`,
  ].join("");
}

function filters(params: Params, path: string, sites: readonly SiteId[] = SITE_IDS): string {
  const range = RANGE_DAYS.map(
    (d) => `<a href="${esc(href(params, path, { days: d }))}"${params.days === d ? ' aria-current="true"' : ""}>${d === 365 ? "1 year" : `${d} days`}</a>`,
  ).join("");
  const site = [null, ...sites]
    .map((s) => `<a href="${esc(href(params, path, { site: s }))}"${params.site === s ? ' aria-current="true"' : ""}>${s === null ? "All sites" : SITE_LABEL[s]}</a>`)
    .join("");
  return `<div class="filters"><span class="seg" aria-label="Range">${range}</span><span class="seg" aria-label="Site">${site}</span></div>`;
}

function live<T>(l: Live<T>, render: (v: T) => string): string {
  return l.ok ? render(l.value) : `<p class="note">${esc(l.reason)}</p>`;
}

function table(head: readonly string[], rows: readonly (readonly string[])[], numeric: ReadonlySet<number> = new Set()): string {
  if (rows.length === 0) return `<p class="note">No data in this range.</p>`;
  const th = head.map((h, i) => `<th${numeric.has(i) ? ' class="n"' : ""}>${h}</th>`).join("");
  const tr = rows.map((r) => `<tr>${r.map((c, i) => `<td${numeric.has(i) ? ' class="n"' : ""}>${c}</td>`).join("")}</tr>`).join("");
  return `<table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`;
}
const nums = (...i: number[]): ReadonlySet<number> => new Set(i);

/** A cell with the value and a thin bar relative to `max`. */
function barCell(n: number, max: number, text: string = fmt(n)): string {
  const w = max > 0 ? Math.max(0.5, (100 * n) / max) : 0;
  return `${text}<div class="bar" aria-hidden="true"><span style="width:${w.toFixed(1)}%"></span></div>`;
}

function legend(items: readonly { readonly label: string; readonly color: string; readonly dashed?: boolean }[]): string {
  if (items.length < 2) return "";
  return `<ul class="legend">${items.map((i) => `<li><i class="${i.dashed ? "dash" : ""}" style="${i.dashed ? "" : `background:${i.color}`}"></i>${esc(i.label)}</li>`).join("")}</ul>`;
}

// ---------------------------------------------------------------------------------------------
// Line chart (one y-axis; a hover column per day lists every series)

interface Series {
  readonly label: string;
  readonly color: string;
  readonly values: readonly number[];
  readonly dashed?: boolean;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

const shortDay = (d: string): string => {
  const dt = new Date(`${d}T00:00:00Z`);
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

export function lineChart(days: readonly string[], series: readonly Series[], label: string, unit: (n: number) => string = fmt): string {
  if (days.length === 0 || series.length === 0) return `<p class="note">No data in this range.</p>`;
  const W = 760;
  const H = 220;
  const L = 48;
  const R = 12;
  const T = 10;
  const B = 24;
  const pw = W - L - R;
  const ph = H - T - B;
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const x = (i: number): number => L + (days.length === 1 ? pw / 2 : (i * pw) / (days.length - 1));
  const y = (v: number): number => T + ph - (v / max) * ph;
  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(f * max).toFixed(1)}" y2="${y(f * max).toFixed(1)}"/><text x="${L - 6}" y="${(y(f * max) + 4).toFixed(1)}" text-anchor="end">${esc(unit(f * max))}</text>`)
    .join("");
  const ticks = [...new Set([0, Math.floor((days.length - 1) / 2), days.length - 1])]
    .map((i, k, a) => `<text x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="${k === 0 ? "start" : k === a.length - 1 ? "end" : "middle"}">${esc(shortDay(days[i] ?? ""))}</text>`)
    .join("");
  const lines = series
    .map((s) => {
      const pts = s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
      const dots = days.length <= 31 ? s.values.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.5" fill="${s.color}"/>`).join("") : "";
      return `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${s.dashed ? ' stroke-dasharray="5 4"' : ""} points="${pts}"/>${dots}`;
    })
    .join("");
  const colW = days.length === 1 ? pw : pw / (days.length - 1);
  const hits = days
    .map((d, i) => {
      const tip = `${d}\n${series.map((s) => `${s.label}: ${unit(s.values[i] ?? 0)}`).join("\n")}`;
      const x0 = Math.max(L, x(i) - colW / 2);
      const x1 = Math.min(W - R, x(i) + colW / 2);
      return `<rect class="hit" x="${x0.toFixed(1)}" y="${T}" width="${(x1 - x0).toFixed(1)}" height="${ph}"><title>${esc(tip)}</title></rect>`;
    })
    .join("");
  return `${legend(series)}<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">${grid}${ticks}${lines}${hits}</svg>`;
}

const siteSeries = (sites: readonly SiteId[], data: ReadonlyMap<SiteId, readonly number[]>): Series[] =>
  sites.map((s) => ({ label: SITE_LABEL[s], color: `var(${SITE_VAR[s]})`, values: data.get(s) ?? [] }));

// ---------------------------------------------------------------------------------------------
// Overview

function sumTotals(o: Overview): SiteTotals & { allVisitorDays: number } {
  const t: SiteTotals = {
    pageviews: 0, visitorDays: 0, visits: 0, weekly: 0, monthly: 0, playVisitors: 0, listenSeconds: 0,
    onwardLibrary: 0, onwardAnalyze: 0, onwardVisitors: 0, milestones: Object.fromEntries(MILESTONES.map((m) => [m, 0])), fileDownloads: 0,
  };
  for (const s of o.totals.values()) {
    for (const k of ["pageviews", "visitorDays", "visits", "weekly", "monthly", "playVisitors", "listenSeconds", "onwardLibrary", "onwardAnalyze", "onwardVisitors", "fileDownloads"] as const) t[k] += s[k];
    for (const m of MILESTONES) t.milestones[m] = (t.milestones[m] ?? 0) + (s.milestones[m] ?? 0);
  }
  return { ...t, allVisitorDays: o.allSitesVisitorDays ?? t.visitorDays };
}

function tile(value: string, label: string, sub: string = ""): string {
  return `<div class="tile"><div class="v">${value}</div><div class="l">${label}</div>${sub ? `<div class="s">${sub}</div>` : ""}</div>`;
}

function eventCount(o: Overview, name: EventName): number {
  return o.events.find((e) => e.name === name)?.total ?? 0;
}

function rangeNote(o: { ranges: Overview["ranges"] }, rolled: string | null): string {
  const r = o.ranges;
  return `<p class="note">Rollup (D1, every day kept): ${r.rollup.from} to ${r.rollup.to} UTC${rolled === null ? ", nothing rolled yet" : `, last rolled day ${rolled}`}. Live (Analytics Engine): ${r.live.from} to ${r.live.to} UTC${r.liveCapped ? ", capped at the 90 days Analytics Engine keeps" : ""}.</p>`;
}

export function renderOverview(o: Overview): string {
  const p = o.params;
  const t = sumTotals(o);
  const sites = o.sites;

  const tiles = [
    tile(fmt(t.allVisitorDays), "Visitor-days", p.site === null ? "distinct daily visitors, all sites, summed over days" : "distinct daily visitors, summed over days"),
    tile(fmt(t.pageviews), "Pageviews"),
    tile(pct(t.playVisitors, t.visitorDays), "Play rate", `${fmt(t.playVisitors)} visitor-days with a play`),
    tile(fmt(t.listenSeconds / 3600), "Hours listened", `${fmt1(t.listenSeconds / 60 / Math.max(1, t.playVisitors))} min per listener`),
    tile(pct(t.milestones[50] ?? 0, t.visitorDays), "Reached 50%", "of visitor-days, seconds actually listened"),
    tile(fmt(eventCount(o, "download") + eventCount(o, "file_download")), "Downloads", `${fmt(eventCount(o, "download"))} audio, ${fmt(eventCount(o, "file_download"))} files`),
    tile(fmt(eventCount(o, "search")), "Searches"),
    tile(fmt(t.weekly), "Weekly uniques (sum)", "first visit of the ISO week, per site"),
  ].join("");

  const visitors = siteSeries(sites, o.visitorsDaily);
  if (o.allSitesDaily !== null) visitors.push({ label: "All sites (distinct)", color: "var(--neutral)", values: o.allSitesDaily, dashed: true });

  const engagementRows = sites.map((s) => {
    const x = o.totals.get(s);
    if (x === undefined) return [];
    return [
      esc(SITE_LABEL[s]),
      fmt(x.visitorDays),
      fmt(x.pageviews),
      pct(x.playVisitors, x.visitorDays),
      ...MILESTONES.map((m) => pct(x.milestones[m] ?? 0, x.visitorDays)),
      fmt1(x.listenSeconds / 60 / Math.max(1, x.visitorDays)),
      fmt1(x.listenSeconds / 60 / Math.max(1, x.playVisitors)),
      s === "analyze" ? "–" : pct(x.onwardVisitors, x.visitorDays),
      s === "home" ? fmt1((100 * x.fileDownloads) / Math.max(1, x.visitorDays)) : "–",
    ];
  });

  const uniquesRows = sites.map((s) => {
    const x = o.totals.get(s);
    return x === undefined ? [] : [esc(SITE_LABEL[s]), fmt(x.visits), fmt(x.visitorDays), fmt(x.weekly), fmt(x.monthly)];
  });

  const maxEvent = Math.max(0, ...o.events.map((e) => e.total));
  const eventRows = o.events.map((e) => [
    `<a href="${esc(href(p, `${INSIGHTS_PATH}/events/${e.name}`))}"><code>${esc(e.name)}</code></a>`,
    barCell(e.total, maxEvent),
    ...sites.map((s) => fmt(e.bySite[s] ?? 0)),
    sparkline(e.daily),
  ]);
  const unseen = (Object.keys(EVENTS) as EventName[]).filter((n) => !o.events.some((e) => e.name === n));

  const sinceBlock = sites
    .map((s) => {
      const row = o.since.get(s) ?? {};
      const total = SINCE_BUCKETS.reduce((a, b) => a + (row[b] ?? 0), 0);
      if (total === 0) return `<p><strong>${SITE_LABEL[s]}</strong> <span class="muted">no visits</span></p>`;
      const segs = SINCE_BUCKETS.map((b, i) => {
        const v = row[b] ?? 0;
        return v > 0 ? `<span style="flex:${v} 0 0;background:var(--seq-${i + 1})" title="${esc(`${b}: ${fmt(v)} (${pct(v, total)})`)}"></span>` : "";
      }).join("");
      return `<p style="margin:10px 0 0"><strong>${SITE_LABEL[s]}</strong> <span class="muted">${fmt(total)} visits, ${pct(total - (row["first"] ?? 0), total)} returning</span></p><div class="stack" role="img" aria-label="${esc(SITE_LABEL[s])}: time since last visit">${segs}</div>`;
    })
    .join("");
  const sinceTable = table(
    ["Site", ...SINCE_BUCKETS.map((b) => esc(b))],
    sites.map((s) => {
      const row = o.since.get(s) ?? {};
      const total = SINCE_BUCKETS.reduce((a, b) => a + (row[b] ?? 0), 0);
      return [esc(SITE_LABEL[s]), ...SINCE_BUCKETS.map((b) => pct(row[b] ?? 0, total))];
    }),
    nums(1, 2, 3, 4, 5, 6),
  );

  const landingRows = o.landing.map((l) => [esc(SITE_LABEL[l.site]), `<code>${esc(l.path)}</code>`, fmt(l.landings), pct(l.played, l.landings), pct(l.onward, l.landings)]);

  const body = `
${filters(p, INSIGHTS_PATH)}
${rangeNote(o, o.lastRolled)}
<section class="card"><h2>At a glance</h2><p class="note">From the daily rollup. Visitors are distinct daily visitor hashes (shared IPs merge people, mobile IP changes split them; docs/sites/analytics.md §3).</p><div class="tiles">${tiles}</div></section>

<div class="grid2">
<section class="card"><h2>Daily visitors</h2><p class="note">Distinct daily visitor hashes per site; the dashed line counts a visitor once across all sites.</p>${lineChart(o.days, visitors, "Daily visitors per site")}</section>
<section class="card"><h2>Minutes listened per day</h2><p class="note">Seconds of <code>listen</code> events, summed.</p>${lineChart(o.days, siteSeries(sites, o.minutesDaily), "Minutes listened per day per site")}</section>
</div>

<section class="card"><h2>Engagement</h2><p class="note">Shares of visitor-days (sum of daily numerators over sum of daily visitors). Milestones count seconds actually listened, so skipping ahead reaches none. Onward: went on to Library or Analyze.</p>
${table(["Site", "Visitor-days", "Pageviews", "Play rate", ...MILESTONES.map((m) => `Reached ${m}%`), "Min / visitor", "Min / listener", "Onward", "Files / 100"], engagementRows, nums(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11))}</section>

<div class="grid2">
<section class="card"><h2>Returning readers</h2><p class="note">Time since this browser's previous visit to the site (<code>visit</code> events), first to 31 days or more.</p>
${legend(SINCE_BUCKETS.map((b, i) => ({ label: b, color: `var(--seq-${i + 1})` })))}${sinceBlock}${sinceTable}</section>
<section class="card"><h2>Unique visitors</h2><p class="note">Visit flags: first visit of the day, ISO week and UTC month in this browser. Over a range that is not whole weeks or months the weekly and monthly sums count partial periods.</p>
${table(["Site", "Visits", "Visitor-days", "Weekly (sum)", "Monthly (sum)"], uniquesRows, nums(1, 2, 3, 4))}</section>
</div>

<section class="card"><h2>Custom events</h2><p class="note">Every event in the allow-list, from the rollup. Open one for its props, pages, languages and devices.</p>
${table(["Event", "Total", ...sites.map((s) => SITE_LABEL[s]), "Per day"], eventRows, nums(1, ...sites.map((_s, i) => i + 2)))}
${unseen.length > 0 ? `<p class="note">No rows in this range: ${unseen.map((n) => `<a href="${esc(href(p, `${INSIGHTS_PATH}/events/${n}`))}"><code>${esc(n)}</code></a>`).join(", ")}.</p>` : ""}</section>

<section class="card"><h2>Most played recordings</h2><p class="note">Live data. Ranked by <code>play_start</code>; "reached 90%" is <code>listen_milestone</code> 90.</p>
${live(o.topShiurim, (rows) => {
  const max = Math.max(0, ...rows.map((r) => r.plays));
  return table(
    ["Recording", "Plays", "Reached 90%", "Completion", "Minutes", "Downloads"],
    rows.map((r) => [`<code>${esc(r.id)}</code>`, barCell(r.plays, max), fmt(r.reached90), pct(r.reached90, r.plays), fmt(r.minutes), fmt(r.downloads)]),
    nums(1, 2, 3, 4, 5),
  );
})}</section>

<div class="grid2">
<section class="card"><h2>Landing pages</h2><p class="note">First visit of the day by path (top 15 per site), and how many of those visitors played or went on.</p>
${table(["Site", "Path", "Landings", "Played", "Onward"], landingRows, nums(2, 3, 4))}</section>
<section class="card"><h2>Files served by home</h2><p class="note">Live data. PDFs and Shiurim Downloader programs (<code>file_download</code>).</p>
${live(o.files, (rows) => {
  const max = Math.max(0, ...rows.map((r) => r.n));
  return table(["File", "Downloads"], rows.map((r) => [`<code>${esc(r.id)}</code>`, barCell(r.n, max)]), nums(1));
})}</section>
</div>

<section class="card"><h2>Languages</h2><p class="note">Live data. Pageviews by the language prefix of the path, and events by the UI language they were sent from.</p>
${live(o.languages, (l) => {
  const pvTotal = l.pageviews.reduce((a, r) => a + r.n, 0);
  const evTotal = l.events.reduce((a, r) => a + r.n, 0);
  return `<div class="grid2"><div>${table(["Path prefix", "Pageviews", "Share"], l.pageviews.map((r) => [esc(r.key), fmt(r.n), pct(r.n, pvTotal)]), nums(1, 2))}</div><div>${table(["UI language", "Events", "Share"], l.events.map((r) => [esc(r.key), fmt(r.n), pct(r.n, evTotal)]), nums(1, 2))}</div></div>`;
})}</section>
`;
  return page("Insights · emunas", body, topNav(p, "insights"));
}

/** A small trend line for a table cell. */
function sparkline(values: readonly number[]): string {
  if (values.length < 2) return "";
  const W = 120;
  const H = 24;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${((i * W) / (values.length - 1)).toFixed(1)},${(H - 2 - (v / max) * (H - 4)).toFixed(1)}`).join(" ");
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><polyline fill="none" stroke="var(--seq-3)" stroke-width="1.5" points="${pts}"/></svg>`;
}

// ---------------------------------------------------------------------------------------------
// One event

function describeSpec(spec: PropSpec): string {
  switch (spec.t) {
    case "enum":
      return `one of ${spec.values.join(", ")}`;
    case "nums":
      return `one of ${spec.values.join(", ")}`;
    case "int":
      return `a whole number from ${spec.min} to ${spec.max}${spec.step === undefined ? "" : `, in steps of ${spec.step}`}`;
    case "bool":
      return "yes or no";
    case "lang":
      return "a UI language";
    case "id":
      return "an id";
    case "route":
      return "a route";
    case "host":
      return "a host";
    case "filekey":
      return "a file key";
  }
}

function renderProp(b: PropBreakdown): string {
  const head = `<h3 style="font-size:14px;margin:16px 0 0"><code>${esc(b.prop)}</code>${b.spec.opt ? ' <span class="muted">(optional)</span>' : ""}</h3><p class="note">${esc(describeSpec(b.spec))}</p>`;
  if (b.kind === "bool") return `${head}${table(["Value", "Events", "Share"], [["yes", fmt(b.yes), pct(b.yes, b.n)], ["no", fmt(b.n - b.yes), pct(b.n - b.yes, b.n)]], nums(1, 2))}`;
  if (b.kind === "number")
    return `${head}${table(["Events", "Sum", "Average", "Min", "Max"], b.n > 0 ? [[fmt(b.n), fmt(b.total), fmt1(b.total / b.n), fmt(b.lo), fmt(b.hi)]] : [], nums(0, 1, 2, 3, 4))}`;
  const total = b.rows.reduce((a, r) => a + r.n, 0);
  const max = Math.max(0, ...b.rows.map((r) => r.n));
  return `${head}${table(["Value", "Events", "Share"], b.rows.map((r) => [r.key === "" ? '<span class="muted">(not sent)</span>' : `<code>${esc(r.key)}</code>`, barCell(r.n, max), pct(r.n, total)]), nums(1, 2))}`;
}

export function renderEvent(d: EventDetail): string {
  const p = d.params;
  const path = `${INSIGHTS_PATH}/events/${d.name}`;
  const def = EVENTS[d.name];
  const body = `
<p><a href="${esc(href(p))}">← All events</a></p>
<h2 style="margin:4px 0"><code>${esc(d.name)}</code></h2>
<p class="note">Sent by ${SITE_IDS.filter((s) => (def.sites as readonly SiteId[]).includes(s)).map((s) => SITE_LABEL[s]).join(", ")}${def.client ? "" : " (written by the Worker, not the browser)"}. Live data from Analytics Engine, ${d.ranges.live.from} to ${d.ranges.live.to} UTC${d.ranges.liveCapped ? " (capped at 90 days)" : ""}.</p>
${filters(p, path, SITE_IDS.filter((s) => (def.sites as readonly SiteId[]).includes(s)))}
${d.sites.length === 0 ? `<p class="note">${esc(SITE_LABEL[p.site ?? "home"])} does not send this event.</p>` : ""}
<section class="card"><h2>Per day</h2>
${live(d.daily, (v) => {
  const total = [...v.bySite.values()].reduce((a, s) => a + s.reduce((x, y) => x + y, 0), 0);
  const vis = v.visitors.reduce((a, b) => a + b, 0);
  return `<div class="tiles">${tile(fmt(total), "Events")}${tile(fmt(vis), "Visitor-days", "distinct daily visitor hashes that sent it")}${tile(vis > 0 ? fmt1(total / vis) : "–", "Per visitor-day")}</div>${lineChart(d.days, siteSeries(d.sites, v.bySite), `${d.name} per day`)}`;
})}</section>
<div class="grid2">
<section class="card"><h2>Props</h2>${Object.keys(def.props).length === 0 ? '<p class="note">This event has no props.</p>' : live(d.props, (bs) => bs.map(renderProp).join(""))}</section>
<section class="card"><h2>Where it was sent from</h2>${live(d.context, (cs) =>
  cs
    .map((c) => {
      const total = c.rows.reduce((a, r) => a + r.n, 0);
      const max = Math.max(0, ...c.rows.map((r) => r.n));
      return `<h3 style="font-size:14px;margin:16px 0 0">${esc(c.label)}</h3>${table(["Value", "Events", "Share"], c.rows.map((r) => [`<code>${esc(r.key)}</code>`, barCell(r.n, max), pct(r.n, total)]), nums(1, 2))}`;
    })
    .join(""),
)}</section>
</div>
`;
  return page(`${d.name} · Insights · emunas`, body, topNav(p, "event"));
}
