/**
 * Browser side of the Privacy page's opt-out control (pages/[...lang]/privacy.astro). The control
 * is rendered `hidden` and shown here, so there is no dead button without script (the page has a
 * `<noscript>` line instead).
 *
 * The button is a toggle (`aria-pressed`): pressed means "Don't count my visits" is on, i.e. the
 * shared opt-out cookie of `@emunas/analytics` is set (on the apex, so it covers all three sites).
 * Its label stays the same; the status line next to it (`role="status"`) says what is true now:
 * counted, not counted (opted out), not counted because the browser sends Do Not Track or Global
 * Privacy Control, or that the browser refused the cookie.
 *
 * The state logic is pure (`optOutStatus`) and tested without a DOM.
 */
import { clearOptOut, readOptOut, setOptOut, type CookieDocLike, type NavLike } from "@emunas/analytics/client";
import type { SiteStatsKey } from "@emunas/i18n";

export const OPT_OUT_SELECTOR = "[data-opt-out]";

export type OptOutStatus = "counted" | "off" | "signal" | "blocked";

/** The status-line message of each state. */
export const STATUS_KEY: Readonly<Record<OptOutStatus, SiteStatsKey>> = {
  counted: "optOut.statusCounted",
  off: "optOut.statusOff",
  signal: "optOut.statusSignal",
  blocked: "optOut.blocked",
};

/** True when the browser sends Global Privacy Control or Do Not Track. */
export function sendsSignal(nav: Pick<NavLike, "globalPrivacyControl" | "doNotTrack">): boolean {
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1";
}

/**
 * The state to show. `wanted` is what the reader last asked for on this page (null before any
 * click): when the cookie does not say the same afterwards, the browser blocked it.
 */
export function optOutStatus(optedOut: boolean, signal: boolean, wanted: boolean | null): OptOutStatus {
  if (wanted !== null && wanted !== optedOut) return "blocked";
  if (optedOut) return "off";
  return signal ? "signal" : "counted";
}

interface Messages {
  readonly [key: string]: string | undefined;
}

/** Wires the control inside `root` (a `[data-opt-out]` element with the button and status line). */
export function optOutControl(
  root: HTMLElement,
  doc: CookieDocLike,
  win: Pick<Window, "location" | "navigator"> & { readonly localStorage?: Storage },
): void {
  const button = root.querySelector<HTMLButtonElement>("button[aria-pressed]");
  const status = root.querySelector<HTMLElement>("[role='status']");
  if (button === null || status === null) return;
  const messages = JSON.parse(root.dataset["messages"] ?? "{}") as Messages;
  const storage = (): Storage | null => {
    try {
      return win.localStorage ?? null;
    } catch {
      return null;
    }
  };
  const render = (wanted: boolean | null): void => {
    const off = readOptOut(doc);
    button.setAttribute("aria-pressed", String(off));
    status.textContent = messages[STATUS_KEY[optOutStatus(off, sendsSignal(win.navigator), wanted)]] ?? "";
  };
  button.addEventListener("click", () => {
    const want = !readOptOut(doc);
    if (want) setOptOut(doc, win.location, storage());
    else clearOptOut(doc, win.location, storage());
    render(want);
  });
  render(null);
  root.hidden = false;
}

export function startPrivacyPage(doc: Document, win: Window): void {
  const root = doc.querySelector<HTMLElement>(OPT_OUT_SELECTOR);
  if (root !== null) optOutControl(root, doc, win);
}
