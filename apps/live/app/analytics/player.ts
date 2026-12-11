/**
 * Listening events from the one player engine (cs-plan 03-analyze §2, 00-decisions D4). Pure: the
 * runtime passes the engine and the tracker in.
 *
 * - `play_start`: once per shiur per page load, when it starts playing; `resume` when it starts past
 *   5 s, `from` the route template of the page it was started on.
 * - `listen_milestone` (25/50/75/90) and `listen` (whole 10 s steps) come from the shared
 *   `ListenMeter`: seconds actually listened, so a seek reaches no milestone. `listen` is sent when
 *   playback stops (pause, end, another shiur) and when the page is hidden.
 * - `listen_end`: the shiur played to its end. `skip_undo`: the listener undid an automatic skip.
 */
import { isSafeId, versionCode, type PropsOf } from "@emunas/analytics";
import { ListenMeter } from "@emunas/analytics/listen";
import type { PlayerEngine } from "../player-engine/types.ts";
import type { RouteKey } from "./route-key.ts";

/** The tracker as far as the player uses it. */
export interface PlayerTracker {
  track<N extends "listen" | "listen_milestone" | "listen_end" | "skip_undo">(name: N, props: PropsOf<N>): void;
  once(key: string, name: "play_start", props: PropsOf<"play_start">): void;
  beforeHide(fn: () => void): void;
}

export type EngineLike = Pick<PlayerEngine, "getState" | "subscribe" | "on">;

/** Attaches to `engine`; returns the detach function. */
export function attachPlayer(engine: EngineLike, tracker: PlayerTracker, routeNow: () => RouteKey | null): () => void {
  const meters = new Map<string, ListenMeter>();
  const meterOf = (id: string): ListenMeter => {
    let m = meters.get(id);
    if (m === undefined) {
      m = new ListenMeter();
      meters.set(id, m);
    }
    return m;
  };
  const flushListen = (id: string): void => {
    const sec = meters.get(id)?.takeDelta() ?? 0;
    if (sec > 0) tracker.track("listen", { id, sec });
  };

  let prev = engine.getState();
  const offState = engine.subscribe(() => {
    const st = engine.getState();
    const id = st.shiurId;
    const playing = st.status === "playing";
    if (prev.shiurId !== null && prev.shiurId !== id && meters.has(prev.shiurId)) {
      meters.get(prev.shiurId)!.reset();
      flushListen(prev.shiurId);
    }
    if (id !== null && isSafeId(id)) {
      const wasPlaying = prev.status === "playing" && prev.shiurId === id;
      if (playing && !wasPlaying) {
        const from = routeNow();
        tracker.once(`play:${id}`, "play_start", {
          id,
          version: versionCode(st.playingVersion),
          resume: st.t > 5,
          ...(from === null ? {} : { from }),
        });
      }
      const m = meterOf(id);
      m.tick(st.t, playing);
      for (const pct of m.reached(st.duration)) tracker.track("listen_milestone", { id, pct });
      if (wasPlaying && !playing) flushListen(id);
    }
    prev = st;
  });
  const offEnded = engine.on("ended", (ev) => {
    if (!isSafeId(ev.shiurId)) return;
    flushListen(ev.shiurId);
    tracker.track("listen_end", { id: ev.shiurId });
  });
  const offUndo = engine.on("skipundo", (ev) => tracker.track("skip_undo", { kind: ev.kind }));
  tracker.beforeHide(() => {
    for (const id of meters.keys()) flushListen(id);
  });
  return () => {
    offState();
    offEnded();
    offUndo();
  };
}
