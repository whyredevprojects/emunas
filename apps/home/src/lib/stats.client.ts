/**
 * Browser side of the home site's analytics (`@emunas/analytics/client`): one pageview per page
 * (Counterscale, with the `visit` event of the last-visit flags) and an `outbound` event when a link
 * to another host is followed or a form to another host is submitted (the search field: the host
 * only, never the query). PDF downloads are counted by the Worker (worker/index.ts), not here.
 * `withStats` hands the page's tracker to the listening statistics of "This week" (listen-stats.ts).
 *
 * Nothing runs in a build without analytics (`__EMUNAS_STATS_BASE__` null: the module is
 * tree-shaken), or when `statsAllowed` says no (Global Privacy Control, Do Not Track, the opt-out
 * cookie of the Privacy page, robots). In a stats test build (`__EMUNAS_STATS_TEST__`) the page
 * counts only when it set `window.__emunasStatsTest` (e2e).
 */
import { isUiLang, type UiLang } from "@emunas/i18n";
import { createTracker, startPageviews, statsAllowed, type Tracker } from "@emunas/analytics/client";
import { HOME_DEFAULT_LANG, homeLangOf } from "@emunas/links";

/** The page language: `<html lang>`, else the path's language. */
function pageLang(doc: Document, loc: Location): UiLang {
  const lang = doc.documentElement.lang;
  return isUiLang(lang) ? lang : loc.pathname.startsWith("/") ? homeLangOf(loc.pathname) : HOME_DEFAULT_LANG;
}

export type HomeTracker = Tracker<"home">;

let tracker: HomeTracker | null = null;
let refused = false;
const waiting: ((t: HomeTracker) => void)[] = [];

/** Runs `fn` with the page's tracker, now or once analytics starts (never when it is refused). */
export function withStats(fn: (t: HomeTracker) => void): void {
  if (tracker) fn(tracker);
  else if (!refused) waiting.push(fn);
}

/** The host of an http(s) URL other than the page's, lowercased, or null. */
export function outboundHost(url: URL | HTMLAnchorElement, pageHost: string): string | null {
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.hostname === "" || url.hostname === pageHost) return null;
  return url.hostname.toLowerCase();
}

/** Sends `outbound` for a followed link, or a submitted form, to another http(s) host. */
function trackOutbound(doc: Document, loc: Location, t: HomeTracker): void {
  doc.addEventListener("click", (e) => {
    if (e.button !== 0) return;
    const target = e.target;
    const a = target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
    if (a === null) return;
    const host = outboundHost(a, loc.hostname);
    if (host !== null) t.track("outbound", { host });
  });
  doc.addEventListener("submit", (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    let action: URL;
    try {
      action = new URL(form.action, loc.href);
    } catch {
      return;
    }
    // the host only: the query (`q`) is never read
    const host = outboundHost(action, loc.hostname);
    if (host !== null) t.track("outbound", { host });
  });
}

export function startHomeStats(doc: Document, win: Window): void {
  if (__EMUNAS_STATS_BASE__ === null || tracker) return;
  const base = __EMUNAS_STATS_BASE__;
  const test = __EMUNAS_STATS_TEST__;
  const nav = win.navigator;
  if ((test && (win as Window & { __emunasStatsTest?: unknown }).__emunasStatsTest !== true) || !statsAllowed(nav, doc, { test })) {
    refused = true;
    waiting.length = 0;
    return;
  }
  const loc = win.location;
  const t = createTracker<"home">({
    base,
    site: "home",
    ui: () => pageLang(doc, loc),
    path: () => loc.pathname,
    nav,
    win,
    allowed: () => statsAllowed(nav, doc, { test }),
  });
  tracker = t;
  for (const fn of waiting.splice(0)) fn(t);
  trackOutbound(doc, loc, t);
  void startPageviews<"home">({
    base,
    site: "home",
    tracker: t,
    nav,
    doc,
    test,
    storage: () => win.localStorage,
    auto: true,
    win,
  }).catch(() => undefined);
}
