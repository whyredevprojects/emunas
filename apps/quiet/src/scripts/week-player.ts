/**
 * Play buttons on "this week" (components/catalog/WeekOccasion.astro; concept-quiet §5.1,
 * tech-quiet §7.2). Each title with a playable first recording carries a `button.week-play`
 * (`data-rec`, `data-src`, `data-cleaned`), shown only once this has run (`data-week-player` on the
 * block; without script the title's link to the shiur page is the way to listen).
 *
 * - One player for the block: a single `<audio>`, created on the first press and kept in the
 *   block (outside the grid that `showVisitorDay` of @emunas/calendar/week-client swaps). One plays at a time; pressing the
 *   playing title pauses it, another title switches to it.
 * - Clicks are delegated on the block and every state is read back from the live DOM, so buttons
 *   from a day swapped in from a template work the same. The button's name is "Play …" or
 *   "Pause …" (its hidden text, from the block's `data-msg-play`/`data-msg-pause`); a playing
 *   button has `data-playing`. The same shiur in two blocks shows in both.
 * - The row of the current recording, playing or paused part way, has `data-playing`, which keeps
 *   it on screen whatever the spoken-language choice (styles/quiet.css), and shows elapsed /
 *   length ("3:12 / 56:04") in a `span.week-time`; once it ends, neither.
 * - Each row keeps its place: a title played again goes on from where it was left on this page,
 *   else from the shiur page's resume store (lib/resume-store.ts, `emunas:resume`, also read by scripts/continue.ts), which this writes
 *   too (on pause, on a switch and every 10 s), so the shiur page offers "Continue from …".
 * - The improved copy plays when the reader chose it on a shiur page (`AUDIO_VERSION_KEY`), else
 *   the original; if the improved file fails to load, the original plays instead, from the same
 *   place. A press after a recording failed loads it afresh.
 * - In a build with analytics, scripts/week-stats.ts is loaded with `import()` on the first press
 *   (its own chunk) and counts listening like the shiur page does.
 */
import { AUDIO_VERSION_KEY, parseAudioVersion } from "@emunas/i18n";
import { RESUME_KEY, RESUME_SAVE_MS, parseResume, withPosition } from "../lib/resume-store.ts";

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
  const msg = { play: root.dataset["msgPlay"] ?? "", pause: root.dataset["msgPause"] ?? "" };

  let audio: HTMLAudioElement | null = null;
  /** The current recording, its shiur, and whether it is the whole shiur. */
  let rec = "";
  let shiur = "";
  let whole = false;
  /** Where each recording was left on this page. */
  const left = new Map<string, number>();
  /** A place to go to once the current file's length is known (0: none). */
  let seekTo = 0;
  /** The last place reached in the current file, for the fallback to the original. */
  let lastTime = 0;
  let lastSave = 0;
  const time = doc.createElement("span");
  time.className = "week-time";
  time.dir = "ltr";

  let storage: Storage | null = null;
  try {
    storage = win.localStorage;
  } catch {
    /* storage blocked: places last for this page */
  }

  const buttons = (): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>("button.week-play")];

  function sync(): void {
    const a = audio;
    const playing = a !== null && !a.paused && !a.ended;
    const current = a !== null && !a.ended && (playing || a.currentTime > 0);
    const mine = buttons().filter((b) => b.dataset["rec"] === rec);
    for (const b of buttons()) {
      const on = playing && b.dataset["rec"] === rec;
      b.toggleAttribute("data-playing", on);
      const label = b.querySelector(".visually-hidden");
      const text = on ? msg.pause : msg.play;
      if (label && label.textContent !== text) label.textContent = text;
      b.closest("li")?.toggleAttribute("data-playing", current && b.dataset["rec"] === rec);
    }
    // The time goes on the row of the current title that is on screen (a compact block hides its titles).
    const row = (mine.find((b) => b.offsetParent !== null) ?? mine[0])?.closest("li");
    if (!a || !row || !current) {
      time.remove();
      return;
    }
    time.textContent = timeLine(a.currentTime, a.duration);
    if (time.parentElement !== row) row.append(time);
  }

  /** Writes the current place into the resume store (a whole shiur heard to the end is dropped). */
  function save(a: HTMLAudioElement): void {
    if (!shiur || !storage) return;
    const total = whole && Number.isFinite(a.duration) ? a.duration : 0;
    const g = a.ended ? (whole ? null : a.currentTime) : a.currentTime;
    try {
      storage.setItem(RESUME_KEY, JSON.stringify(withPosition(parseResume(storage.getItem(RESUME_KEY)), shiur, g, total)));
    } catch {
      /* quota or blocked: the place is simply not kept */
    }
  }

  function player(): HTMLAudioElement {
    if (audio) return audio;
    const a = doc.createElement("audio");
    a.preload = "none";
    a.hidden = true;
    for (const type of ["play", "pause", "ended", "durationchange", "emptied"]) a.addEventListener(type, sync);
    a.addEventListener("loadedmetadata", () => {
      if (seekTo > 0 && seekTo < a.duration - 1) a.currentTime = seekTo;
      seekTo = 0;
    });
    a.addEventListener("timeupdate", () => {
      if (a.currentTime > 0) lastTime = a.currentTime;
      sync();
      if (a.paused) return;
      const now = Date.now();
      if (now - lastSave < RESUME_SAVE_MS) return;
      lastSave = now;
      save(a);
    });
    // After a switch the new file is at 0 when this arrives; the old place was saved before it.
    a.addEventListener("pause", () => {
      if (a.currentTime > 0 && !a.ended) save(a);
    });
    a.addEventListener("ended", () => {
      left.delete(rec);
      save(a);
    });
    // The improved copy would not load: play the original instead, from the same place.
    a.addEventListener("error", () => {
      const original = a.dataset["original"];
      if (original && a.getAttribute("src") !== original) {
        seekTo = seekTo || lastTime;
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
    // The same title, loaded and not failed: play or pause it. A failed one is loaded afresh below.
    if (b.dataset["rec"] === rec && a.getAttribute("src") && !a.error) {
      if (a.paused || a.ended) void a.play().catch(sync);
      else a.pause();
      return;
    }
    if (rec && a.getAttribute("src") && !a.error) {
      if (a.ended) left.delete(rec);
      else {
        if (a.currentTime > 0) left.set(rec, a.currentTime);
        save(a);
      }
    }
    a.pause();
    let cleanedChosen = false;
    try {
      cleanedChosen = parseAudioVersion(storage?.getItem(AUDIO_VERSION_KEY) ?? null) === "cleaned";
    } catch {
      /* storage blocked: the original */
    }
    rec = b.dataset["rec"];
    shiur = b.dataset["shiur"] ?? "";
    whole = b.hasAttribute("data-whole");
    let stored: number | undefined;
    try {
      stored = parseResume(storage?.getItem(RESUME_KEY) ?? null)[shiur];
    } catch {
      /* storage blocked */
    }
    seekTo = left.get(rec) ?? stored ?? 0;
    lastTime = 0;
    a.dataset["rec"] = rec;
    a.dataset["original"] = b.dataset["src"] ?? "";
    a.dataset["cleaned"] = b.dataset["cleaned"] ?? "";
    a.src = trackUrl(b, cleanedChosen);
    void a.play().catch(sync);
    sync();
  });
}
