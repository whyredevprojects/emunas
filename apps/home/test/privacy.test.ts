/**
 * The Privacy page's opt-out control (src/lib/privacy.client.ts), without a DOM: the state logic,
 * and the wiring against small fakes of the button, the status line and `document.cookie`.
 */
import { describe, expect, it } from "vitest";
import { OPT_OUT_COOKIE } from "@emunas/analytics";
import { STATUS_KEY, optOutControl, optOutStatus, sendsSignal } from "../src/lib/privacy.client.ts";

describe("optOutStatus", () => {
  it("is counted, off, or off because of a browser signal", () => {
    expect(optOutStatus(false, false, null)).toBe("counted");
    expect(optOutStatus(true, false, null)).toBe("off");
    expect(optOutStatus(false, true, null)).toBe("signal");
    expect(optOutStatus(true, true, null)).toBe("off");
  });
  it("is blocked when the cookie does not follow the reader's choice", () => {
    expect(optOutStatus(false, false, true)).toBe("blocked");
    expect(optOutStatus(true, false, false)).toBe("blocked");
    expect(optOutStatus(true, false, true)).toBe("off");
    expect(optOutStatus(false, false, false)).toBe("counted");
  });
});

describe("sendsSignal", () => {
  it("is true for Global Privacy Control or Do Not Track", () => {
    expect(sendsSignal({ globalPrivacyControl: true })).toBe(true);
    expect(sendsSignal({ doNotTrack: "1" })).toBe(true);
    expect(sendsSignal({ doNotTrack: "0", globalPrivacyControl: false })).toBe(false);
    expect(sendsSignal({})).toBe(false);
  });
});

/** A cookie jar that behaves like `document.cookie` for one name (or refuses every write). */
function jar(blocked = false) {
  let value = "";
  return {
    get cookie() {
      return value;
    },
    set cookie(v: string) {
      if (blocked) return;
      const [pair = ""] = v.split(";");
      value = /Max-Age=0/.test(v) ? "" : pair.trim();
    },
  };
}

function control(opts: { blocked?: boolean; nav?: { globalPrivacyControl?: boolean; doNotTrack?: string } } = {}) {
  const attrs = new Map<string, string>();
  const listeners: (() => void)[] = [];
  const button = {
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    addEventListener: (_: string, fn: () => void) => void listeners.push(fn),
  };
  const status = { textContent: "" };
  const messages = Object.fromEntries(Object.values(STATUS_KEY).map((k) => [k, k]));
  const root = {
    hidden: true,
    dataset: { messages: JSON.stringify(messages) },
    querySelector: (sel: string) => (sel.startsWith("button") ? button : status),
  };
  const doc = jar(opts.blocked === true);
  const stored = new Map<string, string>([["emunas:lv", "2026-12-01"]]);
  const localStorage = {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  };
  const win = { location: { hostname: "emunas.com", protocol: "https:" }, navigator: { userAgent: "x", ...opts.nav }, localStorage };
  optOutControl(root as unknown as HTMLElement, doc, win as unknown as Window);
  return { root, attrs, status, doc, stored, click: () => listeners.forEach((fn) => fn()) };
}

describe("optOutControl", () => {
  it("shows the control with the current state, and toggles the shared cookie", () => {
    const c = control();
    expect(c.root.hidden).toBe(false);
    expect(c.attrs.get("aria-pressed")).toBe("false");
    expect(c.status.textContent).toBe("optOut.statusCounted");
    c.click();
    expect(c.doc.cookie).toBe(`${OPT_OUT_COOKIE}=1`);
    expect(c.attrs.get("aria-pressed")).toBe("true");
    expect(c.status.textContent).toBe("optOut.statusOff");
    expect(c.stored.has("emunas:lv")).toBe(false);
    c.click();
    expect(c.doc.cookie).toBe("");
    expect(c.attrs.get("aria-pressed")).toBe("false");
    expect(c.status.textContent).toBe("optOut.statusCounted");
  });

  it("says why nothing is counted when the browser sends GPC or DNT", () => {
    expect(control({ nav: { globalPrivacyControl: true } }).status.textContent).toBe("optOut.statusSignal");
    expect(control({ nav: { doNotTrack: "1" } }).status.textContent).toBe("optOut.statusSignal");
  });

  it("says so when the browser refuses the cookie", () => {
    const c = control({ blocked: true });
    c.click();
    expect(c.attrs.get("aria-pressed")).toBe("false");
    expect(c.status.textContent).toBe("optOut.blocked");
  });
});
