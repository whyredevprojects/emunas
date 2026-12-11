/**
 * Listening statistics on the shiur page (cs-plan 00-decisions D4, D11). Loaded with `import()` from
 * the shiur page's script after the player starts, only in a build with analytics, so it is its own
 * chunk (budget ≤ 1.5 KB brotli). It only observes: `player.ts` and `transcript.ts` know nothing of
 * it, and nothing here changes what the reader sees or hears.
 *
 * Per recording (`audio.listen-audio[data-rec]`, the id is the recording id):
 * - `play_start` once per page (version o|c, `resume` when it starts past the first second);
 * - seconds actually listened, measured by the shared `ListenMeter` (seeks and jumps are not
 *   listening): `listen_milestone` at 25/50/75/90 % of the duration, each once; `listen` with the
 *   seconds in 10 s steps on pause, on `ended` and when the page is hidden or left;
 * - `listen_end` once, on `ended`.
 *
 * Clicks (a delegated listener on the document, which runs after the player's own handlers):
 * a part's download link (`download`), the improved-audio switch (`audio_version`, the version it
 * switched to), a time in the notes or a time or phrase in the read-along view (`timelink`), and the read-along
 * disclosure opened (`transcript_open`, once). No transcript text and no time value is sent.
 */
import type { PropsOf, VersionCode } from "@emunas/analytics";
import { ListenMeter } from "@emunas/analytics/listen";
import { withStats, type LibraryTracker } from "../lib/stats.client.ts";

/** What this needs of the page's player (`initPlayer()`'s return value). */
export interface ListenPlayer {
  readonly audios: readonly HTMLAudioElement[];
}

/** The version a recording plays (or a download link fetches): `c` for its improved copy. */
export function versionOf(a: HTMLAudioElement, url: string | null = a.getAttribute("src")): VersionCode {
  const cleaned = a.dataset["cleaned"];
  return cleaned && url === cleaned ? "c" : "o";
}

/** Where a clicked time link sits: the read-along view, else the notes; null for anything else. */
export function timelinkFrom(target: Element): PropsOf<"timelink">["from"] | null {
  if (target.closest("details.transcript :is(button.transcript-time, [data-cue])")) return "transcript";
  if (target.closest("a.time[data-g], a[data-rec][data-t]")) return target.closest("details.transcript") ? "transcript" : "notes";
  return null;
}

export function listenStats(doc: Document, player: ListenPlayer): void {
  withStats((t) => attach(doc, player.audios, t));
}

function attach(doc: Document, audios: readonly HTMLAudioElement[], t: LibraryTracker): void {
  const meters = new Map<HTMLAudioElement, ListenMeter>();
  const id = (a: HTMLAudioElement): string => a.dataset["rec"] ?? "";
  const flush = (a: HTMLAudioElement): void => {
    const sec = meters.get(a)?.takeDelta() ?? 0;
    if (sec > 0) t.track("listen", { id: id(a), sec });
  };

  for (const a of audios) {
    const m = new ListenMeter();
    meters.set(a, m);
    a.addEventListener("play", () => t.once(`play:${id(a)}`, "play_start", { id: id(a), version: versionOf(a), resume: a.currentTime > 1 }));
    a.addEventListener("timeupdate", () => {
      m.tick(a.currentTime, !a.paused);
      for (const pct of m.reached(a.duration)) t.track("listen_milestone", { id: id(a), pct });
    });
    a.addEventListener("seeking", () => m.reset());
    a.addEventListener("pause", () => {
      m.reset();
      flush(a);
    });
    a.addEventListener("ended", () => {
      flush(a);
      t.once(`end:${id(a)}`, "listen_end", { id: id(a) });
    });
  }
  t.beforeHide(() => audios.forEach(flush));

  doc.addEventListener("click", (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const target = e.target as Element | null;
    if (!target?.closest) return;
    const download = target.closest<HTMLAnchorElement>(".track a.download");
    if (download) {
      const a = audios.find((x) => x.closest(".track") === download.closest(".track"));
      if (!a) return;
      const part = audios.indexOf(a) + 1;
      t.track("download", { id: id(a), version: versionOf(a, download.getAttribute("href")), ...(audios.length > 1 ? { part } : {}) });
      return;
    }
    if (target.closest(".listen-version button")) {
      // The player has switched every recording already; report the version now playing.
      const a = audios.find((x) => x.dataset["cleaned"]);
      if (a) t.track("audio_version", { to: versionOf(a) });
      return;
    }
    const from = timelinkFrom(target);
    if (from) t.track("timelink", { from });
  });

  const details = doc.querySelector<HTMLDetailsElement>("details.transcript");
  const opened = (): void => {
    if (details?.open) t.once("transcript", "transcript_open", {});
  };
  details?.addEventListener("toggle", opened);
  opened();
}
