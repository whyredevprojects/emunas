// @vitest-environment jsdom
/**
 * The play buttons of "this week" (scripts/week-player.ts) and their listening statistics
 * (scripts/week-stats.ts): the pure helpers, and the script on a small page whose `<audio>` is
 * driven by hand (jsdom does not play media: `play`/`pause` are stubbed to fire the events).
 */
import { AUDIO_VERSION_KEY } from "@emunas/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clock, initWeekPlayer, timeLine, trackUrl } from "../src/scripts/week-player.ts";

const sent: { name: string; props: Record<string, unknown> }[] = [];
const onceKeys = new Set<string>();
const hides: (() => void)[] = [];
vi.mock("../src/lib/stats.client.ts", () => ({
  withStats: (fn: (t: unknown) => void) =>
    fn({
      track: (name: string, props: Record<string, unknown>) => sent.push({ name, props }),
      once: (key: string, name: string, props: Record<string, unknown>) => {
        if (onceKeys.has(key)) return;
        onceKeys.add(key);
        sent.push({ name, props });
      },
      beforeHide: (fn: () => void) => hides.push(fn),
    }),
}));

describe("helpers", () => {
  it("formats a clock", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(75.9)).toBe("1:15");
    expect(clock(3723)).toBe("1:02:03");
    expect(clock(Number.NaN)).toBe("0:00");
    expect(clock(-5)).toBe("0:00");
  });

  it("shows elapsed / length, or the elapsed time alone while the length is unknown", () => {
    expect(timeLine(192, 3364)).toBe("3:12 / 56:04");
    expect(timeLine(5, Number.NaN)).toBe("0:05");
    expect(timeLine(5, Infinity)).toBe("0:05");
  });

  it("plays the improved copy only when chosen and present", () => {
    const b = { dataset: { src: "https://m/o.mp3", cleaned: "https://m/c.mp3" } as DOMStringMap };
    expect(trackUrl(b, false)).toBe("https://m/o.mp3");
    expect(trackUrl(b, true)).toBe("https://m/c.mp3");
    expect(trackUrl({ dataset: { src: "https://m/o.mp3" } as DOMStringMap }, true)).toBe("https://m/o.mp3");
  });
});

/** A "this week" block with two titles (one in two blocks), a title with no recording, and a day template. */
function page(): void {
  const row = (rec: string, n: string) =>
    `<li data-lang="yi"><button type="button" class="week-play" aria-pressed="false" data-rec="${rec}" data-src="https://m/${rec}.mp3" data-cleaned="https://m/fixed/${rec}.mp3">Play</button><a href="/en/shiur/${n}/">${n}</a></li>`;
  document.body.innerHTML = `
    <section data-this-week data-week-date="2026-12-14">
      <div data-week-grid>
        <section class="occasion"><ul data-langs="yi">${row("r1", "a")}${row("r2", "b")}<li data-lang="yi"><a href="/en/shiur/c/">c</a></li></ul></section>
        <section class="occasion"><ul data-langs="yi">${row("r1", "a")}</ul></section>
      </div>
      <template data-week-block="x"><section class="occasion"><ul data-langs="yi">${row("r3", "d")}</ul></section></template>
    </section>`;
}

/** Makes `play`/`pause` on every audio element fire their events, as a browser would. */
function stubMedia(): void {
  Object.defineProperty(HTMLMediaElement.prototype, "paused", { configurable: true, get(this: { _p?: boolean }) { return this._p ?? true; } });
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement & { _p?: boolean }) {
    this._p = false;
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function (this: HTMLMediaElement & { _p?: boolean }) {
    if (this._p === false) {
      this._p = true;
      this.dispatchEvent(new Event("pause"));
    }
  };
}

const pressed = () => [...document.querySelectorAll<HTMLButtonElement>("button.week-play")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset["rec"]);
const button = (rec: string, i = 0) => document.querySelectorAll<HTMLButtonElement>(`button.week-play[data-rec="${rec}"]`)[i]!;
const audio = () => document.querySelector<HTMLAudioElement>("[data-this-week] audio");

describe("the player", () => {
  beforeEach(() => {
    stubMedia();
    page();
  });
  afterEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
  });

  it("marks the block, and makes one hidden audio element on the first press", () => {
    initWeekPlayer(document, window);
    expect(document.querySelector("[data-this-week]")!.hasAttribute("data-week-player")).toBe(true);
    expect(audio()).toBeNull();
    button("r1").click();
    const a = audio()!;
    expect(a.hidden).toBe(true);
    expect(a.getAttribute("src")).toBe("https://m/r1.mp3");
    expect(a.dataset["rec"]).toBe("r1");
    expect(a.preload).toBe("none");
    // the same shiur in both blocks shows as playing in both
    expect(pressed()).toEqual(["r1", "r1"]);
    button("r1", 1).click();
    expect(pressed()).toEqual([]);
    expect(document.querySelectorAll("[data-this-week] audio")).toHaveLength(1);
  });

  it("plays one at a time: another title switches the one player", () => {
    initWeekPlayer(document, window);
    button("r1").click();
    button("r2").click();
    expect(audio()!.getAttribute("src")).toBe("https://m/r2.mp3");
    expect(pressed()).toEqual(["r2"]);
    expect(document.querySelectorAll("audio")).toHaveLength(1);
  });

  it("shows elapsed / length on the playing row", () => {
    initWeekPlayer(document, window);
    button("r2").click();
    const a = audio()!;
    Object.defineProperty(a, "currentTime", { configurable: true, value: 192 });
    Object.defineProperty(a, "duration", { configurable: true, value: 3364 });
    a.dispatchEvent(new Event("timeupdate"));
    const time = document.querySelector(".week-time")!;
    expect(time.textContent).toBe("3:12 / 56:04");
    expect(time.closest("li")).toBe(button("r2").closest("li"));
    expect(time.getAttribute("dir")).toBe("ltr");
  });

  it("works for a day swapped in from a template (delegated clicks)", () => {
    initWeekPlayer(document, window);
    const grid = document.querySelector("[data-week-grid]")!;
    const t = document.querySelector<HTMLTemplateElement>("template[data-week-block]")!;
    grid.replaceChildren(t.content.cloneNode(true));
    button("r3").click();
    expect(audio()!.getAttribute("src")).toBe("https://m/r3.mp3");
    expect(pressed()).toEqual(["r3"]);
  });

  it("plays the improved copy when the reader chose it, and the original when that fails", () => {
    localStorage.setItem(AUDIO_VERSION_KEY, "cleaned");
    initWeekPlayer(document, window);
    button("r1").click();
    const a = audio()!;
    expect(a.getAttribute("src")).toBe("https://m/fixed/r1.mp3");
    a.dispatchEvent(new Event("error"));
    expect(a.getAttribute("src")).toBe("https://m/r1.mp3");
  });

  it("ignores clicks elsewhere and does nothing without the block", () => {
    initWeekPlayer(document, window);
    document.querySelector<HTMLLIElement>("li")!.click();
    expect(audio()).toBeNull();
    document.body.innerHTML = "<p>no block</p>";
    expect(() => initWeekPlayer(document, window)).not.toThrow();
  });
});

describe("the listening statistics", () => {
  beforeEach(() => {
    stubMedia();
    sent.length = 0;
    onceKeys.clear();
    hides.length = 0;
  });

  it("counts play_start once per recording from this-week, the listened seconds of the recording that was playing, and the end", async () => {
    const { weekStats, WEEK_FROM } = await import("../src/scripts/week-stats.ts");
    expect(WEEK_FROM).toBe("this-week");
    const a = document.createElement("audio");
    weekStats(a);
    let pos = 0;
    Object.defineProperty(a, "currentTime", { configurable: true, get: () => pos });
    Object.defineProperty(a, "duration", { configurable: true, value: 100 });
    a.dataset["rec"] = "r1";
    a.setAttribute("src", "https://m/r1.mp3");
    void a.play();
    for (pos = 0; pos <= 30; pos += 1) a.dispatchEvent(new Event("timeupdate"));
    // switching: the pause is counted for r1, then r2 starts
    a.pause();
    a.dataset["rec"] = "r2";
    a.dataset["cleaned"] = "https://m/fixed/r2.mp3";
    a.setAttribute("src", "https://m/fixed/r2.mp3");
    pos = 0;
    void a.play();
    a.dispatchEvent(new Event("ended"));
    a.pause();
    void a.play();
    expect(sent).toEqual([
      { name: "play_start", props: { id: "r1", version: "o", resume: false, from: "this-week" } },
      { name: "listen_milestone", props: { id: "r1", pct: 25 } },
      { name: "listen", props: { id: "r1", sec: 30 } },
      { name: "play_start", props: { id: "r2", version: "c", resume: false, from: "this-week" } },
      { name: "listen_end", props: { id: "r2" } },
    ]);
    expect(hides).toHaveLength(1);
  });
});
