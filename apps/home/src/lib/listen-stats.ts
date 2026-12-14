/**
 * Listening statistics on the home page's "This week" cards (cs-plan 00-decisions D4), the way the
 * Library counts its shiur page (apps/quiet/src/scripts/listen-stats.ts): loaded with `import()` by
 * lib/week.client.ts on the first play, only in a build with analytics, so it is its own chunk. It
 * only observes.
 *
 * Per recording (`audio[data-rec]`, the id is the recording id, as the Library sends it):
 * `play_start` once per page (`resume` when it starts past the first second; the original version,
 * `o`: home plays no improved copy); the seconds actually listened, measured by the shared
 * `ListenMeter` (seeks are not listening): `listen_milestone` at 25/50/75/90 %, each once; `listen`
 * in 10 s steps on pause, on `ended` and when the page is hidden or left; `listen_end` once, on
 * `ended`. Listeners are delegated on the block (capture), so a card swapped in for the visitor's
 * day is counted too.
 */
import { ListenMeter } from "@emunas/analytics/listen";
import { withStats, type HomeTracker } from "./stats.client.ts";

/** The play that loaded this module: its event has passed, so it is counted from here. */
export interface FirstPlay {
  readonly audio: HTMLAudioElement;
  /** Where it started, in seconds. */
  readonly from: number;
}

/** Starts counting on `root`, beginning with the play that loaded this module. */
export function listenStats(root: HTMLElement, first: FirstPlay): void {
  withStats((t) => attach(root, first, t));
}

function attach(root: HTMLElement, first: FirstPlay, t: HomeTracker): void {
  const meters = new Map<HTMLAudioElement, ListenMeter>();
  const id = (a: HTMLAudioElement): string => a.dataset["rec"] ?? "";
  const meter = (a: HTMLAudioElement): ListenMeter => {
    let m = meters.get(a);
    if (!m) {
      m = new ListenMeter();
      meters.set(a, m);
    }
    return m;
  };
  const flush = (a: HTMLAudioElement): void => {
    const sec = meters.get(a)?.takeDelta() ?? 0;
    if (sec > 0) t.track("listen", { id: id(a), sec });
  };
  const started = (a: HTMLAudioElement, from: number = a.currentTime): void =>
    t.once(`play:${id(a)}`, "play_start", { id: id(a), version: "o", resume: from > 1 });
  const on = (type: string, fn: (a: HTMLAudioElement) => void): void =>
    root.addEventListener(
      type,
      (e) => {
        if (e.target instanceof HTMLAudioElement && e.target.dataset["rec"]) fn(e.target);
      },
      true,
    );

  on("play", (a) => started(a));
  on("timeupdate", (a) => {
    const m = meter(a);
    m.tick(a.currentTime, !a.paused);
    for (const pct of m.reached(a.duration)) t.track("listen_milestone", { id: id(a), pct });
  });
  on("seeking", (a) => meter(a).reset());
  on("pause", (a) => {
    meter(a).reset();
    flush(a);
  });
  on("ended", (a) => {
    flush(a);
    t.once(`end:${id(a)}`, "listen_end", { id: id(a) });
  });
  t.beforeHide(() => meters.forEach((_, a) => flush(a)));
  // counted even if it was paused again before this module arrived
  if (first.audio.dataset["rec"]) started(first.audio, first.from);
}
