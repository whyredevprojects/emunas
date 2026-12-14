/**
 * Listening statistics for the play buttons of "this week" (scripts/week-player.ts; cs-plan
 * 00-decisions D4, D11). Loaded with `import()` on the first press, only in a build with
 * analytics, so it is its own chunk (budget ≤ 1 KB brotli, test/e2e/shell.test.ts). It only
 * observes the block's one `<audio>`, whose `data-rec` names the recording playing; the events are
 * those of the shiur page (scripts/listen-stats.ts), with `from: "this-week"` on `play_start`:
 *
 * - `play_start` once per recording per page (version o|c, `resume` past the first second);
 * - seconds actually listened per recording (`ListenMeter`): `listen_milestone` at 25/50/75/90 %,
 *   each once; `listen` in 10 s steps on pause, on `ended` and when the page is hidden;
 * - `listen_end` once per recording, on `ended`.
 *
 * The recording is taken on `play`, so the `pause` the player causes when it switches titles is
 * still counted for the title that was playing. `play_start` is sent on `playing`, once a file
 * really plays: when the improved copy fails and the original plays instead, it says "o".
 */
import { ListenMeter } from "@emunas/analytics/listen";
import { withStats } from "../lib/stats.client.ts";

/** The `from` of `play_start` for a press on "this week". */
export const WEEK_FROM = "this-week";

export function weekStats(a: HTMLAudioElement): void {
  withStats((t) => {
    const meters = new Map<string, ListenMeter>();
    let cur = "";
    const meter = (): ListenMeter => {
      let m = meters.get(cur);
      if (!m) meters.set(cur, (m = new ListenMeter()));
      return m;
    };
    const flush = (): void => {
      const sec = cur ? meter().takeDelta() : 0;
      if (sec > 0) t.track("listen", { id: cur, sec });
    };
    const take = (): void => {
      cur = a.dataset["rec"] ?? "";
    };
    const start = (): void => {
      take();
      if (!cur) return;
      const cleaned = a.dataset["cleaned"];
      const version = cleaned && a.getAttribute("src") === cleaned ? "c" : "o";
      t.once(`play:${cur}`, "play_start", { id: cur, version, resume: a.currentTime > 1, from: WEEK_FROM });
    };

    a.addEventListener("play", take);
    a.addEventListener("playing", start);
    a.addEventListener("timeupdate", () => {
      if (!cur) return;
      const m = meter();
      m.tick(a.currentTime, !a.paused);
      for (const pct of m.reached(a.duration)) t.track("listen_milestone", { id: cur, pct });
    });
    a.addEventListener("seeking", () => cur && meter().reset());
    a.addEventListener("pause", () => {
      if (cur) meter().reset();
      flush();
    });
    a.addEventListener("ended", () => {
      flush();
      if (cur) t.once(`end:${cur}`, "listen_end", { id: cur });
    });
    t.beforeHide(flush);
    if (!a.paused) take();
    if (!a.paused && a.readyState > 2) start();
  });
}
