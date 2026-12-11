/**
 * Analyze's analytics, the eager part (cs-plan 03-analyze §1–§3, 00-decisions D4, D6, D7). Small and
 * free of the tracker: the app calls `track()` and `pageview()` from anywhere; nothing is sent until
 * the runtime chunk (./analytics-runtime.ts) has loaded after the page's content is in place
 * (`afterContent`), so no beacon and no analytics script precede first paint.
 *
 * - Off unless the build has a stats target (`__EMUNAS_STATS_BASE__`): every function returns at
 *   once and the runtime import is removed from the build.
 * - A stats test build runs only on a page that set `window.__emunasStatsTest` (Playwright).
 * - The runtime checks the gate (`statsAllowed`: GPC, Do Not Track, the opt-out cookie, webdriver,
 *   robots). Refused: everything buffered is dropped and later calls do nothing.
 * - Pageviews are keyed on the pathname only: a change of the query string (Explore's facets, the
 *   room's `?tab=`, the search `?q=`, settings) is not a pageview. The URL is always passed to the
 *   tracker explicitly: Analyze's canonical link points at the Library, which the tracker would
 *   otherwise report.
 * - Events carry enums, ids and buckets only (the `EVENTS` schema of `@emunas/analytics`); never a
 *   search query or any other text a reader typed.
 */
import type { ClientEventName, PropsOf } from "@emunas/analytics";
import { useEffect } from "react";
import { useLocation } from "react-router";
import { onAudioVersionChosen } from "../player-ui/audio-version.ts";
import { canPlay, getEngine } from "../player-ui/engine.ts";
import type { RuntimeOp, RuntimeHandle } from "./analytics-runtime.ts";

/** Events Analyze may send. */
export type AnalyzeEvent = ClientEventName<"analyze">;

export interface TrackOptions {
  /**
   * Coalescing key: a later event with the same key within `windowMs` replaces this one (the settled
   * search query, settings changed in a row). A pending event goes out when the page is hidden.
   */
  readonly coalesce?: string;
  /** Default 2000 ms. */
  readonly windowMs?: number;
  /** At most one event per page load for this key. */
  readonly once?: string;
}

/** Tests: receives every `track` call instead of the runtime (`setAnalyticsSink(null)` to remove). */
export type AnalyticsSink = (name: AnalyzeEvent, props: object) => void;

const BUFFER_MAX = 50;

let state: "idle" | "waiting" | "on" | "off" = "idle";
let runtime: RuntimeHandle | null = null;
let sink: AnalyticsSink | null = null;
let lastPath: string | null = null;
const buffer: RuntimeOp[] = [];
const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; op: RuntimeOp }>();

export function setAnalyticsSink(fn: AnalyticsSink | null): void {
  sink = fn;
}

function dispatch(op: RuntimeOp): void {
  if (runtime !== null) runtime.run(op);
  else if (buffer.length < BUFFER_MAX) buffer.push(op);
}

function stop(): void {
  state = "off";
  buffer.length = 0;
  for (const p of pending.values()) clearTimeout(p.timer);
  pending.clear();
}

/** Sends the coalesced events still waiting (page hidden). */
export function flushPending(): void {
  for (const [key, p] of pending) {
    clearTimeout(p.timer);
    pending.delete(key);
    dispatch(p.op);
  }
}

/** Records an event (see module doc). */
export function track<N extends AnalyzeEvent>(name: N, props: PropsOf<N>, opts: TrackOptions = {}): void {
  if (sink !== null) {
    sink(name, props);
    return;
  }
  if (__EMUNAS_STATS_BASE__ === null) return;
  if (typeof window === "undefined" || state === "off") return;
  const op: RuntimeOp = { k: "ev", name, props, path: window.location.pathname, ...(opts.once === undefined ? {} : { once: opts.once }) };
  const key = opts.coalesce;
  if (key === undefined) {
    dispatch(op);
    return;
  }
  const prev = pending.get(key);
  if (prev !== undefined) clearTimeout(prev.timer);
  const timer = setTimeout(() => {
    pending.delete(key);
    dispatch(op);
  }, opts.windowMs ?? 2000);
  pending.set(key, { timer, op });
}

/** `/en` → `/en/`, `/en/s/x/` → `/en/s/x`, `//` collapsed. Never a query string. */
export function pageviewPath(pathname: string): string {
  const segs = pathname.split(/[?#]/u, 1)[0]!.split("/").filter((s) => s !== "");
  if (segs.length === 0) return "/";
  if (segs.length === 1) return `/${segs[0]!}/`;
  return `/${segs.join("/")}`;
}

const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;

/** The `utm_*` parameters of a query string, as `?…`, or "" (nothing else of the query is kept). */
export function utmOnly(search: string): string {
  const inp = new URLSearchParams(search);
  const out = new URLSearchParams();
  for (const k of UTM) {
    const v = inp.get(k);
    if (v !== null && v !== "") out.set(k, v);
  }
  const s = out.toString();
  return s === "" ? "" : `?${s}`;
}

/** One pageview per new pathname (module doc); the first one keeps the `utm_*` parameters. */
export function pageview(pathname: string, search: string): void {
  if (__EMUNAS_STATS_BASE__ === null) return;
  if (typeof window === "undefined" || state === "off") return;
  const path = pageviewPath(pathname);
  if (path === lastPath) return;
  const first = lastPath === null;
  lastPath = path;
  dispatch({ k: "pv", url: first ? path + utmOnly(search) : path, first });
}

/** Mounted once in the root `App`: a pageview whenever the pathname changes. */
export function useTrackPageviews(): void {
  const { pathname } = useLocation();
  useEffect(() => {
    if (__EMUNAS_STATS_BASE__ === null) return;
    // The browser's own (percent-encoded) path and query, after the navigation committed.
    pageview(window.location.pathname, window.location.search);
  }, [pathname]);
}

/**
 * Runs `cb` once the page's content is in place: after `load`, at an idle moment when `main h1`
 * exists and nothing in `main` is `aria-busy` (the first-load spec's "first paint"), or after `cap` ms.
 */
export function afterContent(cb: () => void, cap = 10_000): void {
  const t0 = performance.now();
  const idle = (f: () => void): void => {
    if (typeof requestIdleCallback === "function") requestIdleCallback(f, { timeout: 2000 });
    else setTimeout(f, 300);
  };
  const check = (): void => {
    const main = document.querySelector("main");
    const ready = main !== null && main.querySelector("h1") !== null && main.querySelector("[aria-busy=true]") === null;
    if (ready || performance.now() - t0 > cap) cb();
    else idle(check);
  };
  if (document.readyState === "complete") idle(check);
  else window.addEventListener("load", () => idle(check), { once: true });
}

/** Mounted once in the root `App`: loads the runtime after the content (module doc). */
export function startAnalytics(): void {
  if (__EMUNAS_STATS_BASE__ === null) return;
  if (typeof window === "undefined" || state !== "idle") return;
  if (__EMUNAS_STATS_TEST__ && window.__emunasStatsTest !== true) {
    stop();
    return;
  }
  const base = __EMUNAS_STATS_BASE__;
  state = "waiting";
  afterContent(() => {
    import("./analytics-runtime.ts")
      .then((m) =>
        m.startRuntime({
          base,
          test: __EMUNAS_STATS_TEST__,
          engine: () => (canPlay() ? getEngine() : null),
          onAudioVersionChosen,
          beforeHide: flushPending,
        }),
      )
      .then(
        (rt) => {
          if (rt === null) {
            stop();
            return;
          }
          runtime = rt;
          state = "on";
          for (const op of buffer.splice(0)) rt.run(op);
        },
        () => stop(),
      );
  });
}
