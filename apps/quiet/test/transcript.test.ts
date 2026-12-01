// @vitest-environment jsdom
/**
 * The read-along view on Library (docs/sites/transcript-view-design.md §2, §4, §7 Workstream B):
 * - strings: labelled "Transcript", and no judgment of the shiur (the guard's term list), in any
 *   `UI_LANGS` language;
 * - the link into Analyze: `…/s/<id>?tab=transcript`, and `t` added from the position;
 * - `eligibleParts`: nothing without a file, part numbers, text language from the file or the shiur;
 * - the client module on a DOM fixture: fetch on the first open only, paragraphs, gap marker,
 *   per-part line, play from here (`seekGlobal(start − 1.5, true)`, not before the recording),
 *   the pinned phrase, follow pause on a scroll and resume from the button, reduced motion, failure
 *   and retry, the `t` on the Analyze link.
 *
 * The script's size budget (≤ 3 KB brotli) is checked on the real build in transcript-page.test.ts.
 */
import { findMetaComments } from "@emunas/corpus-guard";
import type { PublicTranscriptFile } from "@emunas/corpus/transcript-view";
import { UI_LANGS } from "@emunas/i18n";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { ANALYZE_TRANSCRIPT_TAB, analyzeTranscriptHref, eligibleParts } from "../src/components/transcript/published.ts";
import { shiurTables } from "../src/components/shiur/strings.ts";
import { initTranscript, withTime, type TranscriptPlayer } from "../src/scripts/transcript.ts";

describe("strings", () => {
  it("label the transcript as such and never judge the shiur, in every UI language", () => {
    expect(UI_LANGS.map((lang) => shiurTables[lang]["transcript.summary"])).toEqual(["Transcript", "תמלול", "תמלול"]);
    for (const lang of UI_LANGS) {
      const entries = Object.entries(shiurTables[lang]).filter(([key]) => key.startsWith("transcript."));
      expect(entries.length, lang).toBe(11);
      for (const [key, value] of entries) expect(findMetaComments(String(value)), `${lang} ${key}`).toEqual([]);
    }
  });
});

describe("the link into Analyze", () => {
  it("opens the Transcript tab and keeps the rest of the address", () => {
    expect(ANALYZE_TRANSCRIPT_TAB).toBe("transcript");
    expect(analyzeTranscriptHref("https://analyze.emunas.com/en/s/yi-emunah-1-01")).toBe(
      "https://analyze.emunas.com/en/s/yi-emunah-1-01?tab=transcript",
    );
    expect(analyzeTranscriptHref("/he/s/x-1?m=abc")).toBe("/he/s/x-1?m=abc&tab=transcript");
  });

  it("adds the position as whole seconds and drops it at the start", () => {
    const base = "https://analyze.emunas.com/en/s/yi-emunah-1-01?tab=transcript";
    expect(withTime(base, 754.6)).toBe(`${base}&t=754`);
    expect(withTime(`${base}&t=3`, 0.2)).toBe(base);
    expect(withTime(`${base}&t=3`, Number.NaN)).toBe(base);
    expect(withTime("/en/s/a?tab=transcript", 61)).toBe("/en/s/a?tab=transcript&t=61");
  });
});

const file = (id: string, over: Partial<PublicTranscriptFile> = {}): PublicTranscriptFile => ({
  schemaVersion: 1,
  recordingId: id,
  quality: "high-asr",
  lang: "yi",
  version: "0123456789abcdef",
  cues: [
    [0, 4, "first phrase."],
    [5, 9, "second phrase"],
  ],
  gaps: [],
  ...over,
});

describe("eligibleParts", () => {
  const shiur = {
    lang: "en" as const,
    recordings: [
      { id: "rec-b", order: 1, offset: 100 },
      { id: "rec-a", order: 0, offset: 0 },
    ],
  } as unknown as Parameters<typeof eligibleParts>[0];

  it("is null when no recording has a file", () => {
    expect(eligibleParts(shiur, new Map())).toBeNull();
    expect(eligibleParts(shiur, new Map([["other", file("other")]]))).toBeNull();
  });

  it("lists every part in order, with the text language of the file or else the shiur", () => {
    const v = eligibleParts(shiur, new Map([["rec-b", file("rec-b", { lang: null, quality: "reviewed" })]]));
    expect(v).toEqual({
      quality: "reviewed",
      parts: [
        { n: 1, id: "rec-a", offset: 0, has: false, lang: "en", dir: "ltr" },
        { n: 2, id: "rec-b", offset: 100, has: true, lang: "en", dir: "ltr" },
      ],
    });
    const yi = eligibleParts(shiur, new Map([["rec-a", file("rec-a")], ["rec-b", file("rec-b", { quality: "reviewed" })]]));
    expect(yi?.quality).toBe("high-asr");
    expect(yi?.parts[0]).toMatchObject({ lang: "yi", dir: "rtl" });
  });
});

// ---- the client module ----------------------------------------------------------------------

interface FakeAudio extends HTMLAudioElement {
  fire(type: string): void;
}

function fakeAudio(): FakeAudio {
  const a = document.createElement("audio") as FakeAudio;
  let paused = true;
  Object.defineProperty(a, "paused", { get: () => paused });
  a.fire = (type: string) => {
    if (type === "play") paused = false;
    if (type === "pause") paused = true;
    a.dispatchEvent(new Event(type));
  };
  return a;
}

interface Fixture {
  root: HTMLDetailsElement;
  player: TranscriptPlayer & { pos: number; seekGlobal: Mock<(g: number, play: boolean) => void> };
  audio: FakeAudio;
  fetch: Mock<(url: string) => Promise<Response>>;
}

const PARTS_ONE = [{ n: 1, id: "rec-a", offset: 0, has: true, lang: "yi", dir: "rtl" }];
const PARTS_TWO = [
  { n: 1, id: "rec-a", offset: 0, has: true, lang: "yi", dir: "rtl" },
  { n: 2, id: "rec-b", offset: 600, has: false, lang: "yi", dir: "rtl" },
];

function fixture(parts: unknown[], body: (url: string) => unknown = () => file("rec-a")): Fixture {
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
  document.body.innerHTML = `
    <details class="transcript" data-src="/transcript/" data-parts='${JSON.stringify(parts)}'
      data-l-region="Transcript" data-l-gap="A few words are missing here." data-l-part="Part {n}"
      data-l-none="No transcript for this part." data-l-back="Back to the current place" data-l-loading="Loading the transcript"
      data-l-failed="The transcript could not be loaded." data-l-retry="Try again" data-l-play="Play from {time}"
      data-l-play-part="Play from {time} (part {part})">
      <summary>Transcript</summary>
      <div class="transcript-body">
        <p class="transcript-note">Note</p>
        <p class="transcript-open"><a class="transcript-analyze" href="https://analyze.example/en/s/x?tab=transcript">Open</a></p>
        <div class="transcript-panel"></div>
      </div>
    </details>`;
  const root = document.querySelector<HTMLDetailsElement>("details.transcript")!;
  const audio = fakeAudio();
  const player = {
    pos: 0,
    now() {
      return player.pos;
    },
    // As the page's player: a seek with `play` starts playback.
    seekGlobal: vi.fn((g: number, play: boolean) => {
      player.pos = g;
      if (play && audio.paused) audio.fire("play");
    }),
    audios: [audio],
  };
  const fetch = vi.fn(async (url: string) => {
    const b = body(url);
    return b === undefined ? new Response("nope", { status: 404 }) : new Response(JSON.stringify(b), { status: 200 });
  });
  return { root, player, audio, fetch };
}

async function open(f: Fixture) {
  const h = initTranscript(f.root, f.player, window, f.fetch);
  f.root.open = true;
  f.root.dispatchEvent(new Event("toggle"));
  await h.loading();
  return h;
}

/** Lays out every `[data-cue]` at 20px rows from the top of the area (jsdom has no layout). */
function layout(scroll: HTMLElement, height = 200) {
  let top = 0;
  Object.defineProperty(scroll, "clientHeight", { configurable: true, get: () => height });
  Object.defineProperty(scroll, "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });
  scroll.scrollTo = ((o: ScrollToOptions) => {
    top = Math.max(0, o.top ?? top);
  }) as typeof scroll.scrollTo;
  scroll.getBoundingClientRect = () => ({ top: 0, bottom: height, height, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON() {} });
  Array.from(scroll.querySelectorAll<HTMLElement>("[data-cue]")).forEach((el, i) => {
    el.getBoundingClientRect = () => {
      const y = i * 20 - top;
      return { top: y, bottom: y + 18, height: 18, left: 0, right: 0, width: 0, x: 0, y, toJSON() {} };
    };
  });
}

let reduced = false;
beforeEach(() => {
  reduced = false;
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes("reduce") }) as MediaQueryList) as typeof window.matchMedia;
});
afterEach(() => {
  document.body.innerHTML = "";
});

describe("the client module", () => {
  it("fetches nothing until the first open, then each part once", async () => {
    const f = fixture(PARTS_ONE);
    const h = initTranscript(f.root, f.player, window, f.fetch);
    expect(f.fetch).not.toHaveBeenCalled();
    expect(h.loading()).toBeNull();
    f.root.open = true;
    f.root.dispatchEvent(new Event("toggle"));
    await h.loading();
    f.root.open = false;
    f.root.dispatchEvent(new Event("toggle"));
    f.root.open = true;
    f.root.dispatchEvent(new Event("toggle"));
    expect(f.fetch.mock.calls).toEqual([["/transcript/rec-a.json"]]);
  });

  it("renders paragraphs of phrases in the file's direction, with a time button each", async () => {
    const cues: [number, number, string][] = [];
    for (let t = 0; t < 100; t += 5) cues.push([t, t + 4, `phrase ${t}.`]);
    const f = fixture(PARTS_ONE, () => file("rec-a", { cues }));
    await open(f);
    const area = f.root.querySelector<HTMLElement>(".transcript-scroll")!;
    expect(area.getAttribute("role")).toBe("region");
    expect(area.getAttribute("aria-label")).toBe("Transcript");
    expect(area.tabIndex).toBe(0);
    const flow = area.querySelector<HTMLElement>(".transcript-flow")!;
    expect([flow.lang, flow.dir]).toEqual(["yi", "rtl"]);
    const paras = area.querySelectorAll(".transcript-para");
    expect(paras.length).toBeGreaterThan(1);
    expect(area.querySelectorAll("[data-cue]").length).toBe(20);
    const btn = paras[1]!.querySelector<HTMLButtonElement>("button.transcript-time")!;
    expect(btn.lang).toBe("en");
    expect(btn.getAttribute("aria-label")).toMatch(/^Play from ⁦\d+:\d\d⁩$/);
    expect(btn.querySelector("bdi")?.dir).toBe("ltr");
    // Only the paragraph buttons are tab stops; phrases are plain spans.
    expect(area.querySelectorAll("button.transcript-time").length).toBe(paras.length);
  });

  it("marks a flagged gap and shows a line for a part with no text", async () => {
    const f = fixture(PARTS_TWO, () => file("rec-a", { gaps: [[4.5, 4.9]] }));
    await open(f);
    expect(f.fetch.mock.calls).toEqual([["/transcript/rec-a.json"]]);
    const heads = [...f.root.querySelectorAll(".transcript-part-head")].map((h) => h.textContent);
    expect(heads).toEqual(["Part 1", "Part 2"]);
    const gap = f.root.querySelector<HTMLElement>(".transcript-gap")!;
    expect(gap.textContent).toContain("A few words are missing here.");
    expect([gap.lang, gap.dir]).toEqual(["en", "ltr"]);
    expect(f.root.querySelector(".transcript-none")?.textContent).toBe("No transcript for this part.");
    expect(f.root.querySelector("button.transcript-time")?.getAttribute("aria-label")).toBe("Play from ⁦0:00⁩ (part 1)");
    // The summary is not a heading: a hidden h2 sits above the parts' h3s.
    const h2 = f.root.querySelector(".transcript-scroll > h2");
    expect(h2?.textContent).toBe("Transcript");
    expect(h2?.classList.contains("visually-hidden")).toBe(true);
  });

  it("seeks a gap marker no earlier than the start of its own part", async () => {
    const parts = [
      { n: 1, id: "rec-a", offset: 0, has: false, lang: "yi", dir: "rtl" },
      { n: 2, id: "rec-b", offset: 600, has: true, lang: "yi", dir: "rtl" },
    ];
    const f = fixture(parts, () => file("rec-b", { cues: [[2, 4, "one"]], gaps: [[0.5, 1.5]] }));
    await open(f);
    f.root.querySelector<HTMLButtonElement>(".transcript-gap button.transcript-time")!.click();
    expect(f.player.seekGlobal).toHaveBeenLastCalledWith(600, true);
  });

  it("plays from a phrase 1.5 s early (not before the recording) and keeps it lit until reached", async () => {
    const f = fixture(PARTS_ONE, () => file("rec-a", { cues: [[0, 4, "one"], [5, 9, "two"], [10, 14, "three"]] }));
    await open(f);
    const spans = [...f.root.querySelectorAll<HTMLElement>("[data-cue]")];
    spans[2]!.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(f.player.seekGlobal).toHaveBeenLastCalledWith(8.5, true);
    // The position (8.5) is inside "two", but the clicked phrase stays the active one.
    expect(spans[2]!.getAttribute("aria-current")).toBe("true");
    expect(spans[1]!.hasAttribute("aria-current")).toBe(false);
    f.player.pos = 10.2;
    f.audio.fire("timeupdate");
    expect(spans[2]!.getAttribute("aria-current")).toBe("true");
    f.player.pos = 16;
    f.audio.fire("timeupdate");
    expect(spans[2]!.getAttribute("aria-current")).toBe("true");
    // Phrase one: never before the recording's start.
    spans[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(f.player.seekGlobal).toHaveBeenLastCalledWith(0, true);
    // A modifier key leaves the click alone.
    f.player.seekGlobal.mockClear();
    spans[1]!.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, ctrlKey: true }));
    expect(f.player.seekGlobal).not.toHaveBeenCalled();
    // So does a click that ends a text selection.
    const range = document.createRange();
    range.selectNodeContents(spans[1]!);
    window.getSelection()!.addRange(range);
    spans[1]!.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    expect(f.player.seekGlobal).not.toHaveBeenCalled();
    window.getSelection()!.removeAllRanges();
    // The paragraph button plays from its first phrase.
    f.root.querySelector<HTMLButtonElement>("button.transcript-time")!.click();
    expect(f.player.seekGlobal).toHaveBeenLastCalledWith(0, true);
  });

  it("follows while playing, pauses on a reader's scroll and resumes from the button", async () => {
    const cues: [number, number, string][] = Array.from({ length: 40 }, (_, i) => [i * 2, i * 2 + 1.5, `w${i}`]);
    const f = fixture(PARTS_ONE, () => file("rec-a", { cues }));
    await open(f);
    const area = f.root.querySelector<HTMLElement>(".transcript-scroll")!;
    layout(area);
    const back = f.root.querySelector<HTMLButtonElement>(".transcript-back")!;
    f.audio.fire("play");
    // Phrase 4 at 80px of 200: inside the 20%–65% band, nothing moves.
    f.player.pos = 8;
    f.audio.fire("timeupdate");
    expect(area.scrollTop).toBe(0);
    // Phrase 10 at 200px: out of the band, put at 30% (60px).
    f.player.pos = 20;
    f.audio.fire("timeupdate");
    expect(area.scrollTop).toBe(140);
    expect(back.hidden).toBe(true);
    // The reader scrolls: follow stops and the button shows, pointing back up.
    area.dispatchEvent(new Event("wheel"));
    area.scrollTop = 600;
    f.player.pos = 24;
    f.audio.fire("timeupdate");
    expect(area.scrollTop).toBe(600);
    expect(back.hidden).toBe(false);
    expect(back.textContent).toContain("↑");
    back.focus();
    back.click();
    expect(area.scrollTop).toBe(240 - 60);
    expect(back.hidden).toBe(true);
    // The button hid itself: keyboard focus stays in the region instead of dropping to <body>.
    expect(document.activeElement).toBe(area);
    f.player.pos = 40;
    f.audio.fire("timeupdate");
    expect(area.scrollTop).toBe(400 - 60);
  });

  it("marks nothing and never offers the button before the shiur is started (as in Analyze)", async () => {
    const cues: [number, number, string][] = Array.from({ length: 40 }, (_, i) => [i * 2, i * 2 + 1.5, `w${i}`]);
    const f = fixture(PARTS_ONE, () => file("rec-a", { cues }));
    await open(f);
    const area = f.root.querySelector<HTMLElement>(".transcript-scroll")!;
    layout(area);
    const back = f.root.querySelector<HTMLButtonElement>(".transcript-back")!;
    area.dispatchEvent(new Event("wheel"));
    area.scrollTop = 600;
    area.dispatchEvent(new Event("scroll"));
    f.audio.fire("timeupdate");
    expect(back.hidden).toBe(true);
    expect(area.querySelector("[aria-current]")).toBeNull();
    // Once it plays, the position counts: the reader's scroll left follow off, so the button shows.
    f.audio.fire("play");
    expect(area.querySelector("[aria-current]")?.getAttribute("data-cue")).toBe("0");
    expect(back.hidden).toBe(false);
  });

  it("never scrolls by itself with reduced motion; the button shows when the phrase is out of view", async () => {
    reduced = true;
    const cues: [number, number, string][] = Array.from({ length: 40 }, (_, i) => [i * 2, i * 2 + 1.5, `w${i}`]);
    const f = fixture(PARTS_ONE, () => file("rec-a", { cues }));
    await open(f);
    const area = f.root.querySelector<HTMLElement>(".transcript-scroll")!;
    layout(area);
    const back = f.root.querySelector<HTMLButtonElement>(".transcript-back")!;
    f.audio.fire("play");
    f.player.pos = 8;
    f.audio.fire("timeupdate");
    expect(back.hidden).toBe(true);
    f.player.pos = 40;
    f.audio.fire("timeupdate");
    expect(area.scrollTop).toBe(0);
    expect(back.hidden).toBe(false);
    expect(back.textContent).toContain("↓");
    back.click();
    expect(area.scrollTop).toBe(400 - 60);
    expect(back.hidden).toBe(true);
  });

  it("shows one line and a retry button when a file cannot be loaded", async () => {
    let ok = false;
    const f = fixture(PARTS_ONE, () => (ok ? file("rec-a") : undefined));
    const h = await open(f);
    expect(f.root.querySelector(".transcript-status")?.textContent).toBe("The transcript could not be loaded.");
    expect(f.root.querySelector(".transcript-scroll")).toBeNull();
    ok = true;
    const retry = f.root.querySelector<HTMLButtonElement>(".transcript-retry")!;
    retry.focus();
    retry.click();
    // The button is gone with the old content; focus moves to the new status line, then the text.
    expect(document.activeElement?.classList.contains("transcript-status")).toBe(true);
    await h.loading();
    expect(f.root.querySelector(".transcript-scroll")).not.toBeNull();
    expect(document.activeElement).toBe(f.root.querySelector(".transcript-scroll"));
    expect(f.fetch).toHaveBeenCalledTimes(2);
  });

  it("rejects a file of another recording or shape", async () => {
    const f = fixture(PARTS_ONE, () => file("rec-other"));
    await open(f);
    expect(f.root.querySelector(".transcript-status")?.textContent).toBe("The transcript could not be loaded.");
  });

  it("puts the listener's position on the Analyze link when it is followed", async () => {
    const f = fixture(PARTS_ONE);
    await open(f);
    const a = f.root.querySelector<HTMLAnchorElement>("a.transcript-analyze")!;
    a.addEventListener("click", (e) => e.preventDefault());
    f.player.pos = 754.4;
    a.click();
    expect(a.href).toBe("https://analyze.example/en/s/x?tab=transcript&t=754");
  });
});
