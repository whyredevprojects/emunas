/**
 * Analyze's analytics runtime: its own chunk, loaded by ./index.ts after the page's content is in
 * place (never before first paint). Checks the gate, then starts the event tracker, the Counterscale
 * pageviews (in a further chunk of their own) with a `visit` event per pageview, and the player
 * listeners. Returns null when the gate refuses: nothing is sent.
 */
import { isUiLang, type AudioVersion, type UiLang } from "@emunas/i18n";
import { versionCode } from "@emunas/analytics";
import { createTracker, startPageviews, statsAllowed, type NavLike } from "@emunas/analytics/client";
import { attachPlayer, type EngineLike } from "./player.ts";
import { routeKeyOf } from "./route-key.ts";
import type { AnalyzeEvent } from "./index.ts";

/** One buffered call: an event (with the path it was recorded on) or a pageview. */
export type RuntimeOp =
  | { readonly k: "ev"; readonly name: AnalyzeEvent; readonly props: object; readonly path: string; readonly once?: string }
  | { readonly k: "pv"; readonly url: string; readonly first: boolean };

export interface RuntimeHandle {
  run(op: RuntimeOp): void;
}

export interface RuntimeConfig {
  readonly base: string;
  readonly test: boolean;
  /** The player engine when this page has one. */
  readonly engine: () => EngineLike | null;
  readonly onAudioVersionChosen: (fn: (v: AudioVersion) => void) => () => void;
  /** Runs before the flush when the page is hidden (pending coalesced events). */
  readonly beforeHide: () => void;
}

const uiOf = (path: string): UiLang => {
  const first = path.split("/")[1];
  return isUiLang(first) ? first : "en";
};

export async function startRuntime(cfg: RuntimeConfig): Promise<RuntimeHandle | null> {
  const nav = navigator as NavLike;
  const gate = cfg.test ? { test: true } : {};
  if (!statsAllowed(nav, document, gate)) return null;
  // The path an event was recorded on (it may have been buffered across a navigation).
  let opPath: string | null = null;
  const path = (): string => opPath ?? window.location.pathname;
  const tracker = createTracker({
    base: cfg.base,
    site: "analyze",
    ui: () => uiOf(path()),
    path,
    nav,
    win: window,
    allowed: () => statsAllowed(nav, document, gate),
  });
  const pv = await startPageviews({
    base: cfg.base,
    site: "analyze",
    tracker,
    nav,
    doc: document,
    test: cfg.test,
    storage: () => window.localStorage,
    auto: false,
  });
  if (pv === null) return null;
  tracker.beforeHide(cfg.beforeHide);
  const engine = cfg.engine();
  if (engine !== null) attachPlayer(engine, tracker, () => routeKeyOf(window.location.pathname));
  cfg.onAudioVersionChosen((v) => tracker.track("audio_version", { to: versionCode(v) }));
  return {
    run(op) {
      opPath = op.k === "pv" ? op.url.split("?", 1)[0]! : op.path;
      try {
        if (op.k === "pv") {
          // Always an explicit URL (the canonical link names the Library); later views of this app
          // name this site as the referrer, so the first visit's referrer is not repeated.
          pv.pageview(op.first ? { url: op.url } : { url: op.url, referrer: `${window.location.origin}/` });
          return;
        }
        const name = op.name as never;
        const props = op.props as never;
        if (op.once === undefined) tracker.track(name, props);
        else tracker.once(op.once, name, props);
      } finally {
        opPath = null;
      }
    },
  };
}
