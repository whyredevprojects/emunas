/**
 * Library's analytics glue (cs-plan 00-decisions D4, D6, D7; the contract is @emunas/analytics).
 *
 * Every caller guards its call with `__EMUNAS_STATS_BASE__ !== null`, so a build without analytics
 * (every build but a deploy or stats test build) contains none of this module. The module itself
 * has no top-level side effects.
 *
 * - `startLibraryStats` (Base layout, root chooser, 404): one tracker per page, only when
 *   `statsAllowed` (GPC, Do Not Track, the opt-out cookie, robots; in a test build only on pages
 *   that set `window.__emunasStatsTest`). After `load` it starts the Counterscale pageview (in its
 *   own chunk), which sends the `visit` event with it. One delegated click listener counts the
 *   edition switch (`ui_switch`), links to other sites (`outbound`, the host only) and the
 *   report-an-error mail link (`feedback`).
 * - `withStats`: the page's tracker for the other scripts (search, listening), now or once it
 *   starts; never when analytics is refused.
 *
 * Nothing sent names a reader, a search text or any text of a page: event props are enums, ids,
 * hosts and numbers (the schema has no free-text field).
 */
import { UI_LANGS, isUiLang, type UiLang } from "@emunas/i18n";
import { createTracker, startPageviews, statsAllowed, type Tracker } from "@emunas/analytics/client";

export type LibraryTracker = Tracker<"library">;

let tracker: LibraryTracker | null = null;
let refused = false;
const waiting: ((t: LibraryTracker) => void)[] = [];

/** Runs `fn` with the page's tracker, now or once analytics starts (never when it is refused). */
export function withStats(fn: (t: LibraryTracker) => void): void {
  if (tracker) fn(tracker);
  else if (!refused) waiting.push(fn);
}

/** The interface language of a page: its `<html lang>`. */
export function pageUi(doc: Pick<Document, "documentElement">): UiLang {
  const lang = doc.documentElement.lang;
  return isUiLang(lang) ? lang : UI_LANGS[0];
}

/** What a click on a link counts as, or null (see module doc). */
export type LinkEvent =
  | { readonly n: "ui_switch"; readonly to: UiLang; readonly at: "header" | "footer" }
  | { readonly n: "outbound"; readonly host: string }
  | { readonly n: "feedback" };

/**
 * Classifies a clicked link. Recording links (downloads and times, which open the media file without
 * script) are not outbound: the listening stats count them as downloads and time links.
 */
export function linkEvent(a: HTMLAnchorElement, pageHost: string): LinkEvent | null {
  if (a.matches("a[data-edition-switch]")) {
    const to = a.hreflang;
    if (!isUiLang(to)) return null;
    return { n: "ui_switch", to, at: a.closest(".site-footer") ? "footer" : "header" };
  }
  if (a.protocol === "mailto:") return a.closest(".report-error") ? { n: "feedback" } : null;
  if (a.protocol !== "https:" && a.protocol !== "http:") return null;
  if (a.host === pageHost || a.matches("a.download, a.time, a[data-rec]")) return null;
  return { n: "outbound", host: a.hostname.toLowerCase() };
}

export function startLibraryStats(doc: Document, win: Window): void {
  const base = __EMUNAS_STATS_BASE__;
  if (base === null || tracker) return;
  const test = __EMUNAS_STATS_TEST__;
  const nav = win.navigator;
  if ((test && (win as { __emunasStatsTest?: unknown }).__emunasStatsTest !== true) || !statsAllowed(nav, doc, { test })) {
    refused = true;
    waiting.length = 0;
    return;
  }
  const t = createTracker({
    base,
    site: "library",
    ui: () => pageUi(doc),
    path: () => win.location.pathname,
    nav,
    win,
    allowed: () => statsAllowed(nav, doc, { test }),
  });
  tracker = t;
  for (const fn of waiting.splice(0)) fn(t);

  const pageviews = (): void =>
    void startPageviews({ base, site: "library", tracker: t, nav, doc, test, storage: () => win.localStorage, auto: true, win });
  if (doc.readyState === "complete") pageviews();
  else win.addEventListener("load", pageviews, { once: true });

  doc.addEventListener("click", (e) => {
    if (e.button !== 0) return;
    const a = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
    const ev = a ? linkEvent(a, win.location.host) : null;
    if (ev?.n === "ui_switch") t.track("ui_switch", { from: pageUi(doc), to: ev.to, at: ev.at });
    else if (ev?.n === "outbound") t.track("outbound", { host: ev.host });
    else if (ev?.n === "feedback") t.track("feedback", { via: "mail" });
  });
}
