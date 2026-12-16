# Analytics: what the sites count, where it goes, how to read it

First-party, cookieless analytics for the three sites: home (`<domain>`), Library
(`library.<domain>`) and Analyze (`analyze.<domain>`). Pageviews go to Counterscale 3.4.1,
installed from npm and not modified. Custom events (listening, downloads, search buckets, UI
choices) go to our own Analytics Engine dataset. A daily cron rolls both into D1, where the data
is kept indefinitely. Analytics Engine itself keeps 3 months.

Code: `packages/analytics` (`@emunas/analytics`: the event schema, the client, the row layout, the
`/_e` forwarder), `workers/analytics` (`emunas-analytics`: the Counterscale wrapper, the
`Collector` entrypoint, the rollup), and each site's `worker/index.ts`. Deploy and provisioning are
in `ops-runbook.md` (§1, §3, §5 and §12).

## 1. How a beacon travels

```
browser ──/_e/collect, /_e/cache, /_e/event (same origin)──▶ site Worker (emunas-home | -quiet | -live)
        forwardAnalytics: allow-listed headers only, no cookies, body ≤ 4 KB,
        sets x-emunas-site / -country / -ip
   ──service binding ANALYTICS (entrypoint "Collector")──▶ emunas-analytics
        drops bots, DNT and GPC; rate-limits per site + IP (the IP is the key only)
        /collect, /cache → Counterscale with a synthetic UA → metricsDataset
        /event          → parseBatch → toPoint (+ daily visitor hash) → emunas_events
```

- **Same origin, first party.** Every request goes to the page's own host under `/_e/*`. No
  third-party script, host or request is involved, so the sites' rule "nothing loads from outside
  the site except the audio and outbound links" still holds, and readers on filtered connections
  are counted whenever the page itself loads. The tracker code is bundled from npm
  (`@counterscale/tracker`) into a lazy chunk. Nothing is fetched from Counterscale.
- **The site sets the site id.** The client's `sid` is overwritten by the site Worker, so a page
  cannot count as another site. The ids are `home`, `library` and `analyze` (`SITE_IDS`).
- **Option A (a direct collector on `e.<domain>`)** stays possible through `EMUNAS_STATS_URL` and
  the analytics Worker's `COLLECT_HOST` var, but it is off. Turning it on is a deliberate change of the
  same-origin rule, and the CSP renderer then adds that origin to `connect-src`.
- **Two dashboards** share `stats.<domain>`, behind one Cloudflare Access application:
  **Insights** (`/insights`, ours, §12; `/` redirects there) for the custom events and the D1
  rollup, and Counterscale's (`/dashboard`) for pageviews, referrers, countries and browsers.
- **Counterscale's dashboard** is unmodified.
  Its Admin link (`/admin-redirect`) is answered by the wrapper, which sends it to this Worker's
  page in the Cloudflare dashboard (`WORKER_NAME`); Counterscale's own names a Worker "counterscale".
  The wrapper also verifies the Access JWT, and it refuses every request while `ACCESS_TEAM_DOMAIN`
  or `ACCESS_AUD` is empty. Counterscale's password login is off (`CF_AUTH_ENABLED="false"`). The
  collector, cache and tracker paths return 404 on that host.

### Build switch: `EMUNAS_STATS_URL` and `EMUNAS_STATS_TEST`

`statsTarget(env)` in `@emunas/links` decides, at build time, whether a site contains analytics
code at all:

| `EMUNAS_STATS_URL` | Deploy build (`CI` + `EMUNAS_DEPLOY`) | Any other build (dev, unit, e2e, Lighthouse, PR builds and previews) |
|---|---|---|
| unset or empty | `/_e` (same origin) | none: the analytics code is tree-shaken out |
| `off` | none | none |
| `/_e` (a root path) | that path | that path |
| `https://e.<domain>` | option A (added to `connect-src`) | option A |

`EMUNAS_STATS_TEST=1` makes a **test build**. Its analytics runs only on pages that set
`window.__emunasStatsTest = true` (the Playwright specs do it with `addInitScript`), and only the
webdriver and bot-UA checks are lifted. GPC, DNT and the opt-out cookie stay testable.
`statsTarget` throws if it is set in a deploy build, and deploy.yml's "Check configuration" stops
earlier still. In CI only the Live build in `build-test` is a test build (`EMUNAS_STATS_URL=/_e`,
`EMUNAS_STATS_TEST=1`). The Library shell suite makes its own test build, and the catalog suite
makes a build without stats. All the other e2e, cross-site and Lighthouse jobs blank both variables.
`EMUNAS_STATS_URL` can be set as a GitHub variable (ops-runbook §4); unset is the default.

## 2. What is collected, and why

| What | Where | Why |
|---|---|---|
| A pageview: site, host, path (pathname only, language prefix kept), referrer host, country (`cf.country`), browser family and major version, device type, UTM tags | `metricsDataset` (Counterscale) | which pages are read, in which language, from where |
| Counterscale's "new visitor" and bounce flags, from its cookieless `/cache` hit counter | `metricsDataset` | daily visitors per site (§3). Bounce is not a KPI here: see §11 |
| A `visit` event per counted pageview: first visit of the UTC day / ISO week / UTC month (`d`/`w`/`m`) and the time since the last visit (`since`) | `emunas_events` | weekly and monthly uniques and the share of returning readers (§3) |
| Listening (Library: the shiur page, and the play buttons of "this week" with `play_start` `from` = `this-week`, sent once the file plays): `play_start`, `listen_milestone` (25/50/75/90% of the duration *actually listened*), `listen` (seconds, in 10 s steps), `listen_end`, `audio_version` | `emunas_events` | which shiurim are heard, and how far. Library and Analyze send all of them; home sends the first four from its This week players (the recording id, version `o`; `apps/home/src/lib/listen-stats.ts`, loaded on the first play) |
| `download` (audio), `file_download` (home's PDFs and Shiurim Downloader programs, written by the home Worker itself) | `emunas_events` | what is taken away |
| `search` (result-count bucket, query-length bucket, zero results, mode, filter count (Library: 1 under a spoken-language choice), script), `search_pick` (rank, kind) | `emunas_events` | whether search finds things. **Never the words searched for.** |
| UI choices: `ui_switch`, `lang_settings`, `lang_filter` (Library's spoken-language choice: both, yi or en), `timelink`, `transcript_open`, `room_tab`, `transcript_back`, `explore_filter`, `explore_view`, `skip_undo`, `shelf`, `feedback` (never the note text), `outbound` (host only) | `emunas_events` | which features are used. Home's search field submits to the Library's search page and counts as an `outbound` to the Library host: **never the query** |
| The daily visitor hash `vh` on every event row (server-side only) | `emunas_events` blob13 | daily uniques per site and across the three sites (§3) |

Every event prop is an enum, an id pattern, a bounded number, a boolean or a UI language
(`EVENTS` in `packages/analytics/src/events.ts`); there is no free-text field. So no transcript
text, search text or personal data can pass validation. Unknown props reject the event.

## 3. Unique visitors: three measures side by side

None of the three is exact. They are reported next to each other, never merged into one number.

| Measure | How | Granularity | Undercounts when | Overcounts when |
|---|---|---|---|---|
| **Counterscale cache-daily** (`metricsDataset` double1, D1 `daily_site.visitors`) | The browser's HTTP cache of `/_e/cache?sid=<site>` acts as a hit counter. The first hit of the day is a new visitor. | per site, per day | the browser shares a cache between people (a shared family computer) | private windows, cleared caches, several browsers or devices per person |
| **Visit flags** (`visit` d/w/m + `since`, D1 `visits_first_*`, `daily_since`) | `localStorage["emunas:lv"]` holds the date of the last counted visit to *this* site. Each pageview sends only the booleans and the `since` bucket, never a date or an id. | per site; day, ISO week, UTC month | storage shared between people | private windows, cleared storage, several browsers or devices; no JS (no event) |
| **Daily visitor hash** (`vh`, D1 `vh_visitors`, `daily_total`) | `vh = SHA-256(dailySalt ‖ IP ‖ 0x00 ‖ full UA)[:16 hex]`, no site in the input, so one browser has the same `vh` on all three sites that day. The salt is random per UTC day and deleted after about 48 h. | per site and **across all sites**, daily only | **shared filter, proxy, NAT or office IPs merge people. This is likely large for readers on filtered connections**, many of whom share one filter's IP; also AE **sampling** at volume (`count(DISTINCT)` over sampled rows undercounts) | **mobile IP changes** during the day and **browser updates** split one person in two |

Notes:

- Weekly uniques are `SUM(w)` over exactly one ISO week (Monday 00:00 to Sunday 24:00 UTC), and
  monthly uniques are `SUM(m)` over exactly one UTC month. A partial period gives a partial count;
  the report marks it `(partial)`.
- There is no weekly or monthly hash: a longer-lived hash would link a person's days together.
  No lasting per-person id exists anywhere (owner decision).
- Home's `file_download` rows have an empty `vh`, because the home Worker writes them without a
  salt. They are not counted in `vh` uniques.
- `since` buckets are `first`, `today`, `1d`, `2-7d`, `8-30d` and `31d+` (UTC calendar days).

## 4. Privacy guarantees

- **No cookies for counting.** The only cookie is the opt-out, `emunas_noanalytics=1`
  (`Domain=<apex>`, so one choice covers all three sites, `Path=/`, one year, `SameSite=Lax`,
  `Secure` on https). It is set by the toggle on the home Privacy page. The one `localStorage` key,
  `emunas:lv`, holds a date only and is cleared by opting out.
- **DNT and GPC are honoured** twice: the client sends nothing (`statsAllowed`), and the Collector
  drops any request with `Sec-GPC: 1` or `DNT: 1`. Bots (`isBotUA`), `navigator.webdriver` and the
  opt-out cookie also stop the client.
- **No IP is stored.** The IP is the rate-limit key and an input to the in-memory `vh` hash only.
- **No real user agent is stored.** The Collector hands Counterscale a synthetic UA (browser family
  and major version, OS family, mobile/tablet/desktop; `workers/analytics/src/ua.ts`), so
  `metricsDataset` blob2 never holds a real one. Events keep only the device type and browser name.
- **The salt is deleted daily.** The cron deletes salts older than yesterday, so after about 48 h no
  `vh` can be recomputed from an IP.
- **No search text.** Search is counted in buckets only (`search` event), and the dashboard has no
  "top searches".
- **No transcript text** can reach a row (closed schema; the analytics bundles are scanned by the
  guard post-pass like every other output).
- The **Privacy page** is on home: `/privacy/`, `/yi/privacy/`, `/he/privacy/` (built by
  `homePrivacyUrl(homeOrigin, lang)` in `@emunas/links`, page name `HOME_PRIVACY_PAGE`). Each site
  links to it from its footer links row, never next to the dedication line. Copy: `PRIVACY_SECTIONS`
  and `SITE_STATS_COPY` in `packages/i18n/src/vocab/site-stats.ts`. The Yiddish needs a native
  reader (copy-review.md §8).

## 5. Analytics Engine column maps

### `metricsDataset` (`metricsDataset_staging`): Counterscale pageviews

The name is hardcoded in Counterscale's dashboard queries: never rename it. Layout from
`@counterscale/server` 3.4.1 `app/analytics/collect.ts`.

| Column | Holds |
|---|---|
| index1 | site id |
| blob1 | host |
| blob2 | user agent: **our synthetic UA**, never the real one |
| blob3 | path |
| blob4 | country |
| blob5 | referrer |
| blob6 | browser name |
| blob7 | device model (empty: the synthetic UA has none) |
| blob8 | site id |
| blob9 | browser version (major) |
| blob10 | device type |
| blob11–blob15 | utm source, medium, campaign, term, content |
| double1 | new visitor (1 on the first hit of the day: cache-daily) |
| double2 | new session (unused, always 0) |
| double3 | bounce (1, then −1 on the second hit, else 0) |

### `emunas_events` (`emunas_events_staging`): custom events

One row per event, built by `toPoint` (`packages/analytics/src/server.ts`).

| Column | Holds |
|---|---|
| index1 | site |
| blob1 | event name |
| blob2 | site |
| blob3 | UI language (`""` when unknown) |
| blob4 | path (pathname only) |
| blob5 | `id` column |
| blob6 | `k1` |
| blob7 | `k2` |
| blob8 | `k3` |
| blob9 | country |
| blob10 | device type |
| blob11 | browser name |
| blob12 | `k4` |
| blob13 | `vh`, the daily visitor hash (Worker only; `""` without one) |
| double1 | `v1` |
| double2 | `v2` |
| double3 | weight, always 1 |
| double4 | `v3` |

Per event, prop → column (`COLUMN_MAP`; booleans are 0/1 doubles, so they sum):

| Event | Props |
|---|---|
| `play_start` | `id` blob5, `version` blob6, `resume` double1, `from` blob7 |
| `listen_milestone` | `id` blob5, `pct` double1 |
| `listen` | `id` blob5, `sec` double1 |
| `listen_end` | `id` blob5 |
| `audio_version` | `to` blob6 |
| `download` | `id` blob5, `version` blob6, `part` double1 |
| `timelink` | `from` blob6 |
| `transcript_open` | — |
| `room_tab` | `tab` blob6 |
| `transcript_back` | — |
| `search` | `results` blob6, `qlen` blob7, `zero` double1, `mode` blob8, `filters` double2, `script` blob12 |
| `search_pick` | `rank` double1, `kind` blob6 |
| `ui_switch` | `from` blob6, `to` blob7, `at` blob8 |
| `lang_settings` | `audio` blob6, `read` blob7 |
| `lang_filter` | `audio` blob6 |
| `explore_filter` | `facet` blob6, `op` blob7, `key` blob5 |
| `explore_view` | `view` blob6, `lens` blob7, `unit` blob8 |
| `skip_undo` | `kind` blob6 |
| `feedback` | `via` blob6, `reason` blob7, `outcome` blob8 |
| `shelf` | `action` blob6, `n` double1 |
| `outbound` | `host` blob6 |
| `visit` | `d` double1, `w` double2, `m` **double4**, `since` blob6 |
| `file_download` | `id` blob5, `ref` blob6 (home Worker only) |

Every count must be weighted: `SUM(_sample_interval)`, never `count()`. Analytics Engine samples
at volume.

## 6. D1 rollup

Database `emunas-analytics` (staging `emunas-analytics-staging`), binding `DB`, schema in
`workers/analytics/migrations/` (`0001_init.sql`, `0002_engagement.sql`), statements in `workers/analytics/src/sql.ts`.
deploy.yml applies the migrations (`d1 migrations apply DB --remote`) before the Worker deploys.
ci.yml applies them to a local database.

| Table | Key | Columns |
|---|---|---|
| `salts` | `day` | `salt` (32 random bytes). Today's and yesterday's only. |
| `rollup_days` | `day` | `rolled_at` |
| `daily_site` | `day, site` | `pageviews`, `visitors` (Counterscale cache-daily), `visits` (`visit` events), `visits_first_day`, `visits_first_week`, `visits_first_month` (sums of d/w/m), `vh_visitors` (distinct `vh`) |
| `daily_total` | `day` | `vh_visitors`: distinct `vh` across all sites |
| `daily_since` | `day, site, since` | `visits` |
| `daily_events` | `day, site, name` | `events` |
| `daily_engagement` | `day, site` | `play_visitors` (distinct `vh` with a `play_start`), `listen_seconds` (sum of `listen` seconds, all rows), `onward_library`, `onward_analyze`, `onward_visitors` (distinct `vh` with an `outbound` to the Library host, the Analyze host, either) |
| `daily_milestones` | `day, site, pct` | `visitors`: distinct `vh` with a `listen_milestone` of `pct` (25, 50, 75, 90) |
| `daily_landing` | `day, site, path` | `landings`, `played`, `onward`: first visits of the day (`visit` d=1) by path, and how many of those visitors played or went on (§11). The top 50 paths per site and day; the rest are summed into the path `(other)` |

**Cron** `17 3 * * *` (UTC, both environments), `src/rollup.ts`:

- It rolls yesterday, plus any day of the 7 before today that `rollup_days` lacks (backfill after
  an outage).
- Each day is idempotent: its rows are deleted and rewritten in one D1 batch. The inserts are
  multi-row (`INSERT … VALUES (…), (…)`), each within D1's 100 bound parameters per statement, so a
  day is about 26 statements and a full 7-day backfill stays far below D1's 1,000 queries per
  Worker invocation (Workers Paid; the free plan's 50 would not fit a backfill). A test checks a
  busy 7-day backfill.
- It reads the AE SQL API with the Worker secrets `CF_ACCOUNT_ID` and `CF_BEARER_TOKEN`. Without
  them it logs and skips the rollup, but still deletes old salts.
- The engagement tables (§11) are joined from per-visitor AE rows (one per `vh`) in the Worker's
  memory, and only counts are written. No `vh` reaches D1. These queries return one row per visitor (and
  per path or host) for the day, so their size grows with daily visitors. The AE SQL API documents
  no default or maximum row count (only `LIMIT n` or `LIMIT ALL`), so each of them carries an
  explicit `LIMIT 100000` (`AE_VISITOR_ROW_LIMIT`). A result that reaches it may be truncated: the
  day then fails (logged, listed in `failed`) and keeps its previous rows rather than partial counts.
- Last, it deletes salts older than yesterday, whatever happened before.
- There is no top-searches table. The only per-path table is `daily_landing` (landing pages, top
  50 per site and day).

The staging cron runs too and writes `emunas-analytics-staging`. Its dashboard has no route: use
`wrangler dev --remote --env staging` or SQL. Counterscale's own dashboard always reads
`metricsDataset`, so it shows production data whatever the environment.

## 7. Saved SQL

The same queries are built by `scripts/analytics-report.ts` (§8; `--sql` prints them for any range).
They run against `https://api.cloudflare.com/client/v4/accounts/<account>/analytics_engine/sql`
(POST, body = the SQL, `Authorization: Bearer <Account Analytics: Read token>`). Replace the
dates. For staging, use `metricsDataset_staging` and `emunas_events_staging`.

```sql
-- Pageviews and Counterscale visitors per site per day
SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, blob8 AS site,
       SUM(_sample_interval) AS pageviews, SUM(_sample_interval * double1) AS visitors
FROM metricsDataset
WHERE timestamp >= toDateTime('2026-12-01 00:00:00') AND timestamp < toDateTime('2026-12-08 00:00:00')
GROUP BY day, site ORDER BY day, site;

-- Weekly uniques per site (visit flags): exactly one ISO week, Monday to Monday UTC
SELECT blob2 AS site, SUM(_sample_interval * double2) AS weekly_uniques
FROM emunas_events
WHERE timestamp >= toDateTime('2026-11-30 00:00:00') AND timestamp < toDateTime('2026-12-07 00:00:00')
  AND blob1 = 'visit'
GROUP BY site;

-- Monthly uniques per site: exactly one UTC month (m is double4)
SELECT blob2 AS site, SUM(_sample_interval * double4) AS monthly_uniques
FROM emunas_events
WHERE timestamp >= toDateTime('2026-11-01 00:00:00') AND timestamp < toDateTime('2026-12-01 00:00:00')
  AND blob1 = 'visit'
GROUP BY site;

-- Daily uniques from the flags, per site per day (compare with Counterscale's and vh)
SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, blob2 AS site,
       SUM(_sample_interval * double1) AS d
FROM emunas_events
WHERE timestamp >= toDateTime('2026-12-01 00:00:00') AND timestamp < toDateTime('2026-12-08 00:00:00')
  AND blob1 = 'visit'
GROUP BY day, site ORDER BY day, site;

-- `since` distribution (returning readers and their cadence)
SELECT blob2 AS site, blob6 AS since, SUM(_sample_interval) AS visits
FROM emunas_events
WHERE timestamp >= toDateTime('2026-12-01 00:00:00') AND timestamp < toDateTime('2026-12-08 00:00:00')
  AND blob1 = 'visit'
GROUP BY site, since ORDER BY site, since;

-- Top shiurim by play_start
SELECT blob2 AS site, blob5 AS id, SUM(_sample_interval) AS plays
FROM emunas_events
WHERE timestamp >= toDateTime('2026-12-01 00:00:00') AND timestamp < toDateTime('2026-12-08 00:00:00')
  AND blob1 = 'play_start'
GROUP BY site, id ORDER BY plays DESC LIMIT 25;

-- Completion: listens that reached 90% of the duration, against starts
SELECT blob2 AS site, blob1 AS name, SUM(_sample_interval) AS n
FROM emunas_events
WHERE timestamp >= toDateTime('2026-12-01 00:00:00') AND timestamp < toDateTime('2026-12-08 00:00:00')
  AND (blob1 = 'play_start' OR (blob1 = 'listen_milestone' AND double1 = 90))
GROUP BY site, name ORDER BY site, name;

-- Downloads (audio and home's PDFs) by id
SELECT blob2 AS site, blob1 AS name, blob5 AS id, SUM(_sample_interval) AS downloads
FROM emunas_events
WHERE timestamp >= toDateTime('2026-12-01 00:00:00') AND timestamp < toDateTime('2026-12-08 00:00:00')
  AND (blob1 = 'download' OR blob1 = 'file_download')
GROUP BY site, name, id ORDER BY downloads DESC LIMIT 50;

-- Zero-result search share per site
SELECT blob2 AS site, SUM(_sample_interval) AS searches, SUM(_sample_interval * double1) AS zero
FROM emunas_events
WHERE timestamp >= toDateTime('2026-12-01 00:00:00') AND timestamp < toDateTime('2026-12-08 00:00:00')
  AND blob1 = 'search'
GROUP BY site ORDER BY site;

-- Language split by path prefix (/en/, /yi/, /he/; home's default-language pages have none)
SELECT blob8 AS site, substring(blob3, 2, 3) AS prefix, SUM(_sample_interval) AS pageviews
FROM metricsDataset
WHERE timestamp >= toDateTime('2026-12-01 00:00:00') AND timestamp < toDateTime('2026-12-08 00:00:00')
GROUP BY site, prefix;

-- Cross-site daily uniques (vh), all three sites together
SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, count(DISTINCT blob13) AS all_sites
FROM emunas_events
WHERE timestamp >= toDateTime('2026-12-01 00:00:00') AND timestamp < toDateTime('2026-12-08 00:00:00')
  AND blob13 != ''
GROUP BY day ORDER BY day;

-- Event counts by name per site
SELECT blob2 AS site, blob1 AS name, SUM(_sample_interval) AS events
FROM emunas_events
WHERE timestamp >= toDateTime('2026-12-01 00:00:00') AND timestamp < toDateTime('2026-12-08 00:00:00')
GROUP BY site, name ORDER BY site, events DESC;
```

The report script classifies the language prefixes against `UI_LANGS` from `@emunas/i18n`; in raw SQL,
read the `prefix` column (`en/`, `yi/`, `he/`, …).

Beyond 3 months, use the D1 rollup (`wrangler d1 execute DB --remote --config
workers/analytics/wrangler.jsonc --env= --command "<sql>"`):

```sql
-- Monthly view from the rollup: pageviews, visitors, monthly uniques per site
SELECT substr(day, 1, 7) AS month, site, SUM(pageviews) AS pageviews, SUM(visitors) AS visitor_days,
       SUM(visits_first_month) AS monthly_uniques
FROM daily_site GROUP BY month, site ORDER BY month, site;

-- Cross-site daily uniques next to the per-site ones
SELECT t.day, t.vh_visitors AS all_sites, s.site, s.vh_visitors
FROM daily_total t JOIN daily_site s ON s.day = t.day ORDER BY t.day, s.site;
```

## 8. `scripts/analytics-report.ts`

```sh
npx tsx scripts/analytics-report.ts --list                      # the reports
npx tsx scripts/analytics-report.ts                             # every Analytics Engine report, last 7 days
npx tsx scripts/analytics-report.ts uniques cross-site --days 28
npx tsx scripts/analytics-report.ts top-shiurim --site library --from 2026-12-01 --to 2026-12-07
npx tsx scripts/analytics-report.ts --source d1 pageviews uniques --from 2026-01-01   # the rollup, any age
npx tsx scripts/analytics-report.ts --staging events            # staging datasets / database
npx tsx scripts/analytics-report.ts --sql uniques               # print the SQL only
npx tsx scripts/analytics-report.ts --json search               # rows as JSON
```

- **Reports:** `pageviews`, `uniques` (daily, ISO-weekly and monthly tables from the flags),
  `since`, `cross-site`, `events`, `top-shiurim`, `completion`, `downloads`, `search`, `languages`.
  The D1 source has `pageviews`, `uniques`, `since`, `cross-site` and `events`. The rollup has no
  per-id rows. The engagement tables (§11) are read with `wrangler d1 execute`; the script does
  not report them.
- **Analytics Engine** (`--source ae`, the default): the account id comes from `CF_ACCOUNT_ID`, else
  `CLOUDFLARE_ACCOUNT_ID`. The token comes from `CF_ANALYTICS_TOKEN`, else `CF_BEARER_TOKEN`, else
  `CLOUDFLARE_API_TOKEN`, and it needs **Account Analytics: Read**. The script reads the
  environment first, then `.env` (the same parsing as `scripts/ingest.ts`). It never prints a
  credential. Put a dedicated read-only token in `.env` as `CF_ANALYTICS_TOKEN`.
- **D1** (`--source d1`): the script runs `npx wrangler@4.156.0 d1 execute DB --remote --json` on
  `workers/analytics/wrangler.jsonc` (with `--env=staging` for `--staging`). Wrangler's own login
  is used, or `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from `.env` (D1 read needed).
  Wrangler was chosen over the D1 HTTP API because it resolves the database id from the
  config, so the script never needs it.
- Every value in a query is checked first: the dates are real days, the site is a lowercase id,
  and the dataset is one of four fixed names. The exit code is 1 when a query failed, and 2 on a
  usage or credentials error.

## 9. Owner provisioning (once, before the first staging deploy)

Analytics Engine needs no setup: the datasets (`metricsDataset`, `emunas_events` and their
`_staging` twins) are created on their first write, from the bindings in `wrangler.jsonc`.

1. **Create an API token** "emunas-analytics-read" with **Account → Account Analytics → Read** only.
2. **Create the D1 databases** and commit their ids by PR into `workers/analytics/wrangler.jsonc`
   (top-level `d1_databases` and `env.staging.d1_databases`), replacing the all-zero placeholder:
   ```sh
   npx --yes wrangler@4.156.0 d1 create emunas-analytics
   npx --yes wrangler@4.156.0 d1 create emunas-analytics-staging
   ```
3. **Put the Worker secrets** for each environment. The token is the one from step 1:
   ```sh
   W="npx --yes wrangler@4.156.0"
   $W secret put CF_ACCOUNT_ID   --config workers/analytics/wrangler.jsonc
   $W secret put CF_BEARER_TOKEN --config workers/analytics/wrangler.jsonc
   $W secret put CF_ACCOUNT_ID   --config workers/analytics/wrangler.jsonc --env staging
   $W secret put CF_BEARER_TOKEN --config workers/analytics/wrangler.jsonc --env staging
   ```
   A secret can only be put on an existing Worker. Before the first deploy, either deploy once by
   hand (`$W deploy --config workers/analytics/wrangler.jsonc [--env staging]`, after `npm run
   copy-assets --workspace=@emunas/analytics-worker`) or put the secrets right after the first
   workflow deploy. The rollup skips itself until they are set.
4. **Create the Access application**: Zero Trust → Access → Applications → Self-hosted, domain
   `stats.<domain>` (the whole host), with a policy for the owner. Copy the team domain
   (`<team>.cloudflareaccess.com`) and the Application Audience (AUD) tag into `ACCESS_TEAM_DOMAIN`
   and `ACCESS_AUD` in `workers/analytics/wrangler.jsonc`, in **both** `vars` blocks, by PR.
   Staging has no route, but it needs the values too: it can use the same application's values.
5. Merge. deploy.yml's provisioning check now passes. It fails while any analytics D1 id is a
   placeholder or `ACCESS_*` is empty for the target environment.
6. Optional: put the step 1 token into `.env` as `CF_ANALYTICS_TOKEN` for `scripts/analytics-report.ts`.

The deploy token needs no new scopes beyond D1 edit, Workers Scripts and Workers Routes, which it
already has.

## 10. Smoke checks

**Staging** (after `deploy` with `target: staging`):

- [ ] The run shows "Deploy emunas-analytics" after the api and before the three sites, and the
      analytics D1 migrations were applied.
- [ ] Open a page on `emunas-quiet-staging.<sub>.workers.dev` (no GPC or DNT, no opt-out cookie).
      In devtools: `GET /_e/cache?sid=library` → 200 JSON `{"ht":1}`, then
      `GET /_e/collect?…` → 200 `image/gif`, then `POST /_e/event` → 204.
- [ ] `curl -s -o /dev/null -w '%{http_code}\n' 'https://emunas-quiet-staging.<sub>.workers.dev/_e/collect?p=/'`
      prints 204 (curl's user agent is a bot: nothing is written); `curl -X PUT` on the same URL
      prints 405.
- [ ] A few minutes later, rows appear:
      `npx tsx scripts/analytics-report.ts --staging pageviews events --days 1` shows a `library`
      pageview and a `visit` event, and `cross-site` shows a non-zero `vh` count.
- [ ] Repeat on the staging home and Analyze hosts (`sid=home`, `sid=analyze`). Play a shiur on
      Analyze and in home's This week block; `play_start` appears for both sites.
- [ ] With GPC on (or `emunas_noanalytics=1`), a page load sends no `/_e` request.
- [ ] The next day after 03:17 UTC: `npx tsx scripts/analytics-report.ts --staging --source d1
      pageviews --days 2` shows yesterday's rows, and `salts` holds at most two days
      (`wrangler d1 execute DB --remote --env staging --config workers/analytics/wrangler.jsonc
      --command "SELECT day FROM salts"`).

**Production:**

- [ ] `https://stats.<domain>/` asks for the Access login, then redirects to `/insights`, which
      shows the rollup and the live sections without a "not configured" or "query failed" note.
- [ ] `https://stats.<domain>/dashboard` shows the Counterscale dashboard with the sites `home`,
      `library` and `analyze`.
- [ ] `https://stats.<domain>/collect`, `/cache` and `/tracker.js` → 404.
- [ ] `https://library.<domain>/_e/collect?sid=x&p=/` from a browser → 200 `image/gif`.
- [ ] Each site's CSP `connect-src` is exactly `'self'`: no stats host was added.
- [ ] The footer of each site has the Privacy link, and `/privacy/` on home turns the opt-out on
      and off.
- [ ] After a day: `npx tsx scripts/analytics-report.ts --days 1` returns rows for all three sites.

## 11. Engagement: what to watch instead of bounce

### Why bounce misleads here

Counterscale's bounce flag (`metricsDataset` double3) means one pageview on a site id in the
UTC day. On these sites that is not "the visitor left":

- **Home is a doorway.** Its job is to send readers on to Library or Analyze. Those are other
  hosts and other site ids, so a home visitor who clicks straight into Library has one home
  pageview: a home bounce. The better home gets at its job, the higher its bounce rate.
- **A shiur page is the destination.** A Library visitor who lands on a shiur page from a shared
  link, presses play and listens for an hour has one pageview: a bounce. Listening happens in the
  audio player, not in pageviews.
- Home's PDF and Shiurim Downloader downloads are served by the home Worker. They are not pageviews either.

So bounce is high when the sites work, and it says nothing about listening. Watch the KPIs below
instead. They all answer "did the visitor listen, or go on?". Keep bounce out of reports.

### The KPIs

The denominator is always `daily_site.vh_visitors`, the distinct daily visitor hashes of the
site and day (§3), so numerator and denominator are counted the same way. Everything is per site
and UTC day. Over a longer range, sum the daily numerators and the daily denominators
(visitor-days), never average the daily percentages.

| KPI | Sites | Definition | Table |
|---|---|---|---|
| **Onward rate** | home (any site) | visitors with an `outbound` to the Library or Analyze host ÷ visitors. Also per target (`onward_library`, `onward_analyze`); a visitor who went to both counts once in `onward_visitors` | `daily_engagement` |
| **PDF downloads per 100 visitors** | home | `file_download` events × 100 ÷ visitors (the Shiurim Downloader programs are `file_download` rows too, with `id` under `downloader/`; split on blob5 in Analytics Engine to tell them apart). A rate, not a share: these rows have no `vh` (§3), so one visitor's three downloads count three, and it can pass 100 | `daily_events`, `daily_site` |
| **Play rate** | any site with `play_start` | visitors with a `play_start` ÷ visitors | `daily_engagement` |
| **Reached 25% / 50%** | same | visitors with a `listen_milestone` of 25 (50) ÷ visitors. Milestones measure seconds actually listened ÷ duration, so skipping ahead reaches none. 75 and 90 are there too | `daily_milestones` |
| **Minutes listened per visitor** | same | `listen_seconds` ÷ 60 ÷ visitors. Per listener: ÷ `play_visitors` instead | `daily_engagement` |
| **Play rate by landing path** | any site | `landings` counts first visits of the day (`visit` rows with d=1, weighted) on this path: per browser, not strictly per visitor (one `vh` can have several, §11 caveats). Of those landings, the share whose `vh` played on that site that day (`played`) and the share whose `vh` went on to Library or Analyze (`onward`) | `daily_landing` |

The queries treat sites generically: a site that does not send an event simply has 0 there.

Caveats (read with §3):

- **Shared IPs merge visitors.** Everyone behind one filter, proxy or office IP with the same
  browser is one `vh`. If any of them played, that one "visitor" played. On filtered connections
  this pushes the rates up and the visitor counts down. Mobile IP changes split one person in two
  and push the rates down a little.
- **Same site, same day.** Onward counts the click on home (or Library); whether Library then
  loaded is Library's own visitors. A play the next UTC day is not joined.
- **Landing.** A landing is a first visit of the day on *that* site, in that browser
  (`localStorage`). A `vh` that merges several browsers can have several landing paths, and each
  of them is counted as played when that `vh` played. Only the top 50 paths per site and day are
  kept; `(other)` holds the rest of that day. A path that is top on some days and not on others
  has part of its landings in `(other)`, so read low-traffic paths with care.
- **Sampling.** At volume Analytics Engine samples rows. Visitors are distinct hashes over the
  sampled rows (unweighted) and undercount; listened seconds and landings are weighted by
  `_sample_interval` and do not. So under sampling **minutes per visitor and per listener are
  biased upward** (weighted numerator, unweighted denominator), while the visitor shares (play
  rate, milestones, onward) compare two unweighted distinct counts and stay roughly comparable.
- **Visitors with no JavaScript send no events**, so they are in none of these numbers, numerator
  or denominator.

### Queries

Run them on the rollup (all days) with wrangler. Replace the dates; for staging use `--env
staging`:

```sh
npx --yes wrangler@4.156.0 d1 execute DB --remote --config workers/analytics/wrangler.jsonc --env= --command "<sql>"
```

```sql
-- Home: onward rate (to Library, to Analyze, to either) and PDF downloads per 100 visitors, per day
SELECT s.day, s.vh_visitors AS visitors,
       e.onward_library, e.onward_analyze, e.onward_visitors,
       ROUND(100.0 * e.onward_visitors / NULLIF(s.vh_visitors, 0), 1) AS onward_pct,
       COALESCE(f.events, 0) AS pdf_downloads,
       ROUND(100.0 * COALESCE(f.events, 0) / NULLIF(s.vh_visitors, 0), 1) AS pdf_per_100
FROM daily_site s
JOIN daily_engagement e ON e.day = s.day AND e.site = s.site
LEFT JOIN daily_events f ON f.day = s.day AND f.site = s.site AND f.name = 'file_download'
WHERE s.site = 'home' AND s.day >= '2026-12-01' AND s.day < '2026-12-08'
ORDER BY s.day;

-- Listening per site and day: play rate, reached 25% and 50%, minutes per visitor and per listener
SELECT s.day, s.site, s.vh_visitors AS visitors,
       ROUND(100.0 * e.play_visitors / NULLIF(s.vh_visitors, 0), 1) AS play_pct,
       ROUND(100.0 * COALESCE(m25.visitors, 0) / NULLIF(s.vh_visitors, 0), 1) AS reached_25_pct,
       ROUND(100.0 * COALESCE(m50.visitors, 0) / NULLIF(s.vh_visitors, 0), 1) AS reached_50_pct,
       ROUND(e.listen_seconds / 60.0 / NULLIF(s.vh_visitors, 0), 1) AS minutes_per_visitor,
       ROUND(e.listen_seconds / 60.0 / NULLIF(e.play_visitors, 0), 1) AS minutes_per_listener
FROM daily_site s
JOIN daily_engagement e ON e.day = s.day AND e.site = s.site
LEFT JOIN daily_milestones m25 ON m25.day = s.day AND m25.site = s.site AND m25.pct = 25
LEFT JOIN daily_milestones m50 ON m50.day = s.day AND m50.site = s.site AND m50.pct = 50
WHERE s.day >= '2026-12-01' AND s.day < '2026-12-08'
ORDER BY s.day, s.site;

-- The same per month (sums of visitor-days, not averages of daily percentages)
SELECT substr(s.day, 1, 7) AS month, s.site, SUM(s.vh_visitors) AS visitor_days,
       ROUND(100.0 * SUM(e.play_visitors) / NULLIF(SUM(s.vh_visitors), 0), 1) AS play_pct,
       ROUND(100.0 * SUM(COALESCE(m25.visitors, 0)) / NULLIF(SUM(s.vh_visitors), 0), 1) AS reached_25_pct,
       ROUND(100.0 * SUM(COALESCE(m50.visitors, 0)) / NULLIF(SUM(s.vh_visitors), 0), 1) AS reached_50_pct,
       ROUND(SUM(e.listen_seconds) / 60.0 / NULLIF(SUM(s.vh_visitors), 0), 1) AS minutes_per_visitor,
       ROUND(100.0 * SUM(e.onward_visitors) / NULLIF(SUM(s.vh_visitors), 0), 1) AS onward_pct
FROM daily_site s
JOIN daily_engagement e ON e.day = s.day AND e.site = s.site
LEFT JOIN daily_milestones m25 ON m25.day = s.day AND m25.site = s.site AND m25.pct = 25
LEFT JOIN daily_milestones m50 ON m50.day = s.day AND m50.site = s.site AND m50.pct = 50
GROUP BY month, s.site ORDER BY month, s.site;

-- Play rate and onward rate by landing path: the top 20 paths of each site
-- (paths with at least 20 landings in the range)
SELECT site, path, landings, play_pct, onward_pct FROM (
  SELECT site, path, SUM(landings) AS landings,
         ROUND(100.0 * SUM(played) / SUM(landings), 1) AS play_pct,
         ROUND(100.0 * SUM(onward) / SUM(landings), 1) AS onward_pct,
         ROW_NUMBER() OVER (PARTITION BY site ORDER BY SUM(landings) DESC, path) AS n
  FROM daily_landing
  WHERE day >= '2026-12-01' AND day < '2026-12-08'
  GROUP BY site, path HAVING SUM(landings) >= 20
)
WHERE n <= 20 ORDER BY site, landings DESC;
```

The last 3 months can also be read straight from Analytics Engine (§7), for example the home
onward visitors of a range with `count(DISTINCT blob13)` over `blob1 = 'outbound'` rows. The
rollup is the reference, because it classifies the Library and Analyze hosts (the production
`library.` and `analyze.` hosts of `EMUNAS_DOMAIN`, and the `emunas-quiet` and `emunas-live`
workers.dev hosts, staging included) and joins each visitor's landing path to their plays.

## 12. Insights: the dashboard of the custom events

Counterscale shows pageviews only. Everything else the sites count (listening, downloads,
search buckets, UI choices, the visit flags, the engagement KPIs of §11) is on **Insights**, at
`https://stats.<domain>/insights`. Code: `workers/analytics/src/insights/` (`sql.ts` the queries,
`data.ts` the loading, `html.ts` the page, `index.ts` the handler), served by the wrapper after
the same Access check as Counterscale's dashboard.

- **Filters:** 7 days, 28 days (default), 90 days or 1 year; all sites or one. Plain links
  (`?days=28&site=library`); anything else in the query falls back to the default.
- **Two sources, labelled on the page.** The rollup sections (tiles, daily visitors, minutes
  listened, engagement, returning readers, unique visitors, the events table, landing pages) read
  D1 through yesterday, any range. The live sections (most played recordings, files served by
  home, languages, and every event page) read Analytics Engine through today with the Worker
  secrets `CF_ACCOUNT_ID` / `CF_BEARER_TOKEN`, capped at the 90 days it keeps. Without the
  secrets, or when a query fails, a live section shows a note and the rest of the page still renders.
- **Event pages** (`/insights/events/<name>`, linked from the events table, one per event in
  `EVENTS`): events per day per site, visitor-days that sent it, then a breakdown of every prop
  built from its spec (enums, ids, hosts, routes and languages grouped, top 25; booleans as yes/no;
  whole numbers as sum, average, min and max), and the UI language, page, country, device and
  browser it was sent from. A new event in `EVENTS` gets its page with no change here.
- **Recordings are shown by id.** The Worker has no corpus data, so no titles; the ids are the
  `data-rec` recording ids that the players send.
- **Same privacy rules as the rest of this file.** No `vh` is read back, no search text exists to
  show, and every value put into Analytics Engine SQL is an allow-listed constant (dataset, site,
  event name, column) or a day the Worker computed; D1 values are bound. The page has no script and
  loads nothing from outside (`default-src 'none'`), and is never cached (`no-store`).
- Visitor counts mean what §3 and §11 say: distinct daily visitor hashes, summed over days
  ("visitor-days"); shares are sums of daily numerators over sums of daily visitors.
