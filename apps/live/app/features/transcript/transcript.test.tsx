// @vitest-environment jsdom
/**
 * The Transcript tab (docs/sites/transcript-view-design.md §2, §7 tests), rendered directly: the room never
 * shows it while TRANSCRIPT_VIEW is false (`transcript-room.test.tsx` covers the room with the flag
 * on). Contract, loading, strings, play from here, the pinned phrase, direction, parts, failure and
 * retry, follow, reduced motion. Synthetic fixture text only.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UI_LANGS } from "@emunas/i18n";
import { findMetaComments } from "@emunas/corpus-guard";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TRANSCRIPT_VIEW } from "../../config/feature-flags.ts";
import type { RoomContext } from "../listening-room/context.ts";
import type { ShiurFile } from "../listening-room/data.ts";
import { availableTabs } from "../listening-room/tabs.tsx";
import { roomT } from "../listening-room/strings.ts";
import { clone, misc01, tvbb } from "../listening-room/test-fixtures.ts";
import { hasTranscriptText, parsePublicTranscript, transcriptPath, type PublicTranscriptFile } from "./contract.ts";
import { TRANSCRIPT_TABLES, transcriptEn } from "./strings.ts";
import { TRANSCRIPT_CLASSES } from "./styles.ts";
import { TranscriptTab } from "./TranscriptTab.tsx";
import { configureTranscriptFetch, loadTranscripts } from "./use-transcripts.ts";

const file = (id: string, cues: [number, number, string][], over: Partial<PublicTranscriptFile> = {}): PublicTranscriptFile => ({
  schemaVersion: 1,
  recordingId: id,
  quality: "high-asr",
  lang: "yi",
  version: "0123456789abcdef",
  cues,
  gaps: [],
  ...over,
});

/** A copy of `shiur` whose listed recordings are stamped as having text. */
function withText(shiur: ShiurFile, ids: readonly string[]): ShiurFile {
  const s = clone(shiur);
  for (const r of s.recordings) r.transcript = { eligible: ids.includes(r.id) };
  return s;
}

function serve(files: Record<string, PublicTranscriptFile | number>): string[] {
  const calls: string[] = [];
  configureTranscriptFetch(async (input) => {
    calls.push(input);
    const id = input.slice("/data/transcript/".length, -".json".length);
    const f = files[id];
    if (f === undefined) return new Response("", { status: 404 });
    if (typeof f === "number") return new Response("", { status: f });
    return new Response(JSON.stringify(f));
  });
  return calls;
}

function roomOf(shiur: ShiurFile, over: Partial<RoomContext> = {}): RoomContext {
  return {
    ui: "en",
    rt: roomT(over.ui ?? "en"),
    shiur,
    info: {} as RoomContext["info"],
    reading: "en",
    now: null,
    playing: false,
    start: 0,
    focusedMoment: null,
    skippedKinds: new Set(),
    playAt: vi.fn(),
    playable: true,
    ...over,
  };
}

afterEach(() => {
  cleanup();
  configureTranscriptFetch(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const [rec0, rec1] = tvbb.recordings as [ShiurFile["recordings"][number], ShiurFile["recordings"][number]];
const misc = misc01.recordings[0]!;

describe("contract", () => {
  it("parses only the public shape for the named recording", () => {
    const f = file("y-a", [[0, 2, "synthetic"]]);
    expect(parsePublicTranscript(f, "y-a")).toEqual(f);
    expect(parsePublicTranscript(f, "y-b")).toBeNull();
    expect(parsePublicTranscript({ ...f, gaps: undefined }, "y-a")).toBeNull();
    expect(parsePublicTranscript("<!doctype html>", "y-a")).toBeNull();
    expect(transcriptPath("y-a")).toBe("/data/transcript/y-a.json");
    expect(transcriptPath("../x")).toBeNull();
  });

  it("reads the stamp from the shiur file", () => {
    expect(hasTranscriptText(tvbb)).toBe(false);
    expect(hasTranscriptText(withText(tvbb, [rec1.id]))).toBe(true);
  });

  it("loads every listed file and rejects when one is missing, HTML or malformed", async () => {
    serve({ "y-ok": file("y-ok", [[0, 1, "synthetic"]]) });
    expect([...(await loadTranscripts(["y-ok"])).keys()]).toEqual(["y-ok"]);
    await expect(loadTranscripts(["y-ok", "y-missing"])).rejects.toThrow();
    configureTranscriptFetch(async () => new Response("<!doctype html><html></html>"));
    await expect(loadTranscripts(["y-html"])).rejects.toThrow();
  });
});

describe("strings", () => {
  it("every language has every key and none judges the shiur (the guard's term list)", () => {
    const keys = Object.keys(transcriptEn).sort();
    for (const ui of UI_LANGS) {
      const table = TRANSCRIPT_TABLES[ui];
      expect(Object.keys(table).sort(), ui).toEqual(keys);
      for (const [k, v] of Object.entries(table)) expect(findMetaComments(String(v)), `${ui} ${k}`).toEqual([]);
    }
  });

  it("the stylesheet defines exactly the listed classes", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const css = readFileSync(join(here, "Transcript.module.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const classes = [...new Set([...css.matchAll(/\.([a-zA-Z][a-zA-Z0-9]*)\b/g)].map((m) => m[1]!))].sort();
    expect(classes).toEqual([...TRANSCRIPT_CLASSES].sort());
  });
});

describe("Transcript tab", () => {
  it("is not offered by the room while the flag is off, even for a stamped shiur", () => {
    expect(TRANSCRIPT_VIEW).toBe(false);
    expect(availableTabs(roomOf(withText(tvbb, [rec0.id, rec1.id])))).not.toContain("transcript");
  });

  it("fetches the stamped recordings only, then shows heading, note and paragraphs", async () => {
    const shiur = withText(misc01, [misc.id]);
    const calls = serve({ [misc.id]: file(misc.id, [[0, 4, "synthetic one."], [4, 9, "synthetic two"]], { lang: "en" }) });
    render(<TranscriptTab room={roomOf(shiur)} />);
    expect(screen.getByText("Loading the transcript")).toBeTruthy();
    await screen.findByText("synthetic one.");
    expect(calls).toEqual([`/data/transcript/${misc.id}.json`]);
    expect(screen.getByRole("heading", { name: "Transcript" })).toBeTruthy();
    expect(screen.getByText(/A machine transcript of the recording/)).toBeTruthy();
    const region = screen.getByRole("region", { name: "Transcript" });
    expect(region.getAttribute("tabindex")).toBe("0");
    // One paragraph, one time button, phrases are not buttons.
    expect(region.querySelectorAll("[data-tx-paragraph]")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /^Play from/ })).toHaveLength(1);
    expect(region.querySelectorAll("[data-cue]")).toHaveLength(2);
    // Only one recording: no part heading.
    expect(screen.queryByText(/^Part /)).toBeNull();
  });

  it("a phrase click plays from 1.5 s before it with no end, and the phrase stays lit until reached", async () => {
    const shiur = withText(tvbb, [rec1.id]);
    serve({ [rec1.id]: file(rec1.id, [[0.5, 2, "synthetic first"], [10, 16, "synthetic second"], [16, 20, "synthetic third"]]) });
    const room = roomOf(shiur, { now: rec1.offset + 4 });
    const { rerender } = render(<TranscriptTab room={room} />);
    const second = await screen.findByText("synthetic second");
    const first = screen.getByText("synthetic first");
    expect(first.getAttribute("aria-current")).toBe("true");
    act(() => {
      fireEvent.click(second);
    });
    expect(room.playAt).toHaveBeenCalledWith(rec1.offset + 10 - 1.5);
    expect((room.playAt as ReturnType<typeof vi.fn>).mock.calls[0]).toHaveLength(1);
    // The engine is at start − 1.5: the clicked phrase stays the active one.
    rerender(<TranscriptTab room={{ ...room, now: rec1.offset + 8.6 }} />);
    expect(second.getAttribute("aria-current")).toBe("true");
    expect(first.getAttribute("aria-current")).toBeNull();
    rerender(<TranscriptTab room={{ ...room, now: rec1.offset + 17 }} />);
    expect(screen.getByText("synthetic third").getAttribute("aria-current")).toBe("true");
    // The lead-in never reaches before the recording's start.
    act(() => {
      fireEvent.click(first);
    });
    expect(room.playAt).toHaveBeenLastCalledWith(rec1.offset);
  });

  it("ignores a phrase click with a modifier, after a selection, or when nothing plays", async () => {
    const shiur = withText(misc01, [misc.id]);
    serve({ [misc.id]: file(misc.id, [[5, 9, "synthetic phrase"]]) });
    const room = roomOf(shiur);
    const { rerender } = render(<TranscriptTab room={room} />);
    const phrase = await screen.findByText("synthetic phrase");
    fireEvent.click(phrase, { ctrlKey: true });
    vi.spyOn(globalThis, "getSelection").mockReturnValue({ isCollapsed: false } as Selection);
    fireEvent.click(phrase);
    vi.restoreAllMocks();
    rerender(<TranscriptTab room={{ ...room, playable: false }} />);
    fireEvent.click(phrase);
    expect(room.playAt).not.toHaveBeenCalled();
  });

  it("the paragraph button plays with the lead-in", async () => {
    const shiur = withText(misc01, [misc.id]);
    serve({ [misc.id]: file(misc.id, [[65, 70, "synthetic phrase"]]) });
    const room = roomOf(shiur);
    render(<TranscriptTab room={room} />);
    const button = await screen.findByRole("button", { name: "Play from 1:05" });
    expect(button.textContent).toBe("1:05");
    fireEvent.click(button);
    expect(room.playAt).toHaveBeenCalledWith(65 - 1.5);
  });

  it("an RTL text block inside an LTR interface, and an LTR one inside an RTL interface", async () => {
    serve({ [rec1.id]: file(rec1.id, [[0, 2, "synthetic yi"]], { lang: "yi" }), [misc.id]: file(misc.id, [[0, 2, "synthetic en"]], { lang: "en" }) });
    render(<TranscriptTab room={roomOf(withText(tvbb, [rec1.id]))} />);
    const yi = (await screen.findByText("synthetic yi")).closest("[lang]")!;
    expect([yi.getAttribute("lang"), yi.getAttribute("dir")]).toEqual(["yi", "rtl"]);
    // The time button's name is English: it is marked as the interface's language, not the text's.
    expect(screen.getByRole("button", { name: /^Play from/ }).closest("[lang]")!.getAttribute("lang")).toBe("en");
    cleanup();
    render(<TranscriptTab room={roomOf(withText(misc01, [misc.id]), { ui: "he" })} />);
    const en = (await screen.findByText("synthetic en")).closest("[lang]")!;
    expect([en.getAttribute("lang"), en.getAttribute("dir")]).toEqual(["en", "ltr"]);
    expect(en.querySelector("button")!.getAttribute("lang")).toBe("he");
    expect(screen.getByRole("heading", { name: "תמלול" })).toBeTruthy();
  });

  it("a null lang falls back to the shiur's language", async () => {
    const shiur = withText(misc01, [misc.id]);
    serve({ [misc.id]: file(misc.id, [[0, 2, "synthetic null"]], { lang: null }) });
    render(<TranscriptTab room={roomOf(shiur, { ui: "yi" })} />);
    const block = (await screen.findByText("synthetic null")).closest("[lang]")!;
    expect([block.getAttribute("lang"), block.getAttribute("dir")]).toEqual([misc01.lang, misc01.lang === "yi" ? "rtl" : "ltr"]);
  });

  it("partial eligibility: one section per part, the part without text says so", async () => {
    serve({ [rec1.id]: file(rec1.id, [[0, 2, "synthetic part two"]]) });
    render(<TranscriptTab room={roomOf(withText(tvbb, [rec1.id]))} />);
    await screen.findByText("synthetic part two");
    expect(screen.getByRole("heading", { name: "Part 1" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Part 2" })).toBeTruthy();
    const none = document.querySelectorAll("[data-tx-no-text]");
    expect(none).toHaveLength(1);
    expect(none[0]!.closest("[data-recording]")!.getAttribute("data-recording")).toBe(rec0.id);
    expect(none[0]!.textContent).toBe("No transcript for this part.");
  });

  it("marks a flagged gap with a muted line and a time button that plays it", async () => {
    const shiur = withText(misc01, [misc.id]);
    serve({ [misc.id]: file(misc.id, [[0, 5, "synthetic a"], [20, 25, "synthetic b"]], { gaps: [[6, 18]], quality: "reviewed" }) });
    const room = roomOf(shiur);
    render(<TranscriptTab room={room} />);
    await screen.findByText("synthetic a");
    expect(screen.getByText(/checked by a person/)).toBeTruthy();
    const gap = document.querySelector("[data-tx-gap]")!;
    expect(gap.textContent).toContain("A few words are missing here.");
    fireEvent.click(gap.querySelector("button")!);
    expect(room.playAt).toHaveBeenCalledWith(6 - 1.5);
    expect(document.querySelectorAll("[data-tx-paragraph]")).toHaveLength(2);
  });

  it("says when the transcript could not be loaded and tries again", async () => {
    const shiur = withText(misc01, [misc.id]);
    serve({ [misc.id]: 500 });
    render(<TranscriptTab room={roomOf(shiur)} />);
    await screen.findByText(/could not be loaded/);
    serve({ [misc.id]: file(misc.id, [[0, 2, "synthetic retry"]]) });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("synthetic retry");
  });
});

describe("follow", () => {
  /** Lays phrases out 50 px apart in a 200 px scroll area (band 40–130 px, target 60 px). */
  function layout(): void {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const cue = this.getAttribute("data-cue");
      const top = this.hasAttribute("data-tx-scroller") ? 0 : cue === null ? 0 : Number(cue) * 50 - (this.closest("[data-tx-scroller]")?.scrollTop ?? 0);
      const height = this.hasAttribute("data-tx-scroller") ? 200 : 20;
      return { top, bottom: top + height, height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
  }

  async function setup(reduced: boolean | { matches: boolean; listeners: Set<() => void> }) {
    if (typeof reduced === "object") {
      const mq = reduced;
      vi.stubGlobal(
        "matchMedia",
        (q: string) =>
          ({
            get matches() {
              return q.includes("reduce") && mq.matches;
            },
            media: q,
            addEventListener: (_: string, f: () => void) => mq.listeners.add(f),
            removeEventListener: (_: string, f: () => void) => mq.listeners.delete(f),
          }) as unknown as MediaQueryList,
      );
    } else if (reduced) vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q }) as MediaQueryList);
    layout();
    const shiur = withText(misc01, [misc.id]);
    const cues: [number, number, string][] = Array.from({ length: 10 }, (_, i) => [i * 5, i * 5 + 5, `synthetic cue ${i}`]);
    serve({ [misc.id]: file(misc.id, cues) });
    const room = roomOf(shiur, { now: 0, playing: true });
    const utils = render(<TranscriptTab room={room} />);
    await screen.findByText("synthetic cue 0");
    const scroller = document.querySelector<HTMLElement>("[data-tx-scroller]")!;
    Object.defineProperty(scroller, "scrollTop", { value: 0, writable: true });
    const scrollTo = vi.fn((o: ScrollToOptions) => {
      scroller.scrollTop = o.top ?? 0;
    });
    scroller.scrollTo = scrollTo as unknown as typeof scroller.scrollTo;
    const at = (now: number) => utils.rerender(<TranscriptTab room={{ ...room, now }} />);
    return { scroller, scrollTo, at };
  }

  it("scrolls only when the active phrase leaves the comfort band, then to 30%", async () => {
    const { scrollTo, at } = await setup(false);
    at(5); // cue 1 at 50 px: inside 40–130 px
    expect(scrollTo).not.toHaveBeenCalled();
    at(15); // cue 3 at 150 px: below the band, less than one area height away
    expect(scrollTo).toHaveBeenCalledWith({ top: 90, behavior: "smooth" });
  });

  it("a jump of more than one area height is instant", async () => {
    const { scrollTo, at } = await setup(false);
    at(45); // cue 9 at 450 px: 390 px away
    expect(scrollTo).toHaveBeenCalledWith({ top: 390, behavior: "auto" });
  });

  it("scroll events alone (our own scrolls) never pause follow", async () => {
    const { scroller, at } = await setup(false);
    at(15);
    act(() => {
      fireEvent.scroll(scroller);
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("button", { name: "Back to the current place" })).toBeNull();
  });

  it("a reader scroll pauses follow; the button scrolls back and resumes", async () => {
    const { scroller, scrollTo, at } = await setup(false);
    act(() => {
      fireEvent.wheel(scroller);
    });
    at(15);
    expect(scrollTo).not.toHaveBeenCalled();
    const back = screen.getByRole("button", { name: "Back to the current place" });
    act(() => {
      fireEvent.click(back);
    });
    expect(scrollTo).toHaveBeenCalledWith({ top: 90, behavior: "smooth" });
    expect(screen.queryByRole("button", { name: "Back to the current place" })).toBeNull();
    at(25); // cue 5 at 250 − 90 px: following again
    expect(scrollTo).toHaveBeenCalledTimes(2);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 190, behavior: "smooth" });
  });

  it("paused with the phrase in view, the button shows no arrow", async () => {
    const { scroller, at } = await setup(false);
    act(() => {
      fireEvent.wheel(scroller);
    });
    at(5);
    const back = screen.getByRole("button", { name: "Back to the current place" });
    expect(back.getAttribute("data-tx-back")).toBe("");
    expect(back.textContent).not.toMatch(/[↑↓]/);
  });

  it("with reduced motion it never scrolls by itself; the button jumps without animation", async () => {
    const { scrollTo, at } = await setup(true);
    at(20);
    at(45);
    expect(scrollTo).not.toHaveBeenCalled();
    const back = await waitFor(() => screen.getByRole("button", { name: "Back to the current place" }));
    expect(back.getAttribute("data-tx-back")).toBe("down");
    expect(back.textContent).toContain("↓");
    act(() => {
      fireEvent.click(back);
    });
    expect(scrollTo).toHaveBeenCalledWith({ top: 390, behavior: "auto" });
  });

  it("switching reduced motion on while the tab is open stops automatic scrolling at once", async () => {
    const mq = { matches: false, listeners: new Set<() => void>() };
    const { scrollTo, at } = await setup(mq);
    act(() => {
      mq.matches = true;
      for (const f of mq.listeners) f();
    });
    at(45);
    expect(scrollTo).not.toHaveBeenCalled();
    await waitFor(() => screen.getByRole("button", { name: "Back to the current place" }));
  });
});
