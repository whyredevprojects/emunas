/**
 * Play buttons on "this week" (components/catalog/WeekOccasion.astro; concept-quiet §5.1,
 * tech-quiet §7.2). Each title with a playable first recording carries a `button.week-play`
 * (`data-rec`, `data-src`, `data-cleaned`), shown only once this has run (`data-week-player` on the
 * block; without script the title's link to the shiur page is the way to listen).
 *
 * - One player for the block: a single `<audio>`, created on the first press and kept in the
 *   block (outside the grid that scripts/this-week.ts swaps). One plays at a time; pressing the
 *   playing title pauses it, another title switches to it.
 * - Clicks are delegated on the block and every state is read back from the live DOM, so buttons
 *   from a day swapped in from a template work the same. A pressed button has
 *   `aria-pressed="true"`; the same shiur in two blocks shows in both.
 * - The playing row shows elapsed / length ("3:12 / 56:04") in a `span.week-time`.
 * - The improved copy plays when the reader chose it on a shiur page (`AUDIO_VERSION_KEY`), else
 *   the original; if the improved file fails to load, the original plays instead.
 * - In a build with analytics, scripts/week-stats.ts is loaded with `import()` on the first press
 *   (its own chunk) and counts listening like the shiur page does.
 */
import { AUDIO_VERSION_KEY, parseAudioVersion } from "@emunas/i18n";

/** `75` → `"1:15"`, `3723` → `"1:02:03"`; `"0:00"` for anything not a finite positive number. */
export function clock(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** The elapsed / length line, or only the elapsed time while the length is unknown. */
export function timeLine(current: number, duration: number): string {
  return Number.isFinite(duration) && duration > 0 ? `${clock(current)} / ${clock(duration)}` : clock(current);
}

/** The URL a button plays: its improved copy when the reader chose it and it has one, else the original. */
export function trackUrl(button: Pick<HTMLElement, "dataset">, cleanedChosen: boolean): string {
  const d = button.dataset;
  return (cleanedChosen && d["cleaned"]) || d["src"] || "";
}

export function initWeekPlayer(doc: Document, win: Window): void {
  const found = doc.querySelector<HTMLElement>("[data-this-week]");
  if (!found) return;
  const root: HTMLElement = found;
  root.setAttribute("data-week-player", "");

  let audio: HTMLAudioElement | null = null;
  let rec = "";
  const time = doc.createElement("span");
  time.className = "week-time";
  time.dir = "ltr";

  const buttons = (): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>("button.week-play")];

  function sync(): void {
    const playing = audio !== null && !audio.paused && !audio.ended;
    const mine = buttons().filter((b) => b.dataset["rec"] === rec);
    for (const b of buttons()) b.setAttribute("aria-pressed", String(playing && mine.includes(b)));
    // The time goes on the row of the playing title that is on screen (a compact block hides its titles).
    const row = (mine.find((b) => b.offsetParent !== null) ?? mine[0])?.closest("li");
    if (!audio || !row || (audio.paused && audio.currentTime === 0)) {
      time.remove();
      return;
    }
    time.textContent = timeLine(audio.currentTime, audio.duration);
    if (time.parentElement !== row) row.append(time);
  }

  function player(): HTMLAudioElement {
    if (audio) return audio;
    const a = doc.createElement("audio");
    a.preload = "none";
    a.hidden = true;
    for (const type of ["play", "pause", "ended", "timeupdate", "durationchange", "emptied"]) a.addEventListener(type, sync);
    // The improved copy would not load: play the original instead.
    a.addEventListener("error", () => {
      const original = a.dataset["original"];
      if (original && a.getAttribute("src") !== original) {
        a.src = original;
        void a.play().catch(sync);
      } else sync();
    });
    root.append(a);
    audio = a;
    if (__EMUNAS_STATS_BASE__ !== null) void import("./week-stats.ts").then((m) => m.weekStats(a));
    return a;
  }

  root.addEventListener("click", (e) => {
    const b = (e.target as Element | null)?.closest?.<HTMLButtonElement>("button.week-play");
    if (!b || !b.dataset["rec"]) return;
    const a = player();
    if (b.dataset["rec"] === rec && a.getAttribute("src")) {
      if (a.paused || a.ended) void a.play().catch(sync);
      else a.pause();
      return;
    }
    a.pause();
    let cleanedChosen = false;
    try {
      cleanedChosen = parseAudioVersion(win.localStorage.getItem(AUDIO_VERSION_KEY)) === "cleaned";
    } catch {
      /* storage blocked: the original */
    }
    rec = b.dataset["rec"];
    a.dataset["rec"] = rec;
    a.dataset["original"] = b.dataset["src"] ?? "";
    a.dataset["cleaned"] = b.dataset["cleaned"] ?? "";
    a.src = trackUrl(b, cleanedChosen);
    void a.play().catch(sync);
    sync();
  });
}
