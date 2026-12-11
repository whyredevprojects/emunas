// @vitest-environment jsdom
/**
 * The runtime against a DOM, with the Counterscale tracker and `fetch` replaced: the gate, pageviews
 * with an explicit URL (never the canonical link, which names the Library), a `visit` event per
 * pageview, events batched to `/_e/event` with the path they were recorded on, and no query text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cs = vi.hoisted(() => ({ init: vi.fn(), trackPageview: vi.fn() }));
vi.mock("@counterscale/tracker", () => cs);

import { startRuntime, type RuntimeConfig } from "../analytics-runtime.ts";

type Sent = { url: string; body: { v: number; ui: string; ev: Record<string, unknown>[] } };
let sent: Sent[];

function config(patch: Partial<RuntimeConfig> = {}): RuntimeConfig {
  return { base: "/_e", test: true, engine: () => null, onAudioVersionChosen: () => () => {}, beforeHide: () => {}, ...patch };
}

function setNav(props: Record<string, unknown>) {
  for (const [k, v] of Object.entries(props)) Object.defineProperty(navigator, k, { value: v, configurable: true });
}

function hide() {
  window.dispatchEvent(new Event("pagehide"));
}

beforeEach(() => {
  sent = [];
  cs.init.mockClear();
  cs.trackPageview.mockClear();
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)) });
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  setNav({ globalPrivacyControl: undefined, doNotTrack: null, webdriver: true });
  document.cookie = "emunas_noanalytics=; Max-Age=0; Path=/";
  localStorage.clear();
  history.replaceState(null, "", "/en/");
  document.head.innerHTML = '<link rel="canonical" href="https://library.example.org/en/">';
});

afterEach(() => vi.unstubAllGlobals());

describe("startRuntime", () => {
  it("passes the URL explicitly; later pageviews name this site as the referrer; one visit event each", async () => {
    const rt = (await startRuntime(config()))!;
    expect(cs.init).toHaveBeenCalledWith({ siteId: "analyze", reporterUrl: "/_e/collect", reportOnLocalhost: true, autoTrackPageviews: false });
    rt.run({ k: "pv", url: "/en/?utm_source=mail", first: true });
    history.pushState(null, "", "/en/s/yi-tanya-1-01");
    rt.run({ k: "pv", url: "/en/s/yi-tanya-1-01", first: false });
    expect(cs.trackPageview.mock.calls).toEqual([
      [{ url: "/en/?utm_source=mail" }],
      [{ url: "/en/s/yi-tanya-1-01", referrer: `${location.origin}/` }],
    ]);
    hide();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("/_e/event");
    const visits = sent[0]!.body.ev;
    expect(visits.map((e) => [e["n"], e["p"], e["since"]])).toEqual([
      ["visit", "/en/", "first"],
      ["visit", "/en/s/yi-tanya-1-01", "today"],
    ]);
  });

  it("sends an event with the path it was recorded on and the interface language of that path", async () => {
    const rt = (await startRuntime(config()))!;
    rt.run({ k: "ev", name: "room_tab", props: { tab: "sources" }, path: "/yi/s/x" });
    rt.run({ k: "ev", name: "search", props: { results: "2-5", qlen: "6-12", zero: false, mode: "api", filters: 0, script: "latin" }, path: "/yi/search" });
    hide();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body.ui).toBe("yi");
    expect(sent[0]!.body.ev).toEqual([
      { n: "room_tab", p: "/yi/s/x", tab: "sources" },
      { n: "search", p: "/yi/search", results: "2-5", qlen: "6-12", zero: false, mode: "api", filters: 0, script: "latin" },
    ]);
  });

  it("sends a once-event once", async () => {
    const rt = (await startRuntime(config()))!;
    for (let i = 0; i < 3; i++) rt.run({ k: "ev", name: "transcript_back", props: {}, path: "/en/s/x", once: "k" });
    hide();
    expect(sent[0]!.body.ev).toHaveLength(1);
  });

  it.each([
    ["Global Privacy Control", () => setNav({ globalPrivacyControl: true })],
    ["Do Not Track", () => setNav({ doNotTrack: "1" })],
    ["the opt-out cookie", () => void (document.cookie = "emunas_noanalytics=1; Path=/")],
  ])("refuses with %s: null, and nothing is loaded or sent", async (_, arrange) => {
    arrange();
    expect(await startRuntime(config())).toBeNull();
    expect(cs.init).not.toHaveBeenCalled();
    hide();
    expect(sent).toEqual([]);
    expect(localStorage.length).toBe(0);
  });

  it("refuses a webdriver outside a test build", async () => {
    expect(await startRuntime(config({ test: false }))).toBeNull();
  });

  it("reports explicit audio-version choices and flushes pending events before hiding", async () => {
    let chosen: ((v: "original" | "cleaned") => void) | null = null;
    const pending = vi.fn();
    await startRuntime(
      config({
        onAudioVersionChosen: (fn) => {
          chosen = fn;
          return () => {};
        },
        beforeHide: pending,
      }),
    );
    chosen!("cleaned");
    hide();
    expect(pending).toHaveBeenCalled();
    expect(sent[0]!.body.ev).toEqual([{ n: "audio_version", p: "/en/", to: "c" }]);
  });
});
