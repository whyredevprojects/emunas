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
  const row = (rec: string, n: string, extra = "") =>
    `<li data-lang="yi"${extra}><button type="button" class="week-play" data-shiur="${n}" data-rec="${rec}" data-src="https://m/${rec}.mp3" data-cleaned="https://m/fixed/${rec}.mp3"${rec === "r1" ? " data-whole" : ""}><span class="visually-hidden">Play</span></button><a href="/en/shiur/${n}/">${n}</a></li>`;
  document.body.innerHTML = `
    <section data-this-week data-week-date="2026-12-14" data-msg-play="Play" data-msg-pause="Pause">
      <div data-week-grid>
        <section class="occasion"><ul data-langs="yi">${row("r1", "a")}${row("r2", "b")}<li data-lang="yi"><a href="/en/shiur/c/">c</a></li></ul></section>
        <section class="occasion"><ul data-langs="yi">${row("r1", "a")}</ul></section>
      </div>
      <template data-week-block="x"><section class="occasion"><ul data-langs="yi">${row("r3", "d")}</ul></section></template>
    </section>`;
}

type Media = HTMLMediaElement & { _p?: boolean; _t?: number; _d?: number | undefined; _e?: MediaError | null };

/**
 * Media as a browser would drive it, by hand: `play` fires `play` and `playing`, `pause` fires
 * `pause`, a new `src` starts at 0 with no error, and `currentTime`, `duration` and `error` are
 * plain fields (`_t`, `_d`, `_e`) the tests set.
 */
function stubMedia(): void {
  const P = HTMLMediaElement.prototype;
  Object.defineProperty(P, "paused", { configurable: true, get(this: Media) { return this._p ?? true; } });
  Object.defineProperty(P, "ended", { configurable: true, get(this: Media) { return this._d !== undefined && (this._t ?? 0) >= this._d; } });
  Object.defineProperty(P, "currentTime", { configurable: true, get(this: Media) { return this._t ?? 0; }, set(this: Media, v: number) { this._t = v; } });
  Object.defineProperty(P, "duration", { configurable: true, get(this: Media) { return this._d ?? Number.NaN; } });
  Object.defineProperty(P, "error", { configurable: true, get(this: Media) { return this._e ?? null; } });
  Object.defineProperty(P, "src", {
    configurable: true,
    get(this: Media) { return this.getAttribute("src") ?? ""; },
    set(this: Media, v: string) {
      this.setAttribute("src", v);
      this._t = 0;
      this._d = undefined;
      this._e = null;
      this._p = true;
    },
  });
  P.play = function (this: Media) {
    this._p = false;
    this.dispatchEvent(new Event("play"));
    this.dispatchEvent(new Event("playing"));
    return Promise.resolve();
  };
  P.pause = function (this: Media) {
    if (this._p === false) {
      this._p = true;
      this.dispatchEvent(new Event("pause"));
    }
  };
}

const pressed = () => [...document.querySelectorAll<HTMLButtonElement>("button.week-play")].filter((b) => b.hasAttribute("data-playing")).map((b) => b.dataset["rec"]);
const button = (rec: string, i = 0) => document.querySelectorAll<HTMLButtonElement>(`button.week-play[data-rec="${rec}"]`)[i]!;
const audio = () => document.querySelector<HTMLAudioElement>("[data-this-week] audio") as Media | null;
/** The file's length becomes known. */
const load = (a: Media, d = 600) => {
  a._d = d;
  a.dispatchEvent(new Event("loadedmetadata"));
};
/** The file plays on to `t` seconds (its length known first). */
const reach = (a: Media, t: number, d = 600) => {
  if (a._d === undefined) load(a, d);
  a._t = t;
  a.dispatchEvent(new Event("timeupdate"));
};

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

  it("names the button Play or Pause, no pressed state", () => {
    initWeekPlayer(document, window);
    const label = () => button("r1").querySelector(".visually-hidden")!.textContent;
    expect(label()).toBe("Play");
    button("r1").click();
    expect(label()).toBe("Pause");
    expect(button("r1", 1).querySelector(".visually-hidden")!.textContent).toBe("Pause");
    expect(button("r2").querySelector(".visually-hidden")!.textContent).toBe("Play");
    expect(button("r1").hasAttribute("aria-pressed")).toBe(false);
    button("r1").click();
    expect(label()).toBe("Play");
  });

  it("plays one at a time: another title switches the one player", () => {
    initWeekPlayer(document, window);
    button("r1").click();
    button("r2").click();
    expect(audio()!.getAttribute("src")).toBe("https://m/r2.mp3");
    expect(pressed()).toEqual(["r2"]);
    expect(document.querySelectorAll("audio")).toHaveLength(1);
  });

  it("shows elapsed / length on the current row, marks it while playing or paused part way, and drops both at the end", () => {
    initWeekPlayer(document, window);
    button("r2").click();
    const a = audio()!;
    const row = button("r2").closest("li")!;
    expect(row.hasAttribute("data-playing")).toBe(true);
    reach(a, 192, 3364);
    const time = document.querySelector(".week-time")!;
    expect(time.textContent).toBe("3:12 / 56:04");
    expect(time.closest("li")).toBe(row);
    expect(time.getAttribute("dir")).toBe("ltr");
    a.pause();
    expect(row.hasAttribute("data-playing")).toBe(true);
    expect(document.querySelector(".week-time")).not.toBeNull();
    void a.play();
    reach(a, 3364);
    a.dispatchEvent(new Event("ended"));
    expect(row.hasAttribute("data-playing")).toBe(false);
    expect(document.querySelector(".week-time")).toBeNull();
  });

  it("keeps each row's place on the page, and writes and reads the shiur page's resume store", () => {
    localStorage.setItem("emunas:resume", JSON.stringify({ b: 300 }));
    initWeekPlayer(document, window);
    button("r1").click();
    const a = audio()!;
    reach(a, 120);
    // switching away keeps r1's place (also in the store: r1 is the whole shiur "a")
    button("r2").click();
    expect(JSON.parse(localStorage.getItem("emunas:resume")!)).toEqual({ b: 300, a: 120 });
    // r2 ("b") goes on from the store once its length is known
    load(a, 3000);
    expect(a.currentTime).toBe(300);
    reach(a, 310);
    button("r1").click();
    expect(JSON.parse(localStorage.getItem("emunas:resume")!)).toEqual({ a: 120, b: 310 });
    load(a, 600);
    expect(a.currentTime).toBe(120);
    // the place in the first 30 seconds is kept on the page only
    button("r2").click();
    load(a, 3000);
    reach(a, 20);
    button("r1").click();
    button("r2").click();
    load(a, 3000);
    expect(a.currentTime).toBe(20);
    // a whole shiur heard to the end leaves the store
    button("r1").click();
    load(a, 600);
    reach(a, 600);
    a.dispatchEvent(new Event("ended"));
    expect(Object.keys(JSON.parse(localStorage.getItem("emunas:resume")!))).not.toContain("a");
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

  it("plays the improved copy when the reader chose it, and the original from the same place when that fails", () => {
    localStorage.setItem(AUDIO_VERSION_KEY, "cleaned");
    initWeekPlayer(document, window);
    button("r1").click();
    const a = audio()!;
    expect(a.getAttribute("src")).toBe("https://m/fixed/r1.mp3");
    reach(a, 75);
    a._e = { code: 2 } as MediaError;
    a.dispatchEvent(new Event("error"));
    expect(a.getAttribute("src")).toBe("https://m/r1.mp3");
    load(a, 600);
    expect(a.currentTime).toBe(75);
  });

  it("loads a failed recording afresh on the next press", () => {
    initWeekPlayer(document, window);
    button("r2").click();
    const a = audio()!;
    a.pause();
    a._e = { code: 2 } as MediaError;
    a.dispatchEvent(new Event("error"));
    let loads = 0;
    const set = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src")!.set!;
    Object.defineProperty(a, "src", { configurable: true, get: () => a.getAttribute("src") ?? "", set: (v: string) => (loads++, set.call(a, v)) });
    button("r2").click();
    expect(loads).toBe(1);
    expect(a.error).toBeNull();
    expect(pressed()).toEqual(["r2"]);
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

  it("counts play_start once per recording from this-week (once it plays), the listened seconds of the recording that was playing, and the end", async () => {
    const { weekStats, WEEK_FROM } = await import("../src/scripts/week-stats.ts");
    expect(WEEK_FROM).toBe("this-week");
    const a = document.createElement("audio") as Media;
    weekStats(a);
    a.dataset["rec"] = "r1";
    a.src = "https://m/r1.mp3";
    a._d = 100;
    void a.play();
    for (let t = 0; t <= 30; t += 1) {
      a._t = t;
      a.dispatchEvent(new Event("timeupdate"));
    }
    // switching: the pause is counted for r1, then r2 starts
    a.pause();
    a.dataset["rec"] = "r2";
    a.dataset["cleaned"] = "https://m/fixed/r2.mp3";
    a.src = "https://m/fixed/r2.mp3";
    a._d = 100;
    void a.play();
    a.dispatchEvent(new Event("ended"));
    a.pause();
    void a.play();
    // r3's improved copy fails before it plays: play_start says the original
    a.pause();
    a.dataset["rec"] = "r3";
    a.dataset["cleaned"] = "https://m/fixed/r3.mp3";
    a.src = "https://m/fixed/r3.mp3";
    a._p = false;
    a.dispatchEvent(new Event("play"));
    a.src = "https://m/r3.mp3";
    void a.play();
    expect(sent).toEqual([
      { name: "play_start", props: { id: "r1", version: "o", resume: false, from: "this-week" } },
      { name: "listen_milestone", props: { id: "r1", pct: 25 } },
      { name: "listen", props: { id: "r1", sec: 30 } },
      { name: "play_start", props: { id: "r2", version: "c", resume: false, from: "this-week" } },
      { name: "listen_end", props: { id: "r2" } },
      { name: "play_start", props: { id: "r3", version: "o", resume: false, from: "this-week" } },
    ]);
    expect(hides).toHaveLength(1);
  });
});
