/**
 * Browser side of the home site's analytics (`@emunas/analytics/client`): one pageview per page
 * (Counterscale, with the `visit` event of the last-visit flags) and an `outbound` event when a link
 * to another host is followed. PDF downloads are counted by the Worker (worker/index.ts), not here.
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

/** Sends `outbound` for a followed link to another http(s) host. */
function trackOutbound(doc: Document, loc: Location, tracker: Tracker<"home">): void {
  doc.addEventListener("click", (e) => {
    if (e.button !== 0) return;
    const target = e.target;
    const a = target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
    if (a === null) return;
    if ((a.protocol === "https:" || a.protocol === "http:") && a.hostname !== loc.hostname && a.hostname !== "") {
      tracker.track("outbound", { host: a.hostname.toLowerCase() });
    }
  });
}

export function startHomeStats(doc: Document, win: Window): void {
  if (__EMUNAS_STATS_BASE__ === null) return;
  const base = __EMUNAS_STATS_BASE__;
  const test = __EMUNAS_STATS_TEST__;
  if (test && (win as Window & { __emunasStatsTest?: unknown }).__emunasStatsTest !== true) return;
  const nav = win.navigator;
  if (!statsAllowed(nav, doc, { test })) return;
  const loc = win.location;
  const tracker = createTracker<"home">({
    base,
    site: "home",
    ui: () => pageLang(doc, loc),
    path: () => loc.pathname,
    nav,
    win,
    allowed: () => statsAllowed(nav, doc, { test }),
  });
  trackOutbound(doc, loc, tracker);
  void startPageviews<"home">({
    base,
    site: "home",
    tracker,
    nav,
    doc,
    test,
    storage: () => win.localStorage,
    auto: true,
    win,
  }).catch(() => undefined);
}
