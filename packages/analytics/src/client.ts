/**
 * The browser side of the analytics (00-decisions D4, D6, D7, D8). Browser-safe: no Node or Worker
 * APIs, and every browser object is passed in (typed structurally), so it runs in unit tests
 * without a DOM and the sites keep control of when anything starts.
 *
 * - `statsAllowed`: the one gate. False for Global Privacy Control, Do Not Track, the opt-out
 *   cookie, `navigator.webdriver` and robot user agents. `test: true` (a test build where the page
 *   set `window.__emunasStatsTest`) lifts only the webdriver and robot checks.
 * - Opt-out: `readOptOut`, `setOptOut`, `clearOptOut` and `optOutCookie`, one cookie on the apex
 *   (the theme cookie's domain rule) shared by all three sites.
 * - `createTracker`: the custom-event queue. Batches of at most 20 events, flushed at 20, after 30 s,
 *   on `pagehide` and when the page goes hidden; sent with `fetch` (`keepalive`, no credentials,
 *   `no-cors`, text/plain), falling back to `sendBeacon`.
 * - `startPageviews`: loads `@counterscale/tracker` in its own chunk and counts pageviews, each with
 *   a `visit` event (./visit.ts).
 */
import type { UiLang } from "@emunas/i18n";
import { SHARED_COOKIE_DOMAIN } from "@emunas/tokens";
import {
  COLLECT_ENDPOINT,
  EVENT_ENDPOINT,
  MAX_BATCH_EVENTS,
  MAX_BODY_BYTES,
  OPT_OUT_COOKIE,
  cleanPath,
  isBotUA,
  type ClientEventName,
  type PropsOf,
  type SiteId,
} from "./events.ts";
import { forgetVisit, recordVisit, visitProps, type StorageLike } from "./visit.ts";

export { forgetVisit, recordVisit, utcDay, visitFlags, visitProps, type StorageLike, type VisitFlags } from "./visit.ts";

// ---------------------------------------------------------------------------------------------
// Gate
// ---------------------------------------------------------------------------------------------

/** The parts of `navigator` used here. */
export interface NavLike {
  readonly userAgent: string;
  readonly globalPrivacyControl?: boolean | undefined;
  readonly doNotTrack?: string | null | undefined;
  readonly webdriver?: boolean | undefined;
  sendBeacon?(url: string, data?: string): boolean;
}

/** The part of `document` the cookie helpers use. */
export interface CookieDocLike {
  cookie: string;
}

/** The parts of `location` the cookie attributes depend on. */
export interface LocationLike {
  readonly hostname: string;
  readonly protocol: string;
}

export interface GateOptions {
  /** A test build with the page's test flag set: lifts the webdriver and robot checks only. */
  readonly test?: boolean;
}

/** False when the visitor asked not to be counted, opted out, or is a robot (module doc). */
export function statsAllowed(nav: NavLike, doc: CookieDocLike, opts: GateOptions = {}): boolean {
  if (nav.globalPrivacyControl === true) return false;
  if (nav.doNotTrack === "1") return false;
  if (readOptOut(doc)) return false;
  if (opts.test === true) return true;
  if (nav.webdriver === true) return false;
  return !isBotUA(nav.userAgent);
}

// ---------------------------------------------------------------------------------------------
// Opt-out cookie
// ---------------------------------------------------------------------------------------------

const OPT_OUT_RE = new RegExp(`(?:^|;\\s*)${OPT_OUT_COOKIE}=1(?:;|$)`);
const MAX_AGE_SECONDS = 31_536_000;

/** True when the opt-out cookie is set. A cookie that cannot be read counts as not set. */
export function readOptOut(doc: CookieDocLike): boolean {
  try {
    return OPT_OUT_RE.test(doc.cookie);
  } catch {
    return false;
  }
}

/**
 * The `document.cookie` assignment that sets (`on`) or removes the opt-out. On the production domain
 * it is shared by all three sites (`Domain=<apex>`, as the theme cookie); host-only elsewhere.
 */
export function optOutCookie(on: boolean, loc: LocationLike): string {
  const host = loc.hostname.toLowerCase();
  const parts = [`${OPT_OUT_COOKIE}=${on ? "1" : ""}`, "Path=/", `Max-Age=${on ? MAX_AGE_SECONDS : 0}`, "SameSite=Lax"];
  if (host === SHARED_COOKIE_DOMAIN || host.endsWith(`.${SHARED_COOKIE_DOMAIN}`)) parts.push(`Domain=${SHARED_COOKIE_DOMAIN}`);
  if (loc.protocol === "https:") parts.push("Secure");
  return parts.join("; ");
}

function writeCookie(doc: CookieDocLike, value: string): boolean {
  try {
    doc.cookie = value;
    return true;
  } catch {
    return false;
  }
}

/** Opts out on all three sites and forgets this site's last-visit date. False when cookies are blocked. */
export function setOptOut(doc: CookieDocLike, loc: LocationLike, storage?: StorageLike | null): boolean {
  forgetVisit(storage);
  return writeCookie(doc, optOutCookie(true, loc));
}

/** Opts back in (removes the cookie) and forgets this site's last-visit date. */
export function clearOptOut(doc: CookieDocLike, loc: LocationLike, storage?: StorageLike | null): boolean {
  forgetVisit(storage);
  return writeCookie(doc, optOutCookie(false, loc));
}

// ---------------------------------------------------------------------------------------------
// Event tracker
// ---------------------------------------------------------------------------------------------

export type FetchLike = (url: string, init: RequestInit) => Promise<unknown>;

export interface TimerLike {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

/** The parts of `window` the tracker listens on. */
export interface WinLike {
  addEventListener(type: string, listener: () => void): void;
  readonly document: { readonly visibilityState: string };
}

export interface TrackerConfig<S extends SiteId> {
  /** `/_e` (same origin) or an origin (direct). */
  readonly base: string;
  readonly site: S;
  /** The page's interface language now. */
  readonly ui: () => UiLang;
  /** The page's pathname now (anything after `?` or `#` is cut; an unsafe path drops the event). */
  readonly path: () => string;
  readonly nav: NavLike;
  /** Default: the global `fetch`. */
  readonly fetch?: FetchLike;
  /** Hooks `pagehide` and `visibilitychange`; without it only size and timer flushes happen. */
  readonly win?: WinLike;
  readonly timers?: TimerLike;
  /** Timer flush, in ms. Default 30 000. */
  readonly flushMs?: number;
  /**
   * Checked again on every `track` and flush (e.g. `() => statsAllowed(nav, document)`): a page that
   * stays open after the visitor opts out sends nothing more, and what is queued is dropped.
   */
  readonly allowed?: () => boolean;
}

export interface Tracker<S extends SiteId> {
  track<N extends ClientEventName<S>>(name: N, props: PropsOf<N>): void;
  /** Tracks at most once per page for `key`. */
  once<N extends ClientEventName<S>>(key: string, name: N, props: PropsOf<N>): void;
  /** Sends what is queued now. */
  flush(): void;
  /** Runs `fn` just before the flush when the page is hidden or unloaded (e.g. listening seconds). */
  beforeHide(fn: () => void): void;
}

const DEFAULT_TIMERS: TimerLike = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

const byteLength = (s: string): number => new TextEncoder().encode(s).byteLength;

/** Sends one body: `fetch`, else (missing, throwing or rejected) `sendBeacon`. */
export function sendBody(url: string, body: string, nav: NavLike, fetchFn: FetchLike | undefined): void {
  const beacon = (): void => {
    try {
      nav.sendBeacon?.(url, body);
    } catch {
      // nothing else to try
    }
  };
  if (fetchFn === undefined) return beacon();
  try {
    void fetchFn(url, {
      method: "POST",
      body,
      keepalive: true,
      credentials: "omit",
      mode: "no-cors",
      headers: { "content-type": "text/plain;charset=UTF-8" },
    }).catch(beacon);
  } catch {
    beacon();
  }
}

/** The event queue (module doc). */
export function createTracker<S extends SiteId>(cfg: TrackerConfig<S>): Tracker<S> {
  const url = `${cfg.base}${EVENT_ENDPOINT}`;
  const timers = cfg.timers ?? DEFAULT_TIMERS;
  const fetchFn = cfg.fetch ?? (typeof fetch === "function" ? (u: string, i: RequestInit) => fetch(u, i) : undefined);
  const seen = new Set<string>();
  const hides: (() => void)[] = [];
  let queue: Record<string, unknown>[] = [];
  let queueUi: UiLang | null = null;
  let timer: unknown = null;

  const body = (ui: UiLang, ev: readonly Record<string, unknown>[]): string => JSON.stringify({ v: 1, ui, ev });

  const flush = (): void => {
    if (timer !== null) {
      timers.clear(timer);
      timer = null;
    }
    if (queue.length === 0 || queueUi === null) return;
    if (cfg.allowed !== undefined && !cfg.allowed()) {
      queue = [];
      queueUi = null;
      return;
    }
    const b = body(queueUi, queue);
    queue = [];
    queueUi = null;
    sendBody(url, b, cfg.nav, fetchFn);
  };

  const track = (name: string, props: object): void => {
    if (cfg.allowed !== undefined && !cfg.allowed()) return;
    const p = cleanPath(cfg.path());
    if (p === null) return;
    const ui = cfg.ui();
    const ev = { n: name, p, ...props };
    if (byteLength(body(ui, [ev])) > MAX_BODY_BYTES) return;
    if (queueUi !== null && queueUi !== ui) flush();
    if (queue.length > 0 && byteLength(body(ui, [...queue, ev])) > MAX_BODY_BYTES) flush();
    queue.push(ev);
    queueUi = ui;
    if (queue.length >= MAX_BATCH_EVENTS) flush();
    else if (timer === null) timer = timers.set(flush, cfg.flushMs ?? 30_000);
  };

  if (cfg.win !== undefined) {
    const win = cfg.win;
    const onHide = (): void => {
      for (const fn of hides) {
        try {
          fn();
        } catch {
          // a hook must not stop the flush
        }
      }
      flush();
    };
    win.addEventListener("pagehide", onHide);
    win.addEventListener("visibilitychange", () => {
      if (win.document.visibilityState === "hidden") onHide();
    });
  }

  return {
    track: (name, props) => track(name, props),
    once: (key, name, props) => {
      if (seen.has(key)) return;
      seen.add(key);
      track(name, props);
    },
    flush,
    beforeHide: (fn) => void hides.push(fn),
  };
}

/** A tracker that does nothing (analytics off or refused). */
export function noopTracker<S extends SiteId>(): Tracker<S> {
  return { track: () => undefined, once: () => undefined, flush: () => undefined, beforeHide: () => undefined };
}

// ---------------------------------------------------------------------------------------------
// Pageviews
// ---------------------------------------------------------------------------------------------

/** The parts of `@counterscale/tracker` used here. */
export interface CounterscaleLike {
  init(opts: { siteId: string; reporterUrl: string; reportOnLocalhost?: boolean; autoTrackPageviews?: boolean }): void;
  trackPageview(opts?: { url?: string; referrer?: string }): void;
}

export interface PageviewOptions {
  /** Path (plus UTM query) to report; default: the canonical link, else `location`. */
  readonly url?: string;
  readonly referrer?: string;
}

export interface PageviewConfig<S extends SiteId> {
  readonly base: string;
  readonly site: S;
  /** Sends the `visit` events. */
  readonly tracker: Tracker<S>;
  readonly nav: NavLike;
  readonly doc: CookieDocLike;
  readonly test?: boolean;
  /** This site's `localStorage`, or null; a getter, because reading `window.localStorage` can throw. */
  readonly storage: () => StorageLike | null;
  /**
   * `true` (Library, home): count this page now, and again when it is shown from the back/forward
   * cache (`pageshow` with `persisted`). `false` (Analyze): the app calls `pageview` itself.
   */
  readonly auto: boolean;
  /** For `pageshow`; needed with `auto`. */
  readonly win?: { addEventListener(type: "pageshow", listener: (e: { readonly persisted: boolean }) => void): void };
  readonly now?: () => Date;
  /** Default: `import("@counterscale/tracker")`, its own chunk. */
  readonly load?: () => Promise<CounterscaleLike>;
}

export interface Pageviews {
  pageview(opts?: PageviewOptions): void;
}

const storageOf = (get: () => StorageLike | null): StorageLike | null => {
  try {
    return get();
  } catch {
    return null;
  }
};

/**
 * Starts Counterscale against `${base}/collect`; null when `statsAllowed` is false. Every pageview
 * re-checks the gate (an opt-out on this page stops it), then sends the `visit` event of
 * `recordVisit` (none when storage is unavailable).
 */
export async function startPageviews<S extends SiteId>(cfg: PageviewConfig<S>): Promise<Pageviews | null> {
  const gate = (): boolean => statsAllowed(cfg.nav, cfg.doc, cfg.test === true ? { test: true } : {});
  if (!gate()) return null;
  const cs = await (cfg.load ?? (() => import("@counterscale/tracker")))();
  // Our build flag decides whether to report; the tracker's own localhost check would block e2e.
  cs.init({ siteId: cfg.site, reporterUrl: `${cfg.base}${COLLECT_ENDPOINT}`, reportOnLocalhost: true, autoTrackPageviews: false });
  const now = cfg.now ?? (() => new Date());
  const pageview = (opts?: PageviewOptions): void => {
    if (!gate()) return;
    try {
      cs.trackPageview(opts === undefined ? {} : { ...opts });
    } catch {
      return;
    }
    const flags = recordVisit(storageOf(cfg.storage), now());
    if (flags !== null) cfg.tracker.track("visit" as ClientEventName<S>, visitProps(flags) as PropsOf<ClientEventName<S>>);
  };
  if (cfg.auto) {
    pageview();
    cfg.win?.addEventListener("pageshow", (e) => {
      if (e.persisted) pageview();
    });
  }
  return { pageview };
}
