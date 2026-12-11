/**
 * The analytics contract shared by the three sites and the analytics Worker (cs-plan 00-decisions
 * D3, D4, D7). Pure and browser-safe: it imports nothing but `@emunas/i18n`.
 *
 * - `SITE_IDS`: the Counterscale site ids. Under the same-origin transport the site Worker sets the
 *   site; the client never chooses it.
 * - `EVENTS`: the one allow-list of custom events. Each event names the sites that may send it and a
 *   spec per prop. A spec is an enum, an id pattern, a bounded integer, a boolean or a UI language.
 *   The one free-text field is the `search` event's `q`, which only `scrubSearchTextWith` (and
 *   `scrubSearchText`) can produce (the `SearchText` brand), and which the Worker scrubs again.
 *   Every prop also names its Analytics Engine column (`toPoint` in ./server.ts).
 * - Never a transcript text, a user id, a stored date or an IP: nothing in the schema can carry one.
 */
import { SOURCE_LANGS, UI_LANGS, scriptOf, type AudioVersion, type SectionKind, type UiLang } from "@emunas/i18n";

// ---------------------------------------------------------------------------------------------
// Sites, paths, storage names
// ---------------------------------------------------------------------------------------------

/** Counterscale site ids, one per site. */
export const SITE_IDS = ["home", "library", "analyze"] as const;
export type SiteId = (typeof SITE_IDS)[number];

const SITE_SET: ReadonlySet<string> = new Set(SITE_IDS);
export function isSiteId(value: unknown): value is SiteId {
  return typeof value === "string" && SITE_SET.has(value);
}

/** The same-origin prefix each site forwards to the analytics Worker (option B). */
export const STATS_PREFIX = "/_e";
/** Endpoint names under a stats base (`${base}/collect`, …), the base being `/_e` or an origin. */
export const COLLECT_ENDPOINT = "/collect";
export const CACHE_ENDPOINT = "/cache";
export const EVENT_ENDPOINT = "/event";
/** The full same-origin paths the site Workers forward. */
export const COLLECT_PATH = `${STATS_PREFIX}${COLLECT_ENDPOINT}`;
export const CACHE_PATH = `${STATS_PREFIX}${CACHE_ENDPOINT}`;
export const EVENT_PATH = `${STATS_PREFIX}${EVENT_ENDPOINT}`;
export const STATS_PATHS = [COLLECT_PATH, CACHE_PATH, EVENT_PATH] as const;
export type StatsPath = (typeof STATS_PATHS)[number];

/** The opt-out cookie (`emunas_noanalytics=1`), on the apex so all three sites share it. */
export const OPT_OUT_COOKIE = "emunas_noanalytics";
/** The one `localStorage` key: the date (UTC, `YYYY-MM-DD`) of the last counted visit to this site. */
export const VISIT_KEY = "emunas:lv";

/** Largest event POST body, in bytes (UTF-8). */
export const MAX_BODY_BYTES = 4096;
/** Most events in one batch. */
export const MAX_BATCH_EVENTS = 20;
/** Longest `p` (pathname). */
export const MAX_PATH_LENGTH = 200;
/** Longest user agent the Worker accepts (longer is treated as a bot). */
export const MAX_UA_LENGTH = 512;

// ---------------------------------------------------------------------------------------------
// Bots
// ---------------------------------------------------------------------------------------------

const BOT_UA =
  /bot\b|bot[/;)]|crawl|spider|slurp|scrape|headless|lighthouse|pagespeed|chrome-lighthouse|gtmetrix|preview|prerender|phantomjs|puppeteer|playwright|selenium|webdriver|facebookexternalhit|embedly|whatsapp|telegram|discord|slack|skype|curl\/|wget\/|python|java\/|okhttp|go-http-client|httpclient|axios|node-fetch|undici|libwww|feedfetcher|monitor|uptime|pingdom|validator/i;

/** True for an empty, overlong or robot user agent (HeadlessChrome and Lighthouse included). */
export function isBotUA(ua: string | null | undefined): boolean {
  if (ua === null || ua === undefined) return true;
  const s = ua.trim();
  if (s === "" || s.length > MAX_UA_LENGTH) return true;
  return BOT_UA.test(s);
}

// ---------------------------------------------------------------------------------------------
// Value sets
// ---------------------------------------------------------------------------------------------

/** Audio version on the wire: `o` original, `c` cleaned (improved). */
export const VERSION_CODES = ["o", "c"] as const;
export type VersionCode = (typeof VERSION_CODES)[number];
export const versionCode = (v: AudioVersion): VersionCode => (v === "cleaned" ? "c" : "o");

/** Listening milestones, in percent of the duration actually listened. */
export const MILESTONES = [25, 50, 75, 90] as const;
export type Milestone = (typeof MILESTONES)[number];

/** Seconds per `listen` step and the cap of one `listen` event (4 h). */
export const LISTEN_STEP = 10;
export const MAX_LISTEN_SECONDS = 14_400;

export const COUNT_BUCKETS = ["0", "1", "2-5", "6-20", "21+"] as const;
export type CountBucket = (typeof COUNT_BUCKETS)[number];
export function countBucket(n: number): CountBucket {
  if (!(n > 0)) return "0";
  if (n < 2) return "1";
  if (n <= 5) return "2-5";
  if (n <= 20) return "6-20";
  return "21+";
}

export const LEN_BUCKETS = ["1-2", "3-5", "6-12", "13+"] as const;
export type LenBucket = (typeof LEN_BUCKETS)[number];
/** Length bucket of a query, counted in code points after trimming. */
export function lenBucket(query: string): LenBucket {
  const n = [...query.trim()].length;
  if (n <= 2) return "1-2";
  if (n <= 5) return "3-5";
  if (n <= 12) return "6-12";
  return "13+";
}

/** `scriptOf` of `@emunas/i18n`, for the `search` event's `script`. */
export const SCRIPTS = ["he", "latin", "mixed"] as const satisfies readonly ReturnType<typeof scriptOf>[];
export type QueryScript = (typeof SCRIPTS)[number];

/** Time since this browser's last visit to the site, in UTC calendar days (`visitFlags`). */
export const SINCE_BUCKETS = ["first", "today", "1d", "2-7d", "8-30d", "31d+"] as const;
export type SinceBucket = (typeof SINCE_BUCKETS)[number];

export const TIMELINK_FROM = ["notes", "transcript", "chapter"] as const;
export const SEARCH_MODES = ["api", "fallback", "pagefind"] as const;
export const SEARCH_PICK_KINDS = ["shiur", "entry", "suggestion", "moment", "all"] as const;
export const UI_SWITCH_AT = ["header", "footer", "menu"] as const;
/** Analyze's audio filter: both, or one source language (Live `AudioFilter`). */
export const AUDIO_FILTERS = ["both", ...SOURCE_LANGS] as const;
export const FEEDBACK_VIA = ["form", "mail"] as const;
export const FEEDBACK_OUTCOMES = ["sent", "error"] as const;
export const SHELF_ACTIONS = ["queue_add", "playlist_create", "share", "export", "import"] as const;
export const FILTER_OPS = ["add", "remove", "clear"] as const;

/**
 * App-specific sets of Analyze, mirrored here so the package never imports `apps/*`. Analyze's
 * type test checks each against its real type (`satisfies`); a change on either side fails there.
 */
export const TAB_IDS = ["read", "sources", "insights", "questions", "stories", "related", "transcript"] as const;
export const EXPLORE_FACETS = [
  "lang",
  "category",
  "topic",
  "occasion",
  "series",
  "work",
  "person",
  "concept",
  "duration",
  "stories",
  "ai",
  "catalogued",
  "year",
] as const;
export const EXPLORE_VIEWS = ["map", "browse"] as const;
export const EXPLORE_LENSES = ["list", "luach", "years", "connections"] as const;
export const EXPLORE_UNITS = ["shiurim", "moments"] as const;
export const FEEDBACK_REASONS = ["wrong-source", "wrong-name", "wrong-time", "misrepresents", "other"] as const;
/** `SkipKind` of the corpus: a section kind, or a pause. */
export const SKIP_KINDS = [
  "intro",
  "main",
  "story",
  "tangent",
  "closing",
  "brachah",
  "singing",
  "other_speaker",
  "noise",
  "pause",
] as const satisfies readonly (SectionKind | "pause")[];
// Every section kind is listed (fails to compile when @emunas/i18n gains one).
const _allSkipKinds: readonly (typeof SKIP_KINDS)[number][] = [] as (SectionKind | "pause")[];
void _allSkipKinds;

// ---------------------------------------------------------------------------------------------
// Search text (the one free-text field)
// ---------------------------------------------------------------------------------------------

declare const SEARCH_TEXT: unique symbol;
/** A search query that went through `scrubSearchTextWith`/`scrubSearchText`. */
export type SearchText = string & { readonly [SEARCH_TEXT]: true };

/** Longest recorded query, in code points. */
export const SEARCH_TEXT_MAX = 100;

const EMAIL_RE = /\S@\S/u;
const URL_RE = /[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b[a-z0-9-]+\.[a-z]{2,}(?:[/:?#]|\b)/iu;
/** Six or more digits, allowing one separator (space, dot, dash, slash, plus, parenthesis) between them. */
const DIGITS_RE = /\p{Nd}(?:[\s()./+-]?\p{Nd}){5,}/u;

/** True when a query looks like it holds an email, a URL or a long number (phone, id, card). */
export function looksPersonal(text: string): boolean {
  return EMAIL_RE.test(text) || URL_RE.test(text) || DIGITS_RE.test(text);
}

/**
 * The query to record, or null to record none (the search event keeps its buckets).
 *
 * Null when the input looks personal (`looksPersonal`, checked before and after normalising), or is
 * empty once normalised. Otherwise: `normalize` (the search-core query folding), whitespace collapsed,
 * trimmed, and cut to `SEARCH_TEXT_MAX` code points (at a word boundary when there is one).
 * `scrubSearchText` (./search-text.ts) binds `normalize` to `@emunas/search-core`; this form lets a
 * page pass a normaliser it already loaded.
 */
export function scrubSearchTextWith(raw: unknown, normalize: (q: string) => string): SearchText | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed === "" || looksPersonal(trimmed)) return null;
  let s = normalize(trimmed).replace(/\s+/gu, " ").trim();
  if (s === "" || looksPersonal(s)) return null;
  const cps = [...s];
  if (cps.length > SEARCH_TEXT_MAX) {
    const cut = cps.slice(0, SEARCH_TEXT_MAX + 1).join("");
    const lastSpace = cut.lastIndexOf(" ");
    s = (lastSpace > 0 ? cut.slice(0, lastSpace) : cps.slice(0, SEARCH_TEXT_MAX).join("")).trim();
  }
  return s === "" ? null : (s as SearchText);
}

// ---------------------------------------------------------------------------------------------
// Prop specs and the event allow-list
// ---------------------------------------------------------------------------------------------

/** Analytics Engine columns a prop can land in (see ./server.ts for the full row layout). */
export type Column = "id" | "k1" | "k2" | "k3" | "k4" | "v1" | "v2" | "v3" | "q";

interface Base {
  readonly col: Column;
  readonly opt?: true;
}
export type PropSpec =
  | (Base & { readonly t: "enum"; readonly values: readonly string[] })
  | (Base & { readonly t: "nums"; readonly values: readonly number[] })
  | (Base & { readonly t: "int"; readonly min: number; readonly max: number; readonly step?: number })
  | (Base & { readonly t: "bool" })
  | (Base & { readonly t: "lang" })
  | (Base & { readonly t: "id" })
  | (Base & { readonly t: "route" })
  | (Base & { readonly t: "host" })
  | (Base & { readonly t: "filekey" })
  | (Base & { readonly t: "text" });

export interface EventDef {
  /** Sites that may send it. */
  readonly sites: readonly SiteId[];
  /** False: written by a Worker only, never accepted in a client batch. */
  readonly client: boolean;
  readonly props: Readonly<Record<string, PropSpec>>;
}

const id = (col: Column = "id") => ({ t: "id", col }) as const;
const en = <V extends readonly string[]>(values: V, col: Column) => ({ t: "enum", values, col }) as const;
const opt = <S extends PropSpec>(s: S) => ({ ...s, opt: true }) as const;

const LIB_AN = ["library", "analyze"] as const;
const AN = ["analyze"] as const;

/**
 * The allow-list (00-decisions D4, plus `visit`). Column per prop: `k1`–`k4` enums, `v1`–`v3`
 * numbers and booleans (0|1), `id` an id, `q` the scrubbed search text.
 */
export const EVENTS = {
  play_start: {
    sites: LIB_AN,
    client: true,
    props: { id: id(), version: en(VERSION_CODES, "k1"), resume: { t: "bool", col: "v1" }, from: opt({ t: "route", col: "k2" }) },
  },
  listen_milestone: { sites: LIB_AN, client: true, props: { id: id(), pct: { t: "nums", values: MILESTONES, col: "v1" } } },
  listen: {
    sites: LIB_AN,
    client: true,
    props: { id: id(), sec: { t: "int", min: LISTEN_STEP, max: MAX_LISTEN_SECONDS, step: LISTEN_STEP, col: "v1" } },
  },
  listen_end: { sites: LIB_AN, client: true, props: { id: id() } },
  audio_version: { sites: LIB_AN, client: true, props: { to: en(VERSION_CODES, "k1") } },
  download: {
    sites: LIB_AN,
    client: true,
    props: { id: id(), version: en(VERSION_CODES, "k1"), part: opt({ t: "int", min: 1, max: 99, col: "v1" }) },
  },
  timelink: { sites: LIB_AN, client: true, props: { from: en(TIMELINK_FROM, "k1") } },
  transcript_open: { sites: ["library"], client: true, props: {} },
  room_tab: { sites: AN, client: true, props: { tab: en(TAB_IDS, "k1") } },
  transcript_back: { sites: AN, client: true, props: {} },
  search: {
    sites: LIB_AN,
    client: true,
    props: {
      results: en(COUNT_BUCKETS, "k1"),
      qlen: en(LEN_BUCKETS, "k2"),
      zero: { t: "bool", col: "v1" },
      mode: opt(en(SEARCH_MODES, "k3")),
      filters: opt({ t: "int", min: 0, max: 20, col: "v2" }),
      script: opt(en(SCRIPTS, "k4")),
      q: opt({ t: "text", col: "q" }),
    },
  },
  search_pick: {
    sites: LIB_AN,
    client: true,
    props: { rank: { t: "int", min: 1, max: 100, col: "v1" }, kind: en(SEARCH_PICK_KINDS, "k1") },
  },
  ui_switch: {
    sites: LIB_AN,
    client: true,
    props: { from: { t: "lang", col: "k1" }, to: { t: "lang", col: "k2" }, at: opt(en(UI_SWITCH_AT, "k3")) },
  },
  lang_settings: { sites: AN, client: true, props: { audio: en(AUDIO_FILTERS, "k1"), read: { t: "lang", col: "k2" } } },
  explore_filter: {
    sites: AN,
    client: true,
    props: { facet: en(EXPLORE_FACETS, "k1"), op: en(FILTER_OPS, "k2"), key: opt(id()) },
  },
  explore_view: {
    sites: AN,
    client: true,
    props: { view: en(EXPLORE_VIEWS, "k1"), lens: en(EXPLORE_LENSES, "k2"), unit: en(EXPLORE_UNITS, "k3") },
  },
  skip_undo: { sites: AN, client: true, props: { kind: en(SKIP_KINDS, "k1") } },
  feedback: {
    sites: LIB_AN,
    client: true,
    props: { via: en(FEEDBACK_VIA, "k1"), reason: opt(en(FEEDBACK_REASONS, "k2")), outcome: opt(en(FEEDBACK_OUTCOMES, "k3")) },
  },
  shelf: { sites: AN, client: true, props: { action: en(SHELF_ACTIONS, "k1"), n: opt({ t: "int", min: 0, max: 10_000, col: "v1" }) } },
  outbound: { sites: ["library", "home"], client: true, props: { host: { t: "host", col: "k1" } } },
  /**
   * One per counted pageview (`visitFlags`, ./client.ts): is it this browser's first visit to this
   * site in the UTC day (`d`), ISO week (`w`) and UTC month (`m`), and how long since its last visit
   * (`since`, UTC calendar days). `SUM(_sample_interval * double2)` over a week is that week's unique
   * visitors of a site. No date and no id travel.
   */
  visit: {
    sites: SITE_IDS,
    client: true,
    props: {
      d: { t: "bool", col: "v1" },
      w: { t: "bool", col: "v2" },
      m: { t: "bool", col: "v3" },
      since: en(SINCE_BUCKETS, "k1"),
    },
  },
  /** A PDF served by the home Worker (D5). Written there, never POSTed. */
  file_download: { sites: ["home"], client: false, props: { id: { t: "filekey", col: "id" }, ref: opt({ t: "host", col: "k1" }) } },
} as const satisfies Readonly<Record<string, EventDef>>;

export type EventName = keyof typeof EVENTS;
export const EVENT_NAMES = Object.keys(EVENTS) as EventName[];
export function isEventName(value: unknown): value is EventName {
  return typeof value === "string" && Object.hasOwn(EVENTS, value);
}

// ---------------------------------------------------------------------------------------------
// Types derived from the specs
// ---------------------------------------------------------------------------------------------

type ValueOf<S> = S extends { readonly t: "enum"; readonly values: readonly (infer V)[] }
  ? V
  : S extends { readonly t: "nums"; readonly values: readonly (infer V)[] }
    ? V
    : S extends { readonly t: "int" }
      ? number
      : S extends { readonly t: "bool" }
        ? boolean
        : S extends { readonly t: "lang" }
          ? UiLang
          : S extends { readonly t: "text" }
            ? SearchText
            : string;

type Simplify<T> = { [K in keyof T]: T[K] } & {};
type PropsOfSpecs<P> = Simplify<
  { readonly [K in keyof P as P[K] extends { readonly opt: true } ? never : K]: ValueOf<P[K]> } & {
    readonly [K in keyof P as P[K] extends { readonly opt: true } ? K : never]?: ValueOf<P[K]>;
  }
>;

/** The props of event `N`. */
export type PropsOf<N extends EventName> = PropsOfSpecs<(typeof EVENTS)[N]["props"]>;

/** Events site `S` may send from the browser. */
export type ClientEventName<S extends SiteId = SiteId> = {
  [N in EventName]: (typeof EVENTS)[N]["client"] extends true ? (S extends (typeof EVENTS)[N]["sites"][number] ? N : never) : never;
}[EventName];

/** One event on the wire: name, pathname and its props. */
export type Event<N extends EventName = EventName> = N extends EventName ? Simplify<{ readonly n: N; readonly p: string } & PropsOf<N>> : never;

/** The POST body of `${base}/event`. `s` is only read under the direct transport (option A). */
export interface Batch {
  readonly v: 1;
  readonly ui: UiLang;
  readonly ev: readonly Event[];
  readonly s?: SiteId;
}

// ---------------------------------------------------------------------------------------------
// Value checks shared by the client and the Worker
// ---------------------------------------------------------------------------------------------

export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** A pathname: starts with "/", URL characters only (the browser percent-encodes the rest), no query or hash. */
export const PATH_RE = /^\/[A-Za-z0-9\-._~%!$&'()*+,;=:@/]{0,199}$/;
/** A route template ("s/:shiurId", "explore", "index"). */
export const ROUTE_RE = /^[A-Za-z0-9][A-Za-z0-9:/._*-]{0,63}$/;
export const HOST_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
/** A home file key below `site/files/` (lowercase segments). */
export const FILE_KEY_RE = /^(?=.{1,200}$)[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*){0,7}$/;

export const isSafeId = (v: unknown): v is string => typeof v === "string" && ID_RE.test(v);
export const isSafePath = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_PATH_LENGTH && PATH_RE.test(v);

/** Keeps only the pathname of a path or URL-ish string, or null when it is not a safe pathname. */
export function cleanPath(path: string): string | null {
  const p = path.split(/[?#]/u, 1)[0] ?? "";
  return isSafePath(p) ? p : null;
}

/** True when `value` fits `spec` (text is checked for its type only; the scrub happens in parseBatch). */
export function fitsSpec(spec: PropSpec, value: unknown): boolean {
  switch (spec.t) {
    case "enum":
      return typeof value === "string" && spec.values.includes(value);
    case "nums":
      return typeof value === "number" && spec.values.includes(value);
    case "int":
      return (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= spec.min &&
        value <= spec.max &&
        (spec.step === undefined || value % spec.step === 0)
      );
    case "bool":
      return typeof value === "boolean";
    case "lang":
      return typeof value === "string" && (UI_LANGS as readonly string[]).includes(value);
    case "id":
      return isSafeId(value);
    case "route":
      return typeof value === "string" && ROUTE_RE.test(value);
    case "host":
      return typeof value === "string" && HOST_RE.test(value);
    case "filekey":
      return typeof value === "string" && FILE_KEY_RE.test(value) && !value.includes("..");
    case "text":
      return typeof value === "string";
  }
}
