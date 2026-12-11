import { describe, expect, it } from "vitest";
import {
  clearOptOut,
  createTracker,
  optOutCookie,
  readOptOut,
  setOptOut,
  startPageviews,
  statsAllowed,
  type CounterscaleLike,
  type NavLike,
  type StorageLike,
  type TimerLike,
} from "../src/client.ts";
import { MAX_BATCH_EVENTS, MAX_BODY_BYTES, VISIT_KEY } from "../src/events.ts";
import { parseBatch } from "../src/validate.ts";

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const HEADLESS = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0 Safari/537.36";
const OPTED = { cookie: "emunas_theme=dark; emunas_noanalytics=1" };
const NONE = { cookie: "emunas_theme=dark" };

describe("statsAllowed", () => {
  const nav = (extra: Partial<NavLike> = {}): NavLike => ({ userAgent: UA, ...extra });
  it.each<[string, NavLike, { cookie: string }, boolean, boolean]>([
    // label, navigator, document, allowed, allowed in a test build
    ["a normal browser", nav(), NONE, true, true],
    ["Global Privacy Control", nav({ globalPrivacyControl: true }), NONE, false, false],
    ["GPC false", nav({ globalPrivacyControl: false }), NONE, true, true],
    ["Do Not Track", nav({ doNotTrack: "1" }), NONE, false, false],
    ["DNT unset", nav({ doNotTrack: "unspecified" }), NONE, true, true],
    ["the opt-out cookie", nav(), OPTED, false, false],
    ["webdriver", nav({ webdriver: true }), NONE, false, true],
    ["HeadlessChrome", nav({ userAgent: HEADLESS }), NONE, false, true],
    ["Lighthouse", nav({ userAgent: `${UA} Chrome-Lighthouse` }), NONE, false, true],
    ["a crawler", nav({ userAgent: "Googlebot/2.1" }), NONE, false, true],
    ["webdriver with GPC", nav({ webdriver: true, globalPrivacyControl: true }), NONE, false, false],
    ["headless with opt-out", nav({ userAgent: HEADLESS }), OPTED, false, false],
  ])("%s", (_label, n, doc, allowed, inTest) => {
    expect(statsAllowed(n, doc)).toBe(allowed);
    expect(statsAllowed(n, doc, { test: true })).toBe(inTest);
  });
  it("treats an unreadable cookie as not opted out", () => {
    const doc = {
      get cookie(): string {
        throw new Error("blocked");
      },
      set cookie(_v: string) {},
    };
    expect(statsAllowed(nav(), doc)).toBe(true);
  });
});

class MemStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => void this.map.set(k, v);
  removeItem = (k: string) => void this.map.delete(k);
}

describe("opt-out cookie", () => {
  const prod = { hostname: "library.emunas.com", protocol: "https:" };
  it("is shared on the apex in production", () => {
    expect(optOutCookie(true, prod)).toBe("emunas_noanalytics=1; Path=/; Max-Age=31536000; SameSite=Lax; Domain=emunas.com; Secure");
    expect(optOutCookie(true, { hostname: "emunas.com", protocol: "https:" })).toContain("Domain=emunas.com");
    expect(optOutCookie(false, prod)).toBe("emunas_noanalytics=; Path=/; Max-Age=0; SameSite=Lax; Domain=emunas.com; Secure");
  });
  it("is host-only elsewhere, Secure only on https", () => {
    expect(optOutCookie(true, { hostname: "emunas-quiet.acct.workers.dev", protocol: "https:" })).not.toContain("Domain=");
    expect(optOutCookie(true, { hostname: "localhost", protocol: "http:" })).toBe("emunas_noanalytics=1; Path=/; Max-Age=31536000; SameSite=Lax");
    expect(optOutCookie(true, { hostname: "notemunas.com", protocol: "https:" })).not.toContain("Domain=");
  });
  it("reads the cookie", () => {
    expect(readOptOut(OPTED)).toBe(true);
    expect(readOptOut(NONE)).toBe(false);
    expect(readOptOut({ cookie: "emunas_noanalytics=0" })).toBe(false);
    expect(readOptOut({ cookie: "xemunas_noanalytics=1" })).toBe(false);
  });
  it("set and clear write the cookie and forget the last-visit date", () => {
    const doc = { cookie: "" };
    const s = new MemStorage();
    s.setItem(VISIT_KEY, "2026-12-01");
    expect(setOptOut(doc, prod, s)).toBe(true);
    expect(doc.cookie).toBe(optOutCookie(true, prod));
    expect(s.map.has(VISIT_KEY)).toBe(false);
    s.setItem(VISIT_KEY, "2026-12-01");
    expect(clearOptOut(doc, prod, s)).toBe(true);
    expect(doc.cookie).toBe(optOutCookie(false, prod));
    expect(s.map.has(VISIT_KEY)).toBe(false);
  });
  it("reports blocked cookies", () => {
    const doc = {
      get cookie() {
        return "";
      },
      set cookie(_v: string) {
        throw new Error("blocked");
      },
    };
    expect(setOptOut(doc, prod)).toBe(false);
  });
});

interface Sent {
  url: string;
  body: string;
  init?: RequestInit;
  via: "fetch" | "beacon";
}

function harness(opts: { fetch?: "ok" | "throw" | "reject" | "none"; beacon?: boolean } = {}) {
  const sent: Sent[] = [];
  const listeners = new Map<string, (() => void)[]>();
  const win = {
    document: { visibilityState: "visible" },
    addEventListener: (t: string, l: () => void) => void listeners.set(t, [...(listeners.get(t) ?? []), l]),
  };
  const fire = (t: string) => listeners.get(t)?.forEach((l) => l());
  const pending: (() => void)[] = [];
  const timers: TimerLike = {
    set: (fn) => {
      pending.push(fn);
      return pending.length;
    },
    clear: (h) => {
      pending[(h as number) - 1] = () => undefined;
    },
  };
  const nav: NavLike = {
    userAgent: UA,
    ...(opts.beacon === false
      ? {}
      : {
          sendBeacon: (url: string, data?: string) => {
            sent.push({ url, body: data ?? "", via: "beacon" });
            return true;
          },
        }),
  };
  const mode = opts.fetch ?? "ok";
  let ui: "en" | "yi" | "he" = "en";
  let path = "/en/shiur/abc/";
  const tracker = createTracker({
    base: "/_e",
    site: "library",
    ui: () => ui,
    path: () => path,
    nav,
    win,
    timers,
    ...(mode === "none"
      ? { fetch: undefined as never }
      : {
          fetch: (url: string, init: RequestInit) => {
            if (mode === "throw") throw new Error("no fetch");
            if (mode === "reject") return Promise.reject(new TypeError("quota"));
            sent.push({ url, body: String(init.body), init, via: "fetch" });
            return Promise.resolve();
          },
        }),
  });
  return {
    tracker,
    sent,
    fire,
    win,
    runTimers: () => pending.splice(0).forEach((f) => f()),
    setUi: (l: typeof ui) => void (ui = l),
    setPath: (p: string) => void (path = p),
  };
}

const ev = (b: Sent) => (JSON.parse(b.body) as { ev: { n: string }[] }).ev;

describe("createTracker", () => {
  it("checks the gate again: nothing is tracked or flushed once it closes, and the queue is dropped", () => {
    const sent: string[] = [];
    let open = true;
    const t = createTracker({
      base: "/_e",
      site: "library",
      ui: () => "en",
      path: () => "/en/",
      nav: { userAgent: UA },
      fetch: (_u, i) => (sent.push(String(i.body)), Promise.resolve()),
      allowed: () => open,
    });
    t.track("transcript_open", {});
    open = false;
    t.flush();
    t.track("audio_version", { to: "c" });
    open = true;
    t.flush();
    expect(sent).toEqual([]);
  });
  it("batches to `${base}/event` with fetch: keepalive, no credentials, no-cors, text/plain", () => {
    const h = harness();
    h.tracker.track("audio_version", { to: "c" });
    h.tracker.track("timelink", { from: "notes" });
    expect(h.sent).toEqual([]);
    h.tracker.flush();
    expect(h.sent).toHaveLength(1);
    const s = h.sent[0]!;
    expect(s.url).toBe("/_e/event");
    expect(s.init).toMatchObject({ method: "POST", keepalive: true, credentials: "omit", mode: "no-cors" });
    expect(s.init?.headers).toEqual({ "content-type": "text/plain;charset=UTF-8" });
    expect(JSON.parse(s.body)).toEqual({
      v: 1,
      ui: "en",
      ev: [
        { n: "audio_version", p: "/en/shiur/abc/", to: "c" },
        { n: "timelink", p: "/en/shiur/abc/", from: "notes" },
      ],
    });
    expect(parseBatch("library", s.body)?.ev).toHaveLength(2);
  });
  it("uses an origin base under the direct transport", () => {
    const sent: string[] = [];
    const t = createTracker({
      base: "https://e.emunas.com",
      site: "library",
      ui: () => "en",
      path: () => "/",
      nav: { userAgent: UA },
      fetch: (u) => (sent.push(u), Promise.resolve()),
    });
    t.track("transcript_open", {});
    t.flush();
    expect(sent).toEqual(["https://e.emunas.com/event"]);
  });
  it("flushes at 20 events", () => {
    const h = harness();
    for (let i = 0; i < MAX_BATCH_EVENTS; i++) h.tracker.track("audio_version", { to: "o" });
    expect(h.sent).toHaveLength(1);
    expect(ev(h.sent[0]!)).toHaveLength(MAX_BATCH_EVENTS);
  });
  it("flushes on the timer", () => {
    const h = harness();
    h.tracker.track("audio_version", { to: "o" });
    h.runTimers();
    expect(h.sent).toHaveLength(1);
  });
  it("flushes on pagehide and when hidden, running the hooks first", () => {
    const h = harness();
    let n = 0;
    h.tracker.beforeHide(() => {
      n++;
      h.tracker.track("listen", { id: "abc", sec: 30 });
    });
    h.fire("pagehide");
    expect(n).toBe(1);
    expect(ev(h.sent[0]!).map((e) => e.n)).toEqual(["listen"]);
    h.fire("visibilitychange");
    expect(h.sent).toHaveLength(1); // still visible
    h.win.document.visibilityState = "hidden";
    h.fire("visibilitychange");
    expect(h.sent).toHaveLength(2);
  });
  it("starts a new batch when the UI language changes", () => {
    const h = harness();
    h.tracker.track("audio_version", { to: "o" });
    h.setUi("he");
    h.tracker.track("audio_version", { to: "c" });
    h.tracker.flush();
    expect(h.sent.map((s) => (JSON.parse(s.body) as { ui: string }).ui)).toEqual(["en", "he"]);
  });
  it("cuts the query and hash from the path, and drops an unsafe path", () => {
    const h = harness();
    h.setPath("/en/search/?q=private#x");
    h.tracker.track("transcript_open", {});
    h.setPath("not a path");
    h.tracker.track("transcript_open", {});
    h.tracker.flush();
    expect(ev(h.sent[0]!)).toEqual([{ n: "transcript_open", p: "/en/search/" }]);
    expect(h.sent[0]!.body).not.toContain("private");
  });
  it("once sends at most once per key", () => {
    const h = harness();
    h.tracker.once("play:abc", "play_start", { id: "abc", version: "o", resume: false });
    h.tracker.once("play:abc", "play_start", { id: "abc", version: "o", resume: false });
    h.tracker.flush();
    expect(ev(h.sent[0]!)).toHaveLength(1);
  });
  it("keeps every body within the limit", () => {
    const h = harness();
    h.setPath(`/${"a".repeat(199)}`);
    for (let i = 0; i < 19; i++) h.tracker.track("search", { results: "0", qlen: "13+", zero: true, mode: "fallback", filters: 20, script: "mixed" });
    h.tracker.flush();
    expect(h.sent.length).toBeGreaterThan(1);
    for (const s of h.sent) expect(new TextEncoder().encode(s.body).byteLength).toBeLessThanOrEqual(MAX_BODY_BYTES);
    expect(h.sent.flatMap(ev)).toHaveLength(19);
  });
  it("falls back to sendBeacon when fetch throws, rejects or is missing", async () => {
    for (const mode of ["throw", "reject", "none"] as const) {
      const h = harness({ fetch: mode });
      h.tracker.track("audio_version", { to: "o" });
      h.tracker.flush();
      await Promise.resolve();
      await Promise.resolve();
      expect(h.sent.map((s) => s.via), mode).toEqual(["beacon"]);
      expect(h.sent[0]!.url).toBe("/_e/event");
    }
  });
  it("gives up quietly when neither works", () => {
    const h = harness({ fetch: "throw", beacon: false });
    h.tracker.track("audio_version", { to: "o" });
    expect(() => h.tracker.flush()).not.toThrow();
  });
});

describe("startPageviews", () => {
  function setup(opts: { nav?: Partial<NavLike>; cookie?: string; storage?: StorageLike | null; auto?: boolean; test?: boolean } = {}) {
    const calls: { init: unknown[]; views: unknown[] } = { init: [], views: [] };
    const cs: CounterscaleLike = { init: (o) => void calls.init.push(o), trackPageview: (o) => void calls.views.push(o) };
    const tracked: { n: string; props: unknown }[] = [];
    const tracker = {
      track: (n: string, props: unknown) => void tracked.push({ n, props }),
      once: () => undefined,
      flush: () => undefined,
      beforeHide: () => undefined,
    };
    const shows: ((e: { persisted: boolean }) => void)[] = [];
    const doc = { cookie: opts.cookie ?? "" };
    const storage = opts.storage === undefined ? new MemStorage() : opts.storage;
    let reads = 0;
    const start = () =>
      startPageviews({
        base: "/_e",
        site: "library",
        tracker,
        nav: { userAgent: UA, ...opts.nav },
        doc,
        ...(opts.test === undefined ? {} : { test: opts.test }),
        storage: () => {
          reads++;
          return storage;
        },
        auto: opts.auto ?? true,
        win: { addEventListener: (_t, l) => void shows.push(l) },
        now: () => new Date("2026-12-11T10:00:00Z"),
        load: () => Promise.resolve(cs),
      });
    return { calls, tracked, shows, doc, storage, start, reads: () => reads };
  }

  it("inits Counterscale against /_e/collect without its own auto tracking", async () => {
    const s = setup();
    expect(await s.start()).not.toBeNull();
    expect(s.calls.init).toEqual([{ siteId: "library", reporterUrl: "/_e/collect", reportOnLocalhost: true, autoTrackPageviews: false }]);
    expect(s.calls.views).toHaveLength(1);
  });
  it("sends a visit row with each pageview, and stores the date", async () => {
    const s = setup();
    const pv = (await s.start())!;
    expect(s.tracked).toEqual([{ n: "visit", props: { d: true, w: true, m: true, since: "first" } }]);
    pv.pageview({ url: "/en/explore" });
    expect(s.calls.views.at(-1)).toEqual({ url: "/en/explore" });
    expect(s.tracked.at(-1)).toEqual({ n: "visit", props: { d: false, w: false, m: false, since: "today" } });
    expect((s.storage as MemStorage).map.get(VISIT_KEY)).toBe("2026-12-11");
  });
  it("re-tracks a page restored from the back/forward cache", async () => {
    const s = setup();
    await s.start();
    s.shows.forEach((l) => l({ persisted: false }));
    expect(s.calls.views).toHaveLength(1);
    s.shows.forEach((l) => l({ persisted: true }));
    expect(s.calls.views).toHaveLength(2);
  });
  it("does not count automatically when auto is off", async () => {
    const s = setup({ auto: false });
    await s.start();
    expect(s.calls.views).toEqual([]);
  });
  it("storage unavailable: the pageview still counts, with no visit row", async () => {
    for (const storage of [null, { getItem: () => { throw new Error("x"); }, setItem: () => undefined, removeItem: () => undefined }]) {
      const s = setup({ storage });
      await s.start();
      expect(s.calls.views).toHaveLength(1);
      expect(s.tracked).toEqual([]);
    }
  });
  it.each<[string, Parameters<typeof setup>[0]]>([
    ["GPC", { nav: { globalPrivacyControl: true } }],
    ["DNT", { nav: { doNotTrack: "1" } }],
    ["opt-out", { cookie: "emunas_noanalytics=1" }],
    ["a bot", { nav: { userAgent: HEADLESS } }],
    ["webdriver", { nav: { webdriver: true } }],
  ])("%s: never loads, counts, reads or writes storage", async (_l, o) => {
    const s = setup(o);
    expect(await s.start()).toBeNull();
    expect(s.calls.init).toEqual([]);
    expect(s.reads()).toBe(0);
    expect((s.storage as MemStorage).map.size).toBe(0);
  });
  it("a test build lifts webdriver only", async () => {
    expect(await setup({ nav: { webdriver: true }, test: true }).start()).not.toBeNull();
    expect(await setup({ nav: { globalPrivacyControl: true }, test: true }).start()).toBeNull();
  });
  it("stops counting after an opt-out on the page", async () => {
    const s = setup();
    const pv = (await s.start())!;
    s.doc.cookie = "emunas_noanalytics=1";
    const reads = s.reads();
    pv.pageview();
    expect(s.calls.views).toHaveLength(1);
    expect(s.reads()).toBe(reads);
  });
});
