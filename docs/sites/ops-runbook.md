# Ops runbook: the sites on Cloudflare

How the landing site ("home", on the apex `<domain>`), the Quiet site (the library,
`library.<domain>`), the Live site (`analyze.<domain>`), the `emunas-api` Worker and the
`emunas-analytics` Worker (first-party analytics, `docs/sites/analytics.md`) are provisioned, configured, deployed and rolled back. Source of truth for the design:
`integration-plan.md` §3 and §4, as changed by **Amendment A1** (audio is served straight from
R2 on `media.<domain>`; there is no audio Worker route, no `AUDIO_ENABLED` switch and no
`audio-publish` workflow). The custom domain is on the `emunas` bucket itself. That bucket also
holds `transcripts/` and `site/files/`; they are reachable by key on the media host, which is
accepted (owner decision): nothing the sites publish ever links to them.

`<domain>` is `EMUNAS_DOMAIN`: `emunas.com`. Every
host is derived from it (`@emunas/links` `productionHosts`), so the move is a config change only
(§3 "Domains and cutover").

Nothing here has been run against a real account yet. The configs are validated with
`wrangler deploy --dry-run` and the workflows with `actionlint`; the first real deploy is part
of W6.1 and follows the checklist in §12. Every GitHub variable and secret is listed in §4.

## 1. What runs where

| Worker | Config | Serves | Code |
|---|---|---|---|
| `emunas-home` | `apps/home/wrangler.jsonc` | the landing site on `<domain>`; Worker first for `/files/*` (essay and article PDFs, images) from the `emunas` bucket, key prefix `site/files/` (`/files/essays/<slug>.pdf`, `/files/articles/<slug>.pdf`, `/files/images/<name>`, and the Shiurim Downloader at `/files/downloader/latest/<file>` and `/files/downloader/latest.json`, written by `downloader-site.yml`; PDF and downloader downloads counted into `emunas_events` through its `EVENTS` binding) and `/_e/*` | `apps/home/worker/index.ts` |
| `emunas-quiet` | `apps/quiet/wrangler.jsonc` | `apps/quiet/dist` (Astro static), `html_handling: auto-trailing-slash`, `not_found_handling: 404-page`; Worker first for `/_e/*` only | `apps/quiet/worker/index.ts` (the `/_e` forward; every page is served without running it) |
| `emunas-live` | `apps/live/wrangler.jsonc` | `apps/live/build/client`, `not_found_handling: single-page-application`; Worker first for `/`, `/api/*`, `/admin/*`, `/_e/*` | `apps/live/worker/index.ts` |
| `emunas-api` | `workers/api/wrangler.jsonc` (W2.6) | reached only through Live's `API` service binding (`workers_dev: false`, no route) | `workers/api/src` |
| `emunas-analytics` | `workers/analytics/wrangler.jsonc` | `stats.<domain>`: Insights (`/insights`, the custom events and the D1 rollup) and Counterscale's dashboard (`/dashboard`), behind Cloudflare Access (+ its own JWT check); the named entrypoint `Collector`, reached only through the sites' `ANALYTICS` service bindings; cron `17 3 * * *` (D1 rollup, salt cleanup). `workers_dev: false` | `workers/analytics/src` (Counterscale 3.4.1 from npm behind our wrapper) |
| `emunas-app-data` | `packages/app-data/wrangler.jsonc` | `app-data.<domain>`: the catalog and notes that the Emunas app downloads (static files, no script). Deployed by `app-data.yml`, not `deploy.yml`, on a push to `main` that touches its data; no staging copy. The app has the host in it: never change it | none |

Each config has a top level (production) and `env.staging` (`emunas-home-staging`,
`emunas-quiet-staging`, `emunas-live-staging` → `emunas-api-staging`; all three sites →
`emunas-analytics-staging`). PR previews are versions of the **staging** Workers, so a preview can
never reach production D1 or production analytics.

Bindings:

| Worker | Binding | Target (production / staging) |
|---|---|---|
| `emunas-home`, `emunas-quiet`, `emunas-live` | `ANALYTICS` (service, entrypoint `Collector`) | `emunas-analytics` / `emunas-analytics-staging` |
| `emunas-home` | `FILES` (R2), `EVENTS` (Analytics Engine) | `emunas`; `emunas_events` / `emunas_events_staging` |
| `emunas-live` | `API` (service) | `emunas-api` / `emunas-api-staging` |
| `emunas-analytics` | `WEB_COUNTER_AE`, `EVENTS_AE` (Analytics Engine) | `metricsDataset`, `emunas_events` / `metricsDataset_staging`, `emunas_events_staging` |
| `emunas-analytics` | `DB` (D1), `RATE` (rate limit 60 / 10 s per site + IP), `ASSETS` | `emunas-analytics` / `emunas-analytics-staging`; Counterscale's client from `workers/analytics/dist/client` (`npm run copy-assets --workspace=@emunas/analytics-worker`, not committed) |

Each site Worker forwards `GET /_e/collect`, `GET /_e/cache` and `POST /_e/event` with
`forwardAnalytics` (`@emunas/analytics/worker`): allow-listed headers only, never cookies, bodies
up to 4 KB, other methods `405`. Analytics is first party and same origin: no page loads anything
from another host for it (`analytics.md` §1).

Live Worker behaviour:

- `GET|HEAD /` → `302` to `/<ui>/` for a `UI_LANGS` language (`/en/`, `/yi/`, `/he/`; query kept).
  Order: cookie `emunas_ui=<ui>` (written by the Live app when the reader picks a language), then
  `Accept-Language` (highest q; `ji` → `yi`, `iw` → `he`), else `en`. `Cache-Control: private, no-store`,
  `Vary: Cookie, Accept-Language`. Other methods → `405`.
- `/api`, `/api/*`, `/admin`, `/admin/*` → forwarded unchanged to `env.API`.
- On `*.workers.dev` hosts the Worker adds `X-Robots-Tag: noindex` to the responses it makes
  (static responses get it from `_headers`).

## 2. Headers, the media origin and the stats origin

`apps/{home,quiet,live}/public/_headers` are templates copied into the build output by the app
builds. One renderer, `@emunas/site-headers` (`packages/site-headers/src/cli.ts`), fills in the
built copy of each:

```sh
export EMUNAS_MEDIA_ORIGIN=https://media.<domain>
npx tsx packages/site-headers/src/cli.ts apps/quiet/dist/_headers
npx tsx packages/site-headers/src/cli.ts apps/live/build/client/_headers
npx tsx packages/site-headers/src/cli.ts apps/home/dist/_headers
```

- `{{EMUNAS_MEDIA_ORIGIN}}` (Library, Analyze): the media origin. The tool validates it (https, no
  path; `http://localhost` allowed for local work) and refuses to run without it unless
  `--allow-missing` is given (then media is `'self'` only). Home's template has no media
  placeholder (its files are same-origin `/files/*`), so it needs none.
- `{{EMUNAS_STATS_ORIGIN}}` (all three, in `connect-src` only): `statsCspSource(statsTarget(env))`
  from `@emunas/links`, read from `EMUNAS_STATS_URL`, so the built JS and the CSP cannot disagree.
  With the same-origin `/_e` (the default) or no analytics it is removed and `connect-src` stays
  `'self'`; only option A (`EMUNAS_STATS_URL=https://e.<domain>`) adds an origin.
- The tool checks the Workers `_headers` limits (100 rules, 2,000 characters per line). An
  unrendered `dist/_headers` still holds the literal placeholders: always render before deploying.

| | Home | Quiet | Live |
|---|---|---|---|
| CSP | `default-src 'self'; script-src 'self' 'sha256-…'; connect-src 'self'; …` | `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-…' (theme init script); style-src 'self'; media-src 'self' <media>; connect-src 'self'; frame-ancestors 'none'; …` | as Quiet, plus Turnstile in `script-src`/`frame-src`; `script-src`/`style-src` also allow `'unsafe-inline'` because React Router's prerendered HTML carries per-page inline bootstrap scripts |
| `connect-src` with analytics | `'self'` (`/_e` is same origin) | `'self'` | `'self'` |
| immutable | `/_astro/*` | `/_astro/*` | `/assets/*` |
| other caching | | `/fonts/*` one day + SWR (font names are not hashed), `/pagefind/*` 1 h | `/data/*` 5 min + SWR 1 day |
| noindex | `https://:worker.:subdomain.workers.dev/*` | same | same, plus the Worker (above) |

## 3. One-time provisioning

Run with a token that can manage Workers, D1, Vectorize, R2 and Workers AI (`npx wrangler@4.156.0 login`
or `CLOUDFLARE_API_TOKEN`). Order matters: the api Worker must exist before Live is deployed,
because Live binds to it.

```sh
W="npx --yes wrangler@4.156.0"

# D1: put each printed database_id into workers/api/wrangler.jsonc (top level and env.staging),
# replacing the placeholder 00000000-0000-4000-8000-… ids. deploy.yml refuses to run until then.
$W d1 create emunas-search
$W d1 create emunas-search-staging
$W d1 create emunas-feedback
$W d1 create emunas-feedback-staging

# Vectorize, 1,024 dims, cosine (model gated on the Yiddish eval, O10)
$W vectorize create emunas-moments --dimensions=1024 --metric=cosine
$W vectorize create emunas-moments-staging --dimensions=1024 --metric=cosine
# + metadata indexes as listed by W2.6/W3.10, e.g.
# $W vectorize create-metadata-index emunas-moments --property-name=lang --type=string

# CI-only bucket for the embedding cache (private)
$W r2 bucket create emunas-site-build

# api secrets (per environment)
$W secret put TURNSTILE_SECRET --config workers/api/wrangler.jsonc
$W secret put FEEDBACK_HASH_SALT --config workers/api/wrangler.jsonc
$W secret put TURNSTILE_SECRET --config workers/api/wrangler.jsonc --env staging
$W secret put FEEDBACK_HASH_SALT --config workers/api/wrangler.jsonc --env staging

# Analytics (docs/sites/analytics.md §9). Analytics Engine datasets create themselves on first write.
# D1: put each printed database_id into workers/analytics/wrangler.jsonc (top level and
# env.staging), replacing the all-zero placeholder. deploy.yml refuses to run until then.
$W d1 create emunas-analytics
$W d1 create emunas-analytics-staging
# Secrets: CF_ACCOUNT_ID and an "Account Analytics: Read" token (dashboard queries, daily rollup)
$W secret put CF_ACCOUNT_ID   --config workers/analytics/wrangler.jsonc
$W secret put CF_BEARER_TOKEN --config workers/analytics/wrangler.jsonc
$W secret put CF_ACCOUNT_ID   --config workers/analytics/wrangler.jsonc --env staging
$W secret put CF_BEARER_TOKEN --config workers/analytics/wrangler.jsonc --env staging
# Access: a self-hosted application on stats.<domain>; its team domain and AUD go into
# ACCESS_TEAM_DOMAIN / ACCESS_AUD in workers/analytics/wrangler.jsonc (both envs).

# first deploys (after a local build, see §6): api and analytics, then quiet, live and home, for both environments
```

**Provisioning check.** The Worker configs ship placeholder D1 ids so the repo validates before
the account exists: `00000000-0000-4000-8000-…` in `workers/api/wrangler.jsonc` (now replaced by
the real ids) and the all-zero `00000000-0000-0000-0000-000000000000` in
`workers/analytics/wrangler.jsonc`. The analytics config also ships `ACCESS_TEAM_DOMAIN` and
`ACCESS_AUD` empty. deploy.yml's step "Check emunas-api and emunas-analytics resources are
provisioned" (right after the tests) reads both files for the target environment. It fails closed,
with one `::error::` per problem:

- a binding that still has a placeholder id;
- an environment with no `d1_databases`;
- an analytics `ACCESS_*` var that is empty in that environment's own `vars`, which `env.staging`
  does not inherit.

It runs before any build, so an unprovisioned environment fails in seconds instead of half-way
through the deploy. To check locally:

```sh
grep -n '00000000-0000-' workers/api/wrangler.jsonc workers/analytics/wrangler.jsonc   # no output = ids provisioned
grep -n '"ACCESS_\(TEAM_DOMAIN\|AUD\)": ""' workers/analytics/wrangler.jsonc          # no output = Access set
```

Audio (Amendment A1, W3.11; owner action):

1. Attach the custom domain `media.<domain>` to the existing `emunas` bucket (dashboard → R2 →
   `emunas` → Settings → Custom Domains). Do not enable the `r2.dev` URL.
2. No CORS rule is needed. Plain `<audio src>` playback and plain download links send no `Origin`
   (neither site sets `crossorigin`), and no site `fetch()`es audio: Live has no service worker
   (removed 2026-11-19, integration-plan W4.8). A CORS rule set earlier for Live's offline downloads
   is harmless and can be removed in the dashboard (R2 → `emunas` → Settings → CORS policy).
3. Set `EMUNAS_MEDIA_ORIGIN=https://media.<domain>` as a GitHub variable (below).

### Domains and cutover

| Host | Worker / service | `wrangler.jsonc` route (top level only; `env.staging` has `"routes": []`) |
|---|---|---|
| `<domain>` | `emunas-home` | `[{ "pattern": "<domain>", "custom_domain": true }]` |
| `library.<domain>` | `emunas-quiet` | `[{ "pattern": "library.<domain>", "custom_domain": true }]` |
| `analyze.<domain>` | `emunas-live` | `[{ "pattern": "analyze.<domain>", "custom_domain": true }]` |
| `media.<domain>` | R2 bucket `emunas` (custom domain, not a Worker) | none |
| `stats.<domain>` | `emunas-analytics` (dashboard, behind Access) | `[{ "pattern": "stats.<domain>", "custom_domain": true }]` in `workers/analytics/wrangler.jsonc` |

The routes must match `productionHosts(<domain>)` of `@emunas/links`;
`apps/quiet/worker/test/site-routes.test.ts` reads the three `wrangler.jsonc` files and fails when
they disagree (it takes `<domain>` from Quiet's `library.` route). Each Worker has exactly one
host. There is no `www.<domain>` host and no redirect to the apex.

Custom Domains create their DNS records and certificates themselves when the zone is on the
account; remove any existing A/AAAA/CNAME record for the same name first (the old site's records in
particular), or the Custom Domain cannot be attached.

Cutover to a new domain `<new>` (e.g. `emunas.com`), all config, no code:

1. Zone `<new>` on the Cloudflare account (nameservers moved). Lower the TTLs of the old records
   beforehand if the old site is still live.
2. Change the `routes` in `apps/home/wrangler.jsonc`, `apps/quiet/wrangler.jsonc` and
   `apps/live/wrangler.jsonc` to `<new>`, `library.<new>`, `analyze.<new>` (PR; the
   routes test must pass).
3. Set the GitHub variable `EMUNAS_DOMAIN=<new>` on `production` and
   `EMUNAS_MEDIA_ORIGIN=https://media.<new>` (§4).
4. R2 → `emunas` → Custom Domains: add `media.<new>`.
5. Turnstile widget: add `analyze.<new>`. Access applications: add `analyze.<new>/admin/*` and
   `stats.<new>`; change the analytics route to `stats.<new>` and its `EMUNAS_DOMAIN` var.
6. Deploy production (§5). The deploy attaches the Custom Domains; check each host (§12
   production smoke).
7. Keep the old hosts attached until the new ones are verified, then remove their routes. Once the
   old routes are gone, remove `media.<old>` from `emunas`.

Old `emunas.com` addresses (the Weebly site's page and file paths) are not preserved and are not
redirected.

Turnstile: one widget for `analyze.<domain>` (dashboard → Turnstile → Add widget, hostname
`analyze.<domain>`, mode Managed). Its **site key** is public and goes to the GitHub variable
`VITE_TURNSTILE_SITE_KEY` on the `production` environment (Vite bakes it into the Live build); its
**secret** goes to `TURNSTILE_SECRET` on `emunas-api`. For staging either add the staging Live
host (`emunas-live-staging.<sub>.workers.dev`) to the same widget and use the same pair, or use
Cloudflare's always-pass test pair (site key `1x00000000000000000000AA`, secret
`1x0000000000000000000000000000000AA`) on the `staging` environment and `emunas-api-staging`.
Without a site key a deployed Live build hides the "report a problem" control (deploy.yml warns).
Access: a self-hosted application on `analyze.<domain>/admin/*` for the owner; put its team domain
and AUD tag into `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` in `workers/api/wrangler.jsonc` (both envs).

## 4. GitHub configuration

Every variable and secret the workflows read. GitHub resolves an environment's value first, then
the repository's, so a value set at repository level applies to `production` **and** `staging`
unless the environment overrides it. Required = deploy.yml's "Check configuration" step fails
without it.

| Kind | Name | Set on | Required | Used by | Value |
|---|---|---|---|---|---|
| secret | `CLOUDFLARE_API_TOKEN` | environments `production`, `staging`; repository (PR previews) | yes | deploy.yml (wrangler, D1/Vectorize sync, R2 embedding mirror); ci.yml `preview` | API token, scopes below |
| secret | `CLOUDFLARE_ACCOUNT_ID` | same | yes | same; also the R2 S3 endpoint `https://<id>.r2.cloudflarestorage.com` | account id |
| secret | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | environments (optional) | no | deploy.yml embedding mirror (and the W3.10 sync) | an R2 API token pair, read on `emunas-site-build`. Unset: derived from `CLOUDFLARE_API_TOKEN` (key id = token id, secret = sha256(token)) |
| secret | `DOWNLOADER_R2_ACCESS_KEY_ID`, `DOWNLOADER_R2_SECRET_ACCESS_KEY` | environment `production` | only for the downloader upload | downloader-site.yml (upload of the Shiurim Downloader files) | an R2 API token pair (R2 → Manage R2 API Tokens), **Object Read & Write** on bucket `emunas` only |
| variable | `EMUNAS_MEDIA_ORIGIN` | repository (also serves PR builds) or each environment | yes | corpus build (audio URLs), `_headers` CSP `media-src`/`connect-src` | `https://media.<domain>` (no path, no trailing slash) |
| variable | `EMUNAS_DOMAIN` | environment `production` **only** (see "Staging vs production hosts") | one of these two | home build (links to the library and the listening app); Quiet build (canonical, hreflang, sitemaps, robots.txt, OG, cross-site links); Live build (canonical to Quiet, hreflang) | the apex, e.g. `emunas.com` (home = apex, Quiet = `library.` + it, Live = `analyze.` + it). Must match the `wrangler.jsonc` routes (§3) |
| variable | `EMUNAS_WORKERS_SUBDOMAIN` | repository | one of these two | same, for the workers.dev hosts | the `<sub>` in `emunas-quiet.<sub>.workers.dev` (dashboard → Workers → Subdomain) |
| variable | `EMUNAS_HOME_ORIGIN`, `EMUNAS_QUIET_ORIGIN`, `EMUNAS_LIVE_ORIGIN` | not set in GitHub | no | local builds only: explicit origins override the derived ones | e.g. `http://localhost:4321`. Without a domain or subdomain, code that needs all three hosts (`hostsFromEnv`) needs all three set; Live SEO (`siteHostsFromEnv`) needs only Quiet and Live |
| variable | `EMUNAS_FEEDBACK_EMAIL` | repository or each environment | yes | Quiet "report an error" `mailto:` (C18) | one plain address |
| variable | `VITE_TURNSTILE_SITE_KEY` | environment `production`; `staging` (own widget or test key) | no (warning) | Live build: feedback dialog's Turnstile widget (W4.7) | the widget's public site key. Unset: the report control is hidden on deployed hosts |
| variable | `EMUNAS_NEIGHBORS` | repository (optional) | no | deploy.yml "same idea elsewhere" | `auto` (default: real embeddings when the R2 cache can be mirrored, else lexical) or `lexical` (skip the mirror) |
| variable | `EMUNAS_EMBED_BUCKET` | repository (optional) | no | deploy.yml embedding mirror | default `emunas-site-build` |
| variable | `EMUNAS_STATS_URL` | repository or environment (optional) | no | deploy.yml and refresh-quiet.yml: site builds (`__EMUNAS_STATS_BASE__`) and the `_headers` CSP | unset (default) = same-origin `/_e` in deploy builds; `off` = no analytics code; `https://e.<domain>` = option A (needs `COLLECT_HOST` on in the analytics Worker; `analytics.md` §1). "Check configuration" rejects anything else |
| env (in the workflow) | `EMUNAS_STATS_TEST` | ci.yml `build-test`, the Live build only | — | Live stats test build for `analytics.spec` | `1` there; blank in every other CI job; **never** in deploy.yml or refresh-quiet.yml ("Check configuration" and `statsTarget` both fail on it) |
| env (in the workflow) | `EMUNAS_DEPLOY: "1"`, `EMUNAS_STAGE`, `WRANGLER_ENV`, `TARGET` | set by deploy.yml itself, not configured | — | deploy builds (placeholders are fatal); staging host selection; wrangler env | derived from the dispatch `target` |

Worker secrets (not GitHub): `TURNSTILE_SECRET` and `FEEDBACK_HASH_SALT` on `emunas-api` and
`emunas-api-staging`; `CF_ACCOUNT_ID` and `CF_BEARER_TOKEN` (Account Analytics: Read) on
`emunas-analytics` and `emunas-analytics-staging` (`wrangler secret put`, §3). Worker vars in
`workers/api/wrangler.jsonc`: `EMBED_MODEL` (also selects the R2 prefix the deploy mirrors),
`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`. In `workers/analytics/wrangler.jsonc`: `ACCESS_TEAM_DOMAIN`,
`ACCESS_AUD` (required by deploy.yml), `AE_PAGEVIEWS_DATASET`, `AE_EVENTS_DATASET`,
`EMUNAS_DOMAIN`, `COLLECT_HOST` (`off`), `CF_STORAGE_ENABLED` and `CF_AUTH_ENABLED` (both `"false"`),
`VERSION`.
PR builds in ci.yml read only `EMUNAS_MEDIA_ORIGIN` (with a placeholder fallback); they set no
hosts, so their pages are `noindex` with placeholder canonicals and are never deployed as such.

### Staging vs production hosts (canonical, hreflang, cross-site links)

The builds compute every absolute URL with `@emunas/links` `hostsFromEnv` (Live SEO:
`siteHostsFromEnv`, the same without home), from `EMUNAS_DOMAIN`,
`EMUNAS_WORKERS_SUBDOMAIN` and `EMUNAS_STAGE` (deploy.yml sets `EMUNAS_STAGE=staging` for
`target: staging`, empty for production):

| Target | `EMUNAS_DOMAIN` | `EMUNAS_WORKERS_SUBDOMAIN` | home / Quiet / Live origins in the build |
|---|---|---|---|
| production, no domain | unset | set | `https://emunas-{home,quiet,live}.<sub>.workers.dev` |
| production | set | any | `https://<domain>` / `https://library.<domain>` / `https://analyze.<domain>` |
| staging | unset **for staging** | set | `https://emunas-{home,quiet,live}-staging.<sub>.workers.dev` |
| staging (misconfigured) | set, no subdomain | unset | production origins: staging pages would link and canonicalize to production |

So: set `EMUNAS_WORKERS_SUBDOMAIN` at repository level and `EMUNAS_DOMAIN` on the `production`
environment only. With both visible to staging the subdomain wins for staging (staging hosts), but
keeping the domain off staging makes that explicit.

What this means for search engines:

- Quiet is the canonical copy. Its pages are self-canonical with an `hreflang` alternate per
  edition (en, yi, he) plus x-default, and a sitemap per edition; Live pages carry `<link rel="canonical">` to the Quiet equivalent and no
  sitemap (integration-plan §2.3).
- Every `*.workers.dev` host (production without a domain, all of staging, PR previews) answers
  with `X-Robots-Tag: noindex` (`_headers` and the Live Worker), so staging canonicals pointing at
  staging hosts never compete with production, and production without a domain is not indexed either.
- Builds without hosts (local, PR): Quiet uses `example.invalid` placeholders and marks every
  page `noindex`; Live emits no canonical/hreflang rather than a guessed one. A Quiet deploy build
  (`CI` + `EMUNAS_DEPLOY`) refuses to run without hosts or `EMUNAS_FEEDBACK_EMAIL`, and
  deploy.yml's "Check configuration" stops earlier still.
- A new domain: follow "Domains and cutover" (§3). The workers.dev URLs keep working, stay
  `noindex`, and their pages canonicalize to `library.<domain>`.

**Deploy builds and the media origin.** `corpus:build` falls back to the dev placeholder
`https://media.example.invalid` when `EMUNAS_MEDIA_ORIGIN` is unset; normally that is only a
`build-report.json` warning (PR builds in ci.yml use it on purpose). A deploy must never ship it, so
when `CI=true` **and** the build is a deploy (the `--deploy` flag, or `EMUNAS_DEPLOY=1`/`true`/`yes`)
a placeholder origin makes `corpus:build` exit 1. deploy.yml sets `EMUNAS_DEPLOY: "1"` for the whole
job (and Actions sets `CI=true`), so a missing variable fails at "Check configuration" and, if that
were bypassed, again at "Corpus build". Locally (no `CI`) the flag has no effect; to rehearse the
deploy check: `CI=true npm run corpus:build -- --deploy` (fails without `EMUNAS_MEDIA_ORIGIN`).

Token scopes: Workers Scripts edit, Workers Routes edit (custom domains), D1 edit, Vectorize edit,
Workers AI read, Account settings read, and R2 limited to `emunas-site-build`. Analytics needs no
new scope (its D1 migrations use D1 edit; Analytics Engine datasets are created on first write).
The Analytics Read token is a separate Worker secret, never a GitHub secret. The build never reads
R2. The one workflow that writes to the `emunas` bucket is `downloader-site.yml` (the Shiurim
Downloader files under `site/files/downloader/`). It does not use this token: it uploads over the S3
API with its own R2 API token pair (`DOWNLOADER_R2_ACCESS_KEY_ID`, `DOWNLOADER_R2_SECRET_ACCESS_KEY` on
the `production` environment), Object Read & Write on `emunas` only, so this token keeps no access to
`emunas` (which also holds `transcripts/`).

Environments: put required reviewers (or a branch rule "main only") on `production`.

## 5. Workflows

**ci.yml** (PRs, merge queue, pushes to main). Jobs run in parallel where they can:

- `check`: pipeline typecheck; `site:typecheck`, which also covers the site Workers and the Live
  search eval suite; lint; the chain script's own tests.
- `unit (api|quiet|live|rest)`: `npm run site:test:<group>`, the four parts of `site:test`
  (Worker/config/`_headers` tests and the eval suite included; `api` also runs the
  `workers/analytics` tests).
- `build`: corpus:build → guard pre → corpus:build --suppress → `search:build` → Live `data:build`
  (lexical neighbours; no embedding cache in PRs) → Quiet, Live and Home builds → render the three
  `_headers` (`packages/site-headers/src/cli.ts`) → Counterscale assets (`copy-assets`) →
  `wrangler deploy --dry-run` for the site Workers and `emunas-analytics` in both environments,
  bundling Quiet, Live, Home and analytics into `.wrangler/bundles/<name>` (the analytics `.map` is
  deleted: its `names` trip the ASR-variant check, a false positive) → the analytics D1 migrations
  on a local database → guard self-test (a planted `heardAs` file must fail) → guard post-pass over `.corpus`,
  the outputs and the Worker bundles → budgets → Live `data:budgets`. Its outputs go to
  `chain self-test (asr-key|asr-synonym)` (each plant must fail guard post) and to `preview`.
  The Live build therefore ships the real `public/data` in PR builds and previews, exactly as
  deploys do.
- `build-test`: the same chain to the Live build, with the test domain `emunas.example`. The
  Live build alone is a stats test build (`EMUNAS_STATS_URL=/_e`, `EMUNAS_STATS_TEST=1`, run as a
  second `site:chain --from live-build --to live-build`); the Quiet build has no analytics. Its
  outputs feed `live e2e (chromium|webkit)`, `quiet-e2e`, `cross-site` (equivalence, link check,
  html-validate, search eval gate) and `lighthouse`.
- `passed`: needs every job above and fails unless all succeeded; this is the check to require
  on `main`. It then uploads a `ci-passed-<git tree id>` marker, which deploy.yml reads.
- `preview` (same-repo PRs): `wrangler versions upload --env=staging --preview-alias pr-<n>` for
  the sites; the URLs land in the job summary. Without Cloudflare secrets it logs a notice and passes.
  The site Workers bind to `emunas-analytics-staging` (and Live to `emunas-api-staging`), so a
  staging deploy must have run once; the analytics Worker gets no preview, and PR builds contain
  no analytics code.
  It checks out the full workspace and installs `node_modules` (`.github/actions/setup`), because
  wrangler bundles the site Workers from source and they import workspace packages
  (`@emunas/i18n`). A failed upload fails the job (`pipefail`), after the other apps were tried.

`node_modules` and Playwright browsers come from the Actions cache (`.github/actions/setup`,
`.github/actions/playwright`), saved from `main` only. The browsers' system libraries are apt
packages: `.github/actions/playwright` also caches the downloaded `.deb` files (any branch, keyed by
Playwright version, browser set and a hash of the file list) and seeds apt's cache with them, so apt
only downloads packages whose version changed. Without it a slow Ubuntu mirror once made the WebKit
download (~126 MB) outlast the 30-minute job timeout.

**deploy.yml** (push to main touching `data/derived`, `data/catalog`, `apps`, `packages`,
`workers`, `site-policy`; manual dispatch with `target: production|staging`):
configuration check (`EMUNAS_MEDIA_ORIGIN` and the Cloudflare secrets) → typecheck, lint and
`site:test`, skipped when ci.yml already uploaded a `ci-passed-<tree id>` marker for this exact
tree → provisioning check (§3: api and analytics D1 ids, analytics `ACCESS_*`)
→ corpus:build (with `EMUNAS_DEPLOY=1`) → guard pre → corpus:build --suppress →
`npm run search:build` → embedding cache mirror (below) → `npm run data:build --workspace=@emunas/live` → Quiet, Live and Home builds
(analytics on `/_e` unless `EMUNAS_STATS_URL` says otherwise) → render the three `_headers` →
Counterscale assets → Worker bundles (dry run: quiet, live, home, api, analytics; `--config`
bundles take an absolute `--outdir`, or wrangler writes them next to the config where the guard
never looks) → analytics `.map` removed → guard post (covers every bundle) → budgets →
`npm run data:budgets --workspace=@emunas/live` → D1 migrations (`DB_SEARCH`, `DB_FEEDBACK`, analytics
`DB`) → `npm run search:sync --workspace=@emunas/api -- --env <target>` when that script exists (W3.10) →
deploy `emunas-api` → `emunas-analytics` → `emunas-quiet` → `emunas-live` → `emunas-home` (the
sites bind to the two Workers before them) → job summary (full/total, newly full ids, downgrades with reasons, unmapped
counts, suppressed ids; never text). `concurrency: deploy-<target>`, cancel in progress.

**refresh-quiet.yml** (every second day at 05:17 UTC; manual dispatch): rebuilds and deploys Quiet
and home from `main`, so the two build-day "this week" windows stay current (Quiet's title page and
home's This week block): build day −1…+3, with the build day taken in America/New_York. The name
stays `refresh-quiet`. Steps: configuration check → corpus:build → guard pre →
corpus:build --suppress → search:build → Quiet build → home build → render both `_headers` → Quiet
and home Worker dry runs into `.wrangler/bundles/quiet` and `.wrangler/bundles/home` → guard post
over `.corpus`, both dists and both bundles → budgets on both dists → deploy `emunas-quiet` and
`emunas-home` (Workers and assets; their `ANALYTICS` bindings need `emunas-analytics`, which the
full deploy keeps in place). It skips the tests (main has passed
them), Live, D1/Vectorize, emunas-api and emunas-analytics. It shares the `deploy-production` concurrency
group without cancelling: a full deploy cancels a refresh, and a refresh waits for a full deploy.
If GitHub's schedule runs late or one run fails, the window still covers the next day. If runs
keep failing, dispatch it by hand or push to `main`.

**downloader-site.yml** (called by `downloader-release.yml` after each Shiurim Downloader release;
manual dispatch with an existing tag, e.g. `gh workflow run downloader-site.yml --ref main -f
tag=downloader-v1.1.0`): puts the release on the home site for `/download/`. It refuses a tag not
matching `downloader-vX.Y.Z`, downloads the release with `gh release download`, checks it with
`sha256sum --check` and `apps/home/scripts/downloader-manifest.ts` (exactly the ten files the page
links, each in `SHA256SUMS.txt`), then puts the files into `emunas` with `aws s3api put-object` at
`site/files/downloader/latest/<name in lower case>` (Content-Type, `Content-Disposition:
attachment; filename="<release name>"`), `SHA256SUMS.txt` too, and `site/files/downloader/latest.json`
last. It runs in the `production` environment (its own R2 key pair, Object Read & Write on `emunas`, §4; a "main
only" branch rule there blocks the call from a tag push, so allow `downloader-v*` tags too or
dispatch from main). It deploys nothing: the home Worker serves the new objects at once, with
`Cache-Control: public, no-cache` under `/files/downloader/`.

The data steps between the corpus build and the app builds:

| Script | Reads | Writes | Notes |
|---|---|---|---|
| `npm run search:build` (`@emunas/search-core`) | `.corpus/` (+ `candidateTopics` through the corpus's allow-listed reader) | `.corpus/search/docs.ndjson`, `.corpus/search/moments.ndjson` | the indexed-field allow-list; read by Quiet's Pagefind glue and by `search:sync`. Flags: `--corpus`, `--data-dir`, `--no-keywords` |
| `npm run data:build -w @emunas/live` (`data-build/cli.ts emit`) | `.corpus/` | `apps/live/public/data/` (gitignored), every file validated against the W2.4 contract | must run before the Live build, which copies `public/` into `build/client/`. `--generated-at` defaults to `SOURCE_DATE_EPOCH`, else now |
| `npm run data:budgets -w @emunas/live` (`data-build/cli.ts budgets`) | `apps/live/public/data`, `apps/live/build/client` | nothing (console) | ≤ 18,000 client files, ≤ 25 MiB per file, brotli size targets per data kind (tech-live §3.3). Over a target is a warning; `corpus.json` has a soft target with a 400 KiB hard limit; a hard overrun exits 1 |

All three run after the guard pre-pass and before the guard post-pass, so everything they write is
scanned. None of them reads transcript files.

**"Same idea elsewhere" on real embeddings** (W4.4, `apps/live/data-build/README.md`). Before
`data:build`, deploy.yml restores `.cache/embeddings` from `actions/cache`, then mirrors
`s3://emunas-site-build/emb/<model-slug>/` into it with the runner's `aws s3 sync` over the R2 S3
endpoint (only new blobs are fetched). `<model-slug>` is `EMBED_MODEL` from
`workers/api/wrangler.jsonc` for the target env with `@cf/` dropped and `/` → `--`
(`@cf/baai/bge-m3` → `baai--bge-m3`), the same slug the W3.10 sync writes. When at least one
vector arrives, `data:build` runs with `--neighbors embeddings --embeddings .cache/embeddings
--embed-model <model>`; otherwise it runs with `--neighbors lexical`. The mirror step never fails
the deploy; it logs a `::notice::` and falls back when:

- `EMUNAS_NEIGHBORS=lexical` (the step does not run);
- the `aws` CLI is missing, or R2 credentials cannot be derived (`R2_*` secrets unset and the
  token id lookup fails);
- the sync fails (bucket missing, token without R2 read on `emunas-site-build`);
- the prefix holds no `.f16` yet (eval/sync not run for this model).

With vectors present, `--neighbors embeddings` fails the build if none matches any moment (a model
or text mismatch is a bug, not a fallback case). Moments whose texts are not yet in the cache
(new shiurim: the D1/Vectorize sync that embeds them runs later in the same deploy) are left out of
neighbour lists until the next deploy. The embeddings threshold (0.75) is uncalibrated; calibrate
it once on the real vectors (data-build README step 4) before relying on the lists, or set
`EMUNAS_NEIGHBORS=lexical` until then. The cache holds vectors only; it is not uploaded anywhere.

Guard drill: dispatch deploy with `plant_leak_fixture: true` (target staging). The run must
stop at "Guard post-pass" and deploy nothing.

Pipeline data reaches `main` the same way code does: a pull request from the working branch.

## 6. Local checks

```sh
npm ci
npm run corpus:build
npm run guard --workspace=@emunas/corpus-guard -- pre --corpus .corpus --out .corpus/suppress.json
npm run corpus:build -- --suppress .corpus/suppress.json
npm run search:build
npm run data:build --workspace=@emunas/live
npm run build --workspace=@emunas/quiet && npm run build --workspace=@emunas/live && npm run build --workspace=@emunas/home
export EMUNAS_MEDIA_ORIGIN=https://media.example.org
npx tsx packages/site-headers/src/cli.ts apps/quiet/dist/_headers
npx tsx packages/site-headers/src/cli.ts apps/live/build/client/_headers
npx tsx packages/site-headers/src/cli.ts apps/home/dist/_headers
(cd apps/quiet && npx --yes wrangler@4.156.0 deploy --dry-run --env="" --outdir ../../.wrangler/bundles/quiet)
(cd apps/live && npx --yes wrangler@4.156.0 deploy --dry-run --env="" --outdir ../../.wrangler/bundles/live)
(cd apps/home && npx --yes wrangler@4.156.0 deploy --dry-run --env="" --outdir ../../.wrangler/bundles/home)
npm run copy-assets --workspace=@emunas/analytics-worker
npx --yes wrangler@4.156.0 deploy --dry-run --config workers/analytics/wrangler.jsonc --env="" --outdir "$PWD/.wrangler/bundles/analytics"
rm -f .wrangler/bundles/analytics/*.map
npm run migrations:local --workspace=@emunas/analytics-worker
npm run guard --workspace=@emunas/corpus-guard -- post --scan .corpus apps/quiet/dist apps/live/build/client apps/home/dist .wrangler/bundles --corpus .corpus
npm run data:budgets --workspace=@emunas/live
npm run site:typecheck && npm run site:lint && npm run site:test   # includes Workers + eval suite
actionlint
```

The Live e2e suite (`npm run test:e2e -w @emunas/live`) always answers `/data/*` from the committed
contract fixtures (`apps/live/app/data/fixtures/data`), so a local `data:build` does not change
what it tests; `LIVE_E2E_DATA=build` serves the built data instead for a manual smoke run.

`wrangler dev` from `apps/live` serves the built client with the Worker; without a local
`emunas-api` the `/api/*` binding is unavailable (likewise `/_e/*` without a local
`emunas-analytics`). The analytics reports: `npx tsx scripts/analytics-report.ts` (`analytics.md` §8).

## 7. Rollback

- Sites and api: `npx wrangler@4.156.0 deployments list` / `versions list` in the app folder
  (or with `--config workers/api/wrangler.jsonc`), then `npx wrangler@4.156.0 rollback [<version-id>]`
  (`--env staging` for staging). Roll back Live and api together if an api contract changed.
- Static assets keep only the current version; a rollback brings back that version's assets.
- Search D1 and Vectorize are rebuildable from `.corpus` (rerun deploy.yml for the old commit).
- Feedback D1 is never touched by deploys; if needed, `wrangler d1 time-travel restore emunas-feedback --timestamp=<iso>`.
- Analytics: `wrangler rollback --config workers/analytics/wrangler.jsonc`. Deploys only apply its
  migrations; the rollup rows are rewritten per day by the cron, and `wrangler d1 time-travel
  restore emunas-analytics` restores the database. To stop counting at once without a site deploy,
  roll the analytics Worker back or set `EMUNAS_STATS_URL=off` and redeploy the sites.
- Data: revert the data commit on `main`; the next deploy rebuilds.
- Stop everything: disable deploy.yml in the Actions tab.

## 8. When a run fails

| Step | Meaning | Action |
|---|---|---|
| Check configuration | a secret/variable missing for the environment, or `EMUNAS_NEIGHBORS` not `auto`/`lexical` | set it (§4) |
| Check configuration warning "VITE_TURNSTILE_SITE_KEY is not set" | Live builds without a site key; report control hidden | set the variable (§3 Turnstile) |
| Mirror embedding cache (notice "embedding neighbours skipped") | not a failure: no aws CLI, no R2 credentials/scope, or no vectors under `emb/<model>/` | give the token R2 read on `emunas-site-build`, run the W3.10 eval/sync; or set `EMUNAS_NEIGHBORS=lexical` to silence |
| Live static data: "no … vectors … for any of N moments" | mirrored blobs do not match the moment texts or model | check `EMBED_MODEL` vs the cache prefix; rerun the W3.10 sync |
| corpus:build | `ingest.json`/`manifest.json`/policy invalid (the only fatal data errors) | fix in the pipeline |
| Guard post-pass | a forbidden key/substring or a ≥20-token verbatim run reached an output; the report has ids and paths only | fix the projector/app, or add an accepted id to `site-policy/verbatim-allow.json` by PR |
| Check emunas-api and emunas-analytics resources are provisioned | a placeholder D1 id in `workers/api/wrangler.jsonc` or `workers/analytics/wrangler.jsonc`, or an empty analytics `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD`, for the target | create the databases or the Access application and commit the values (§3, `analytics.md` §9) |
| Check configuration: `EMUNAS_STATS_URL` / `EMUNAS_STATS_TEST` | a malformed stats URL, or the test flag reached a deploy | fix the variable (§4); never set `EMUNAS_STATS_TEST` for a deploy |
| Guard post-pass: "alias is an ASR variant … in .wrangler/bundles/analytics/index.js.map" | the analytics source map was not removed before the guard (Counterscale's identifiers look like ASR variants) | keep the `rm -f .wrangler/bundles/analytics/*.map` line right after the dry run |
| corpus:build: "placeholder media origin" | `EMUNAS_DEPLOY` build without `EMUNAS_MEDIA_ORIGIN` | set the variable on the environment (§4) |
| search:build / data:build | `.corpus/` missing or a file fails its contract schema (data:build prints the file and path) | fix the emitter or the corpus projection |
| Budgets | > 18,000 files or a file > 25 MiB | look at what grew |
| Live data budgets | a data file over its hard limit (warnings alone do not fail) | look at what grew; targets are in `apps/live/data-build/budgets.ts` |
| Deploy emunas-live | service binding target missing | deploy `emunas-api` for that environment first |
| Deploy emunas-quiet / -live / -home (or a PR preview, or refresh-quiet) | `ANALYTICS` binding target `emunas-analytics(-staging)` missing | deploy `emunas-analytics` for that environment first (deploy.yml does, before the sites) |

### Known CI failures that can come back

These have failed before for reasons other than a bug, and are likely to fail again. Check this list before
debugging from scratch.

**Search eval regression gate** (ci.yml `cross-site`: "fail on a drop of more than 5 points")
- *Why it fails:* the expected shiur ids in `apps/live/tests/eval/queries.json` are frozen, but
  `data/` keeps growing through pipeline merges. New on-topic shiurim count as misses and there are
  more distractors, so recall@10 and MRR fall without any change to the search code. First seen
  2026-11-16: the corpus grew from 36,595 to 59,512 moments, and the drop was ~10 points recall
  and ~12 points MRR.
- *How to tell it's the data, not a regression:* the moment count in the header of
  `apps/live/tests/eval/report.md` is well below the current corpus, and `git log` shows no
  search change since the baseline (`packages/search-core`, the Live search code). If unsure,
  run the baseline commit's code on today's data. A matching score means it's the data.
- *Quick fix:* regenerate the baseline. Never loosen the 5-point threshold.
  ```bash
  EMUNAS_MEDIA_ORIGIN=https://media.example.invalid EMUNAS_DOMAIN=emunas.example npm run site:chain -- --to search-build
  npx tsx apps/live/tests/eval/run.ts --embedder fake
  ```
  Commit `report.json` and `report.md`, and give the old and new numbers in the commit message.
- *Lasting fix (not done yet):* `run.ts --refresh` re-resolves the expected ids from the selectors
  and rewrites `queries.json`. It added 305 ids (800 → 1105) on 2026-11-16. That changes what the
  gate measures, so make it a deliberate decision. Then do it on every large data merge, or in CI
  before the gate.

**Live e2e: multi-page axe tests time out** (`shell.spec` stubs, `explore.spec` lenses, `browse.spec`)
- *Why it fails:* each test loads and scans several pages. With 4 Playwright workers on the 4-vCPU
  runner, each page takes 2–3× longer than on an idle machine. The tests get `axeBudget(pages)`
  (`apps/live/test/e2e/helpers.ts`): 8 s per page, at least 30 s.
- *Fix:* if they time out again (more pages, a slower runner), raise `AXE_PAGE_MS`. Don't drop
  pages from the scan.

**Live e2e: mirroring on mobile** (`shell.spec` "yi is the mirror image of en", mobile projects)
- *Why it fails:* on a phone the header holds the site name, one link per other interface language,
  the Language button and the dark-colours toggle. When they no longer fit one row in one language
  (English is the widest: "Emunas", "Language") the tools wrap to a second row there but not in
  Yiddish, and every header box is ~52 px lower in `en` than in `yi`. First seen 2026-11-18, when
  Hebrew added a second language link: `en` needed 392 px of the 380 px row on Pixel 7.
- *Fix used:* tighter spacing for the header tools and the language links below 36rem
  (`apps/live/app/shell/Shell.module.css`): `en` now needs 344 of 358 px on iPhone 14 (390 px).
  If a language or a longer label comes back over, measure the row (brand + gap + `.headerTools`)
  against the viewport minus the header padding; don't drop the test or the tap minimum.

**Live e2e: the real-data series spec times out** (`today-series.spec` "every series page lists its parts")
- *Why it fails:* it loads every series page (and the perek view of perakim series) in one test. On real
  data that is 18 page loads; in WebKit on the 4-vCPU runner they overran the 30 s default (first seen
  2026-11-19, PR #15).
- *Fix:* the test calls `navBudget(pages)` (`NAV_PAGE_MS` = 5 s per page). If it times out again with
  more series, raise `NAV_PAGE_MS`. Don't drop series from the check.

**Live data budgets: a lazy file outgrows its brotli target** (`data:budgets` in `build`; `real-data.test.ts` in `unit (live)`)
- *Why it fails:* files that list the whole corpus grow with every batch, linearly. First seen
  2026-11-27 (PR #30, 15 new shiurim): `quick-index.he.json: 615685 bytes br > 614400 (quickIndex
  target)`. The quick index grows by about 340 B br per summarized shiur; Hebrew is the largest,
  then Yiddish. `stories.json` (`storiesIndex`) was at 99.8% of its target the same day.
- *How to tell it's the data:* compare the size with `main`'s `data:budgets` log (the job log names
  every file over or near budget). Growth in proportion to the added shiurim is data, not a bug.
- *Fix used:* raise that kind's target in `apps/live/data-build/budgets.ts` to the new largest file
  plus about 20%, with a comment giving the size, the shiur count and the date (as for `facets`,
  `writeup`, `quickIndex`, `storiesIndex`), and update the row in `docs/sites/tech-live.md` §3.3.
  Only for files loaded on demand; first-load files (Today, corpus.json) are a product question.
- *Next to fail:* the Live `build/client` file count (17,401 of `MAX_FILES` 18,000 on 2026-11-27;
  about 15 files per added shiur, mostly thread pages). That limit stands below the Workers static
  assets cap of 20,000 files per version, so it cannot simply be raised; it needs fewer files
  (e.g. bundling thread pages) before about 40 more shiurim.

**Live first-load gate: each Today file ≤ 30 KiB** (`first-load.spec`)
- *What it checks:* Today loads one file, the one for its reading language: `today.<lang>.json`, one
  per UI language (`today.en.json`, `today.yi.json`, `today.he.json`). Each must be ≤ 30 KiB brotli.
- *Why it fails:* the gate counts brotli bytes, which is what production serves. The plain-HTTP test
  server gives WebKit gzip only, which is ~6% larger, so a gzip-based measurement fails first.
  If the gate fails on brotli bytes, that Today file has really outgrown its budget.
- *Fix:* that is a product or data-size question. Don't raise the budget silently.
- *Also fails in* `data:budgets` ("today.<lang>.json: … bytes br > 30720 (today target)") and in the
  Live data-build real-data test, which use the same 30 KiB target per file at brotli quality 5. The
  real-data test logs the size of each Today file.
- *Seen 2026-11-18, Hebrew:* once the Hebrew overlays were current, every generated text in the
  single `today.json` carried `he` as well as `en`/`yi`, which took it from 29,278 to 32,068 bytes br.
  *Fixed* by splitting it into one Today file per UI language (`LIVE_DATA_SCHEMA_VERSION` 8). In
  each file, every generated text (one-liners, mix section titles) is a `{ lang, text }` holding only
  the text that reader is shown: the first present language along `CONTENT_FALLBACK[lang]`, with
  the language it is in, so the page gives it the right `lang`/`dir`. The Today page fetches the file
  for the reading language and fetches again when the language changes. On the real data
  (2026-11-18): en 26,161, yi 25,962, he 25,379 bytes br. A new UI language adds a file of about the
  same size; it does not grow the others.
- *If it comes back:* find out which file is over and what grew (`data:budgets` names the largest).
  More occasions with a mix, longer titles or more cards grow every file alike. Look at
  `EMIT_LIMITS` in `apps/live/data-build/emit.ts` (`todayMixFirst`, `todayPoolPerOccasion`,
  `newlySummarized`) and `TODAY_ROW_PER_LANG` before you touch the budget.

**Live data budgets: `writeup/<id>.<lang>.json` over its brotli target** (`real-data.test.ts`, `unit (live)`)
- *Why it fails:* a write-up's length follows its shiur's length (800–1,000 words per hour,
  `scripts/lib/budget.ts`), so the longest shiur sets the size of the largest write-up file. The
  target was 8 KiB until the Purim seudos (up to 4.2 h) came into scope on 2026-11-18 and reached
  11,162 B; it is now 13 KiB (`apps/live/data-build/budgets.ts`).
- *Fix:* check the overrun is a long shiur, not a write-up past its own word budget
  (`npm run -s writeup:budget -- <shiurId>`). If the shiur is long, raise the target to the new
  largest file plus ~20% and update the comment. If not, fix the write-up in the pipeline.

**Library stats glue over its brotli budget** (`quiet-e2e`, `shell.test.ts` "keeps the stats glue every page loads, with the shared chunk it imports, within 3.5 KB brotli")
- *What it checks:* the analytics glue every Library page loads, in the shell suite's stats test
  build. The other analytics budgets: listen-stats chunk ≤ 1.5 KB (958 B at merge), Counterscale tracker chunk ≤ 1.5 KB
  (1,283 B), the player ≤ 6 KB and the search glue ≤ 3 KB with analytics on. Analyze's analytics
  runtime chunk is ≤ 4 KB (`apps/live/app/analytics/test/bundle.test.ts`; 2,602 B in the real build).
- *Why it can fail:* the glue measured 2,471 B against 2,560 B at merge (2026-12-11), only 89 B of
  headroom. A new event, a new event-schema enum or a shared-package change that stops tree-shaking
  can push it over.
- *Fix:* find what grew (`EVENTS` in `@emunas/analytics` is tree-shaken per site; check that new
  top-level code is marked `/* @__PURE__ */`). Move Library-only code into a lazy chunk. Don't raise
  the budget silently.
- *Seen 2026-12-14 (title-page play buttons):* the glue went from 2,512 to 2,564 B with no glue code
  changed. Rollup moved the UI-language tables of `@emunas/i18n` (`UI_LANGS`, `UI_DIR`, `isUiLang`)
  out of Vite's preload-helper chunk (825 → 729 B) into the glue, because the title page's entry now
  has an `import()` (the lazy `week-stats` chunk) but no use of the tables, so the helper no longer
  has the same set of importers as the tables. Not the `@emunas/i18n` barrel: importing the
  audio-version choice by a subpath gave byte-identical chunks. Both chunks load on every page, and
  their sum fell (3,337 → 3,293 B). *Fix used:* the test measures the glue (≤ 2.75 KB) and the glue
  with the chunks it imports (≤ 3.5 KB) together. If the glue alone fails again, check whether the
  sum grew: if not, it is the tables moving again.

**Quiet Lighthouse: LCP over 1.8 s on `/en/sources/`** (ci.yml `lighthouse`)
- *Why it fails:* the works index is one long page, and its LCP follows its HTML size. Works with
  no page list their shiurim inline, by title. It went over twice on 2026-11-17/18: once when the
  citations gained titles and dates, and again when the 37 Purim seudos added citations.
- *How to tell:* compare the size of `apps/quiet/dist/en/sources/index.html` with the last green
  run. Find the largest blocks: one `<section class="index-block">` per group, then count
  `class="cite"` in each.
- *Fix:* keep the inline lists short. Generic labels give a count only above
  `GENERIC_LINE_MAX_SHIURIM` (`components/indexes/works.ts`), and index pages show titles only
  (`CiteList` `brief`). Don't raise the 1.8 s budget.

## 9. Contracts for later packages

- `workers/api/wrangler.jsonc` (W2.6): `name: "emunas-api"`, `workers_dev: false`,
  `env.staging.name: "emunas-api-staging"`, D1 bindings with `migrations_dir` (default `migrations`).
  Comments on their own lines only (deploy.yml reads it as JSON after dropping `//` lines).
- `@emunas/api` script `search:sync` (W3.10): incremental D1 + Vectorize sync from `.corpus`,
  `-- --env production|staging`, idempotent and hash-diffed. It runs after the guard, so
  everything it uploads (D1 NDJSON rows, vector metadata) must already exist under `.corpus/`
  (written by corpus:build or an emit step placed before the guard post-pass), never be
  generated inside the sync itself.
- The app builds could run the `_headers` renderer (`packages/site-headers/src/cli.ts`) themselves
  later; until then the workflows do.
- `workers/analytics/wrangler.jsonc`: `name: "emunas-analytics"`, entrypoint class `Collector`,
  `env.staging.name: "emunas-analytics-staging"`, `d1_databases` binding `DB` in both envs,
  `ACCESS_*` in both envs' `vars` (deploy.yml reads them), comments on their own lines or after
  values only.

## 10. Transcoding the `.WMA` recordings to MP3

Three in-scope recordings exist only as `.WMA`, which browsers do not play. One command (repo root,
R2 credentials in `.env` as for `ingest`, `ffmpeg`/`ffprobe` on PATH) converts each to MP3
and uploads it next to the original (same key, `.mp3`; the WMA stays):

```sh
npm run transcode:wma --workspace=@emunas/audio -- --dry-run   # list the plan
npm run transcode:wma --workspace=@emunas/audio                # transcode, verify, upload
```

Per key: skip if the `.mp3` already exists (`--force` overwrites), download to a temp dir,
`ffmpeg -codec:a libmp3lame -q:a 4` (mono stays mono, sample rate kept), check the duration with
ffprobe (within 1 s), upload as `audio/mpeg`, then add the original key to
`site-policy/audio-transcoded.json`. Commit that file by PR; the next corpus:build links the MP3
(`playable: true`) for the listed keys only. Keys under `transcripts/` are never touched.

## 11. AI-improved audio: checking the copies and recording a rejection

Every playable recording is linked with a second URL, `cleanedUrl`, pointing at its AI-improved
copy at `fixed/sidon/<served key>` in the `emunas` bucket (the served key is the linked `.mp3`, so
the transcode for the three `.WMA` recordings). The build does not look in R2: it assumes the copy
exists unless the served key is listed in `site-policy/audio-cleaned.json` `rejected`. Design and
owner decisions: `docs/sites/cleaned-audio-ux.md`. Downloads always use the original.

**Before merging anything that relies on the copies** (and after the improved copies are
re-generated), run from the repo root, with the R2 credentials in `.env` as for `transcode:wma`:

```sh
npm run cleaned:verify --workspace=@emunas/audio                         # listing only
npm run cleaned:verify --workspace=@emunas/audio -- --verify-duration    # also download + ffprobe each copy
```

It reads `data/derived/ingest.json` (read-only) and `site-policy/audio-{transcoded,cleaned}.json`,
lists `fixed/sidon/`, and prints:

| Line | Meaning | Fails the run |
|---|---|---|
| `MISSING <key>` | An in-scope recording, not rejected, has no copy. The site would link a 404 (players fall back to the original once, but fix it). | yes |
| `EMPTY <key>` | The copy is a 0-byte object. | yes |
| `BAD <key>: …` | `--verify-duration` only: not `audio/mpeg`, unreadable, or the duration differs from the original by more than 0.5 s (chapter times would drift). | yes |
| `stray <key>` | An object under the prefix that matches no recording (a typo'd key, an old upload). | no |
| `rejected <key> (…)` | A listed rejection; the site does not link it whether or not the object exists. | no |

Credentials are never printed. `--verify-duration` downloads every copy (and the original when
the ingest has no duration), so it is slow; run it once per regeneration, not on every PR.

**Recording a rejection.** When a listener's report or a review finds that a copy changed how a word
sounds (or is otherwise wrong), the whole recording is rejected; there are no partial rejections.
Add an entry by PR:

```json
{
  "policyVersion": 1,
  "rejected": [
    { "key": "<served key, exactly as in the bucket, without fixed/sidon/>", "reason": "a word changed at 12:40", "reviewedBy": "<name>", "reviewedAt": "YYYY-MM-DD" }
  ]
}
```

The next corpus:build emits `cleanedUrl: null` for that recording (and its duplicates), so both
sites play only the original and show no version line. The build fails on a key that is not the
served `.mp3` key of a known recording, on a key listed twice, and on an empty `reason` or
`reviewedBy`. The key is a bucket key: it stays in `site-policy/` and never reaches public output.
To lift a rejection after the copy is regenerated, remove the entry and re-run `cleaned:verify`.

## 12. First deploy checklist

In order; each step names where it is described. Staging first, then production.

**Account and resources (once)**

- [ ] Workers Paid plan on the account (file counts, D1/Vectorize/Workers AI; integration-plan §3.1).
- [ ] Note the workers.dev subdomain (dashboard → Workers & Pages → Subdomain): it becomes
      `EMUNAS_WORKERS_SUBDOMAIN`.
- [ ] D1 `emunas-search`, `emunas-feedback` and their `-staging` twins created; ids committed into
      `workers/api/wrangler.jsonc` by PR (§3). `grep 00000000-0000-4000-8000- workers/api/wrangler.jsonc` prints nothing.
- [ ] Vectorize `emunas-moments(-staging)`, 1,024 dims, cosine, **with the metadata indexes before
      the first upsert** (`workers/api/sync/README.md`).
- [ ] R2 `emunas-site-build` created (private, no public domain).
- [ ] `TURNSTILE_SECRET` and `FEEDBACK_HASH_SALT` put on `emunas-api` for both environments (§3).
      The api Worker must exist before Live can bind to it: the deploy job deploys it first.
- [ ] API token with the scopes in §4 (Workers Scripts/Routes, D1, Vectorize, Workers AI read,
      Account settings read, R2 read/write on `emunas-site-build` only). No access to `emunas`.

**Analytics (`analytics.md` §9)**

- [ ] A separate token with **Account Analytics: Read** only.
- [ ] D1 `emunas-analytics` and `emunas-analytics-staging` created; ids committed into
      `workers/analytics/wrangler.jsonc` by PR (both envs). `grep 00000000-0000- workers/analytics/wrangler.jsonc` prints nothing.
- [ ] Access application (self-hosted) on `stats.<domain>` for the owner; its team domain and AUD
      committed as `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` in both envs of `workers/analytics/wrangler.jsonc`.
- [ ] `CF_ACCOUNT_ID` and `CF_BEARER_TOKEN` (the read token) put on `emunas-analytics` and
      `emunas-analytics-staging` (§3; right after the Worker's first deploy if it does not exist yet).
- [ ] Optional: `EMUNAS_STATS_URL` left unset (same-origin `/_e`). Never `EMUNAS_STATS_TEST`.

**Media (A1)**

- [ ] Custom domain `media.<domain>` on bucket `emunas`, `r2.dev` URL off (§3 Audio).
- [ ] `.WMA` recordings transcoded (§10) and `site-policy/audio-transcoded.json` merged.

**GitHub (§4)**

- [ ] Environments `production` (required reviewers or "main only") and `staging` created.
- [ ] Secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` on both environments and the repository.
- [ ] Variables: `EMUNAS_MEDIA_ORIGIN`, `EMUNAS_WORKERS_SUBDOMAIN`, `EMUNAS_FEEDBACK_EMAIL` at
      repository level; `VITE_TURNSTILE_SITE_KEY` per environment; `EMUNAS_DOMAIN` on
      `production` only, equal to the domain in the `wrangler.jsonc` routes.
- [ ] Optional: `EMUNAS_NEIGHBORS=lexical` until the embeddings threshold is calibrated.

**Search data**

- [ ] W3.10 model eval run and its report committed; `EMBED_MODEL` set to the winner in both
      envs of `workers/api/wrangler.jsonc` (this also fills `emb/<model>/` in R2).

**Staging run**

- [ ] Actions → deploy → Run workflow, `target: staging`. Expect: Check configuration green
      (at most the Turnstile warning), provisioning check green, mirror step either "mirrored N
      vectors" or a skip notice, guard post-pass 0 findings, migrations applied (api and
      analytics), `search:sync` upserts, five deploys in the order api, analytics, quiet, live, home.
- [ ] Rerun the same dispatch: `search:sync` reports 0 statements and 0 vectors.
- [ ] Guard drill: dispatch `target: staging`, `plant_leak_fixture: true`; the run must stop at
      "Guard post-pass" and deploy nothing.
- [ ] Smoke on `emunas-quiet-staging.<sub>.workers.dev` and `emunas-live-staging.<sub>.workers.dev`:
      `/` (Live redirects to `/<ui>/`), a shiur page in every edition, audio plays and
      seeks (Range), the response carries `X-Robots-Tag: noindex`, page `<link rel="canonical">`
      points at the staging Quiet host, Quiet → "Open in the listening app" and Live →
      "In the Library" stay on staging, search returns results, "report a problem" submits (or is
      hidden when no site key is set), the Download link saves the mp3.
- [ ] Analytics staging smoke (`analytics.md` §10): `/_e/cache`, `/_e/collect` and `/_e/event`
      answer on all three staging hosts, and rows reach `metricsDataset_staging` and
      `emunas_events_staging` (`npx tsx scripts/analytics-report.ts --staging --days 1`). Next day:
      the D1 rollup has yesterday.

**Production run**

- [ ] Merge to `main` (or dispatch `target: production`) and approve the environment.
- [ ] Custom Domains attached (§3 "Domains and cutover"): `<domain>` on
      `emunas-home`, `library.<domain>` on `emunas-quiet`, `analyze.<domain>` on `emunas-live`,
      `media.<domain>` on `emunas`, `stats.<domain>` on `emunas-analytics`; each answers over https.
      `https://media.<domain>/transcripts/<any key>.json` returns 404.
- [ ] Same smoke as staging on the production hosts: `https://library.<domain>/robots.txt` names
      the sitemaps, Quiet pages are self-canonical without `noindex`, and Live pages canonicalize
      to `https://library.<domain>/…`. `https://<domain>/files/essays/<slug>.pdf` serves a PDF.
- [ ] Access application on `analyze.<domain>/admin/*` and `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` set;
      `/admin/feedback` asks for login.
- [ ] Analytics production smoke (`analytics.md` §10): `stats.<domain>` asks for the Access login
      and then shows the dashboard; `/collect` on `stats.<domain>` is 404; `/_e/collect` on
      `library.<domain>` returns the gif; every footer has the Privacy link; the home Privacy page
      toggles the opt-out.
- [ ] Note the deployed version ids (`wrangler deployments list`) for rollback (§7).

## 13. Read-along transcript: what ships and how to exclude a recording

Design: `docs/sites/transcript-view-design.md`. Analyze shows the transcript in its Transcript tab, Library in a
closed disclosure on the shiur page. There is no flag and no per-recording approval: the transcript
gate (`packages/corpus/src/transcript-gate.ts`) publishes the transcript of every in-scope recording
whose `data/transcripts/<recordingId>.json` is a Sofer.ai transcript (`model` starts with
`sofer.ai/`), unless `site-policy/transcript-exclusions.json` lists it. Whisper and every other model
never ship. Adding a Sofer.ai transcript to `data/transcripts/` is therefore enough for it to appear
on both sites at the next deploy. Search over transcript text stays off.

**Excluding a recording.** When a specific Sofer.ai transcript is bad, add it to
`site-policy/transcript-exclusions.json` by PR, keyed by recording id:

```json
{ "<recordingId>": { "reason": "…", "excludedBy": "…", "excludedAt": "YYYY-MM-DD" } }
```

All three fields are required (see `site-policy/README.md`); a malformed file fails the build. The
next build ships no transcript file for it and no transcript UI on either site, and guard post
rejects a transcript file for it if one is left anywhere. Remove the entry to publish it again.

**Checking a deploy.** In the run's guard post-pass line, "N eligible transcript files" counts each
published file once per output scanned (`.corpus`, Library's output and Analyze's output), with 0
findings. With today's three Sofer.ai recordings that is "9 eligible transcript files". Then check the
three shiur pages (`yi-emunah-1-01`, `yi-simchos-unc-bar-mitzvah-03`, `en-miscellaneous-en-08`) in
Library for each edition, and `/{ui}/s/<id>?tab=transcript` in Analyze; a shiur without a Sofer.ai
transcript shows nothing new in either app. `npm run cleaned:verify --workspace=@emunas/audio --
--verify-duration` passes (§11), and switching the audio version keeps the highlight on the same
phrase.

**Locally.** `npm run site:chain`. Analyze's browser test of the Transcript tab:
`npm run test:e2e:read-along --workspace=@emunas/live` (CI runs it in the Chromium live e2e job).
