/**
 * The read-along view on Library's shiur page (docs/sites/transcript-view-design.md §2). Loaded
 * with a dynamic `import()` from the shiur page's script, and only when the page has the
 * disclosure (`details.transcript`, rendered by components/transcript/Transcript.astro). The static
 * page already shows the note and the link into Analyze; this module adds:
 *
 * - on the first open, fetch each part's file (`data-src` + `<recordingId>.json`) and render it into
 *   the panel's own scroll area: paragraphs of phrases (`transcriptParagraphs`), one time button
 *   per paragraph, a marker at each flagged gap, a heading per part on multi-recording shiurim and
 *   a line for a part with no text; a failure shows one line and "Try again";
 * - play from here: a paragraph's time button or a click on a phrase seeks the page's player to
 *   `start − PLAY_LEAD_SEC` (not before the recording's start) and plays on; the clicked phrase stays
 *   the active one until the position reaches it. A phrase click that ends a selection, has a
 *   modifier key or comes while nothing is playable is ignored;
 * - follow: once the shiur has been started (a play or a seek), the active phrase (the last one
 *   started) is marked; before that nothing is, and "Back to the current place" never shows, as in
 *   Analyze. While a part plays and the disclosure is open the area scrolls when the phrase leaves
 *   the 20%–65% band, putting it at 30%. Any scroll or selection by the reader pauses follow and shows "Back to the current place"; with
 *   `prefers-reduced-motion: reduce` nothing scrolls by itself and the button shows whenever the
 *   phrase is out of view. Scrolling is always inside the area, never the page;
 * - the link into Analyze carries the current position as `t` when it is followed.
 *
 * Everything the reader sees comes from the page (`data-l-*` strings) or the files; this module
 * holds no copy of its own, so the default build's bundle carries no words of this feature.
 */
import { formatClock } from "@emunas/i18n";
import { PLAY_LEAD_SEC, activeCueIndex, parsePublicTranscript, transcriptParagraphs, type PublicTranscriptFile } from "@emunas/corpus/transcript-view";

/** What the view needs of the page's player (`initPlayer()`'s return value). */
export interface TranscriptPlayer {
  now(): number;
  seekGlobal(g: number, play: boolean): void;
  readonly audios: readonly HTMLAudioElement[];
}

interface PartData {
  n: number;
  id: string;
  offset: number;
  has: boolean;
  lang: string;
  dir: string;
}

export interface TranscriptHandle {
  /** The current load, or null before the first open. Resolves when it has rendered (or failed). */
  loading(): Promise<void> | null;
  /** Re-reads the position (the audio events call it). */
  update(): void;
}

/** Slack for a position reported a frame before the time asked for (as the player's margin mark). */
const SLACK = 0.05;
/** The comfort band and the place follow puts the active phrase, as fractions of the area's height. */
const BAND_TOP = 0.2;
const BAND_BOTTOM = 0.65;
const PLACE_AT = 0.3;
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/** `href` with `t=<whole seconds>` set (or removed for no position), other parameters kept. */
export function withTime(href: string, seconds: number): string {
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(href);
  const u = new URL(href, "http://relative.invalid");
  if (Number.isFinite(seconds) && seconds >= 1) u.searchParams.set("t", String(Math.floor(seconds)));
  else u.searchParams.delete("t");
  return absolute ? u.href : `${u.pathname}${u.search}${u.hash}`;
}

function parseParts(raw: string | undefined): PartData[] {
  try {
    const x: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(x) ? (x as PartData[]) : [];
  } catch {
    return [];
  }
}

export function initTranscript(
  root: HTMLDetailsElement,
  player: TranscriptPlayer | null,
  win: Window,
  fetchFn: (url: string) => Promise<Response> = (url) => win.fetch(url),
): TranscriptHandle {
  const doc = root.ownerDocument;
  const d = root.dataset;
  const ed = doc.documentElement.lang || "en";
  const uiDir = doc.documentElement.dir || "ltr";
  const parts = parseParts(d["parts"]);
  const multi = parts.length > 1;
  const panel = root.querySelector<HTMLElement>(".transcript-panel");
  const link = root.querySelector<HTMLAnchorElement>("a.transcript-analyze");
  const linkBase = link?.getAttribute("href") ?? "";
  const playable = () => player !== null && player.audios.length > 0;
  const label = (k: string) => d[k] ?? "";

  let pending: Promise<void> | null = null;
  let scroll: HTMLElement | null = null;
  let back: HTMLButtonElement | null = null;
  let starts: number[] = [];
  let floors: number[] = [];
  let els: HTMLElement[] = [];
  let cur = -1;
  let pin: number | null = null;
  let pinFrom = 0;
  let following = true;
  let autoUntil = 0;
  /**
   * Whether the reader has started this shiur (a play or a seek, or a position from the address or
   * the last visit). Until then no phrase is active and nothing follows, as in Analyze, whose view
   * has no position before the shiur is in the player.
   */
  let touched = false;
  const started = () => touched || (player?.audios.some((a) => !a.paused || a.currentTime > 0) ?? false);

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  function timeButton(g: number, part: PartData, cue: number | null): HTMLButtonElement {
    const b = el("button", "transcript-time");
    b.type = "button";
    b.lang = ed;
    b.dataset["g"] = String(g);
    b.dataset["floor"] = String(part.offset);
    if (cue !== null) b.dataset["i"] = String(cue);
    const clock = formatClock(Math.max(0, g - part.offset));
    const name = (multi ? label("lPlayPart").replace("{part}", String(part.n)) : label("lPlay")).replace("{time}", `⁦${clock}⁩`);
    b.setAttribute("aria-label", name);
    const t = el("bdi", "", clock);
    t.dir = "ltr";
    b.append(t);
    b.disabled = !playable();
    return b;
  }

  /** Whether keyboard focus is inside the panel (so a re-render must put it back somewhere in it). */
  const focusInPanel = () => panel !== null && panel.contains(doc.activeElement);

  function status(text: string, retry: boolean): void {
    if (!panel) return;
    const refocus = focusInPanel();
    const p = el("p", "transcript-status", text);
    p.setAttribute("role", "status");
    p.tabIndex = -1;
    panel.replaceChildren(p);
    if (refocus) p.focus({ preventScroll: true });
    panel.toggleAttribute("aria-busy", !retry);
    if (retry) {
      const b = el("button", "transcript-retry", label("lRetry"));
      b.type = "button";
      b.addEventListener("click", () => {
        pending = load();
      });
      panel.append(b);
    }
  }

  function render(files: Map<string, PublicTranscriptFile>): void {
    if (!panel) return;
    const area = el("div", "transcript-scroll");
    area.setAttribute("role", "region");
    area.setAttribute("aria-label", label("lRegion"));
    area.tabIndex = 0;
    starts = [];
    floors = [];
    els = [];
    // The summary is not a heading, so on multi-recording shiurim the parts' headings need one above them.
    if (multi) area.append(el("h2", "visually-hidden", label("lRegion")));
    for (const part of parts) {
      const box = el(multi ? "section" : "div", "transcript-part");
      if (multi) box.append(el("h3", "transcript-part-head", label("lPart").replace("{n}", String(part.n))));
      const file = part.has ? files.get(part.id) : undefined;
      if (!file) {
        if (multi) box.append(el("p", "transcript-none", label("lNone")));
        area.append(box);
        continue;
      }
      const flow = el("div", "transcript-flow");
      flow.lang = part.lang;
      flow.dir = part.dir;
      for (const para of transcriptParagraphs(file, part.offset)) {
        if (para.gapBefore) {
          const gap = el("p", "transcript-gap");
          gap.lang = ed;
          gap.dir = uiDir;
          gap.append(timeButton(para.gapBefore[0], part, null), " ", el("span", "", label("lGap")));
          flow.append(gap);
        }
        if (para.cues.length === 0) continue;
        const p = el("p", "transcript-para");
        p.append(timeButton(para.cues[0]!.t, part, starts.length), " ");
        for (const cue of para.cues) {
          const span = el("span", "", cue.text);
          span.dataset["cue"] = String(starts.length);
          starts.push(cue.t);
          floors.push(part.offset);
          els.push(span);
          p.append(span, " ");
        }
        flow.append(p);
      }
      box.append(flow);
      area.append(box);
    }
    back = el("button", "transcript-back");
    back.type = "button";
    back.hidden = true;
    back.append(el("span", "transcript-arrow"), label("lBack"));
    back.querySelector("span")?.setAttribute("aria-hidden", "true");
    area.append(back);
    const refocus = focusInPanel();
    panel.replaceChildren(area);
    panel.removeAttribute("aria-busy");
    if (refocus) area.focus({ preventScroll: true });
    scroll = area;
    cur = -1;
    wire(area);
    update();
  }

  async function load(): Promise<void> {
    status(label("lLoading"), false);
    const files = new Map<string, PublicTranscriptFile>();
    try {
      await Promise.all(
        parts
          .filter((p) => p.has)
          .map(async (p) => {
            const r = await fetchFn(`${d["src"] ?? ""}${p.id}.json`);
            const f = r.ok ? parsePublicTranscript(await r.json(), p.id) : null;
            if (!f) throw new Error(p.id);
            files.set(p.id, f);
          }),
      );
    } catch {
      status(label("lFailed"), true);
      return;
    }
    render(files);
  }

  const reduced = () => win.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  const playing = () => player !== null && player.audios.some((a) => !a.paused);

  function scrollBy(delta: number, smooth: boolean): void {
    if (!scroll) return;
    autoUntil = Date.now() + (smooth ? 1000 : 150);
    const top = scroll.scrollTop + delta;
    if (typeof scroll.scrollTo === "function") scroll.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
    else scroll.scrollTop = top;
  }

  /** The active phrase's top relative to the area's top, the area's height, and whether it is in view. */
  function place(): { top: number; h: number; visible: boolean } | null {
    const e = els[cur];
    if (!scroll || !e) return null;
    const a = scroll.getBoundingClientRect();
    const r = e.getBoundingClientRect();
    const top = r.top - a.top;
    return { top, h: scroll.clientHeight, visible: r.bottom > a.top && r.top < a.bottom };
  }

  function showBack(show: boolean, above: boolean): void {
    if (!back) return;
    back.hidden = !show;
    const arrow = back.firstElementChild;
    if (arrow) arrow.textContent = above ? "↑ " : "↓ ";
  }

  function follow(): void {
    const p = root.open ? place() : null;
    if (!p) return showBack(false, false);
    if (reduced()) return showBack(!p.visible, p.top < 0);
    if (!following) return showBack(true, p.top < 0);
    showBack(false, false);
    if (!playing()) return;
    const r = els[cur]!.getBoundingClientRect();
    if (p.top < BAND_TOP * p.h || p.top + r.height > BAND_BOTTOM * p.h) scrollBy(p.top - PLACE_AT * p.h, true);
  }

  function update(): void {
    if (!scroll || !player) return;
    const now = player.now();
    let i = started() ? activeCueIndex(starts, now + SLACK) : -1;
    if (pin !== null) {
      if (now + SLACK >= (starts[pin] ?? 0) || now < pinFrom - 1) pin = null;
      else i = pin;
    }
    if (i !== cur) {
      const old = els[cur];
      old?.classList.remove("is-active");
      old?.removeAttribute("aria-current");
      const next = els[i];
      next?.classList.add("is-active");
      next?.setAttribute("aria-current", "true");
      cur = i;
    }
    follow();
  }

  function playAt(g: number, cue: number | null, floor: number): void {
    if (!player || !playable()) return;
    const target = Math.max(floor, g - PLAY_LEAD_SEC);
    pin = cue;
    pinFrom = target;
    following = true;
    touched = true;
    player.seekGlobal(target, true);
    update();
  }

  function pause(): void {
    if (!following) return;
    following = false;
    follow();
  }

  function wire(area: HTMLElement): void {
    area.addEventListener("wheel", pause, { passive: true });
    area.addEventListener("touchmove", pause, { passive: true });
    area.addEventListener("keydown", (e) => {
      if (e.target === area && SCROLL_KEYS.has(e.key)) pause();
    });
    // A press on the area itself (not on its text) is its scrollbar.
    area.addEventListener("pointerdown", (e) => {
      if (e.target === area) pause();
    });
    area.addEventListener("scroll", () => {
      if (Date.now() > autoUntil) pause();
    });
    area.addEventListener("click", (e) => {
      const t = e.target as Element;
      if (back && back.contains(t)) {
        const p = place();
        if (p) scrollBy(p.top - PLACE_AT * p.h, !reduced());
        // The button hides itself next; keep focus in the region rather than dropping it to <body>.
        if (scroll && back.contains(doc.activeElement)) scroll.focus({ preventScroll: true });
        following = true;
        follow();
        return;
      }
      const btn = t.closest<HTMLButtonElement>("button.transcript-time");
      if (btn) {
        const i = btn.dataset["i"];
        return playAt(Number(btn.dataset["g"]), i === undefined ? null : Number(i), Number(btn.dataset["floor"] ?? 0));
      }
      const span = t.closest<HTMLElement>("[data-cue]");
      if (!span || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const sel = win.getSelection();
      if (sel && !sel.isCollapsed) return;
      const i = Number(span.dataset["cue"]);
      playAt(starts[i] ?? 0, i, floors[i] ?? 0);
    });
  }

  doc.addEventListener("selectionchange", () => {
    const sel = win.getSelection();
    if (scroll && sel && !sel.isCollapsed && sel.anchorNode && scroll.contains(sel.anchorNode)) pause();
  });

  for (const a of player?.audios ?? []) {
    for (const type of ["play", "seeking"]) a.addEventListener(type, () => (touched = true));
    for (const type of ["timeupdate", "play", "pause", "seeking", "seeked"]) a.addEventListener(type, update);
  }

  const open = () => {
    if (!root.open) return;
    if (!pending) pending = load();
    else update();
  };
  root.addEventListener("toggle", open);
  open();

  if (link && player) {
    const stamp = () => {
      link.href = withTime(linkBase, player.now());
    };
    for (const type of ["click", "auxclick", "contextmenu"]) link.addEventListener(type, stamp);
  }

  return { loading: () => pending, update };
}
