// @vitest-environment jsdom
/**
 * The analytics glue of Library (lib/stats.client.ts, lib/search-stats.ts, scripts/listen-stats.ts):
 * the pure parts, without a browser. The browser path (a real pageview, the opt-out signals, events
 * on the wire) is checked in test/e2e/shell.test.ts on a stats test build.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EVENTS, type PropsOf } from "@emunas/analytics";
import { parseBatch } from "@emunas/analytics/validate";
import { UI_LANGS } from "@emunas/i18n";
import { describe, expect, it } from "vitest";
import { linkEvent, pageUi } from "../src/lib/stats.client.ts";
import { createSearchReporter, searchProps, SETTLE_MS, type TimerLike } from "../src/lib/search-stats.ts";
import { timelinkFrom, versionOf } from "../src/scripts/listen-stats.ts";

const html = (markup: string): Document => {
  document.documentElement.lang = "en";
  document.body.innerHTML = markup;
  return document;
};
const link = (sel: string): HTMLAnchorElement => document.querySelector<HTMLAnchorElement>(sel)!;

describe("linkEvent", () => {
  it("counts the edition switch with its target and place", () => {
    html(`
      <header><p class="edition-switch"><a href="/yi/x/" hreflang="yi" data-edition-switch>yi</a></p></header>
      <footer class="site-footer"><a href="/he/x/" hreflang="he" data-edition-switch>he</a></footer>`);
    expect(linkEvent(link(".edition-switch a"), "library.emunas.com")).toEqual({ n: "ui_switch", to: "yi", at: "header" });
    expect(linkEvent(link(".site-footer a"), "library.emunas.com")).toEqual({ n: "ui_switch", to: "he", at: "footer" });
  });

  it("counts links to other sites by host only, never their path or query", () => {
    html(`<a id="a" href="https://www.sefaria.org/Genesis.1?lang=bi">x</a><a id="b" href="https://Analyze.Emunas.com/en/s/1?q=secret">y</a>`);
    expect(linkEvent(link("#a"), "library.emunas.com")).toEqual({ n: "outbound", host: "www.sefaria.org" });
    expect(linkEvent(link("#b"), "library.emunas.com")).toEqual({ n: "outbound", host: "analyze.emunas.com" });
  });

  it("does not count same-site links, recordings, times or other schemes", () => {
    html(`
      <a id="same" href="https://library.emunas.com/en/">same</a>
      <li class="track"><a id="dl" class="download" href="https://media.emunas.com/a.mp3" download>dl</a></li>
      <a id="time" class="time" data-g="5" href="https://media.emunas.com/a.mp3#t=5">0:05</a>
      <a id="tl" data-rec="r1" data-t="5" href="https://media.emunas.com/a.mp3#t=5">0:05</a>
      <a id="tel" href="tel:123">tel</a>
      <a id="mail" href="mailto:someone@example.org">mail</a>`);
    for (const id of ["same", "dl", "time", "tl", "tel", "mail"]) expect(linkEvent(link(`#${id}`), "library.emunas.com"), id).toBeNull();
  });

  it("counts the report-an-error mail link as feedback by mail", () => {
    html(`<p class="report-error"><a href="mailto:errors@example.org?subject=x">Report</a></p>`);
    expect(linkEvent(link("a"), "library.emunas.com")).toEqual({ n: "feedback" });
  });
});

describe("pageUi", () => {
  it("is the page's <html lang>, for every interface language", () => {
    for (const lang of UI_LANGS) {
      document.documentElement.lang = lang;
      expect(pageUi(document)).toBe(lang);
    }
    document.documentElement.lang = "fr";
    expect(pageUi(document)).toBe(UI_LANGS[0]);
  });
});

function fakeTimers(): TimerLike & { run(): void; pending(): number } {
  let next: (() => void)[] = [];
  const live = new Set<number>();
  let id = 0;
  return {
    set(fn) {
      const h = ++id;
      live.add(h);
      next.push(() => live.has(h) && (live.delete(h), fn()));
      return h;
    },
    clear: (h) => void live.delete(h as number),
    run() {
      const fns = next;
      next = [];
      fns.forEach((f) => f());
    },
    pending: () => live.size,
  };
}

describe("search statistics", () => {
  it("are buckets only: never the words searched for", () => {
    const props = searchProps("  Hashgacha Pratis ", 37);
    expect(props).toEqual({ results: "21+", qlen: "13+", zero: false, mode: "pagefind", script: "latin" });
    expect(JSON.stringify(props)).not.toMatch(/hashgacha|pratis/i);
    expect(searchProps("אמונה", 0)).toEqual({ results: "0", qlen: "3-5", zero: true, mode: "pagefind", script: "he" });
    expect(Object.keys(EVENTS.search.props).sort()).toEqual(Object.keys(searchProps("x", 1)).concat("filters").sort());
  });

  it("validates against the schema as a library event", () => {
    const ev = { n: "search", p: "/en/search/", ...searchProps("emunah", 3) };
    expect(parseBatch("library", JSON.stringify({ v: 1, ui: "en", ev: [ev] }))?.ev).toEqual([ev]);
  });

  it("sends a submitted query at once, a typed one when it settles, each distinct query once", () => {
    const sent: PropsOf<"search">[] = [];
    const t = fakeTimers();
    const r = createSearchReporter((p) => sent.push(p), t);
    r.result("emunah", 3, true);
    expect(sent).toHaveLength(1);
    r.result("Emunah ", 3, true);
    expect(sent).toHaveLength(1);
    // typing: each result replaces the one waiting; only the last settles
    r.result("b", 50, false);
    r.result("bi", 40, false);
    r.result("bitachon", 12, false);
    expect(sent).toHaveLength(1);
    expect(t.pending()).toBe(1);
    t.run();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ results: "6-20", qlen: "6-12" });
    // an empty query never counts
    r.result("   ", 0, true);
    expect(sent).toHaveLength(2);
  });

  it("counts the spoken-language choice as a filter, and the same words under another choice as another query", () => {
    expect(searchProps("emunah", 3, 1)).toMatchObject({ filters: 1 });
    expect(searchProps("emunah", 3, 0)).not.toHaveProperty("filters");
    const sent: PropsOf<"search">[] = [];
    const r = createSearchReporter((p) => sent.push(p), fakeTimers());
    r.result("emunah", 30, true);
    r.result("emunah", 12, true, 1);
    r.result("emunah", 12, true, 1);
    expect(sent.map((p) => p.filters)).toEqual([undefined, 1]);
    const ev = { n: "search", p: "/en/search/", ...searchProps("emunah", 3, 1) };
    expect(parseBatch("library", JSON.stringify({ v: 1, ui: "en", ev: [ev] }))?.ev).toEqual([ev]);
  });

  it("flushes a query still settling (a result picked, the page left)", () => {
    const sent: PropsOf<"search">[] = [];
    const t = fakeTimers();
    const r = createSearchReporter((p) => sent.push(p), t, SETTLE_MS);
    r.result("tefillah", 0, false);
    r.flush();
    expect(sent).toEqual([searchProps("tefillah", 0)]);
    expect(t.pending()).toBe(0);
    r.flush();
    expect(sent).toHaveLength(1);
  });
});

describe("listening statistics", () => {
  it("names the version a recording or a download link plays", () => {
    html(`<audio id="a" data-rec="r1" data-original="o.mp3" data-cleaned="c.mp3" src="c.mp3"></audio><audio id="b" data-rec="r2" data-original="o2.mp3" src="o2.mp3"></audio>`);
    const a = document.querySelector<HTMLAudioElement>("#a")!;
    const b = document.querySelector<HTMLAudioElement>("#b")!;
    expect(versionOf(a)).toBe("c");
    expect(versionOf(a, "o.mp3")).toBe("o");
    expect(versionOf(b)).toBe("o");
  });

  it("tells time links in the notes from those in the read-along view", () => {
    html(`
      <section class="notes"><a class="time" data-g="5" href="#"><bdi>0:05</bdi></a><a class="cite" href="/x/">c</a></section>
      <details class="transcript" open><button class="transcript-time" data-g="9">0:09</button><span data-cue="3">words</span></details>`);
    expect(timelinkFrom(document.querySelector(".notes bdi")!)).toBe("notes");
    expect(timelinkFrom(document.querySelector(".transcript-time")!)).toBe("transcript");
    expect(timelinkFrom(document.querySelector("[data-cue]")!)).toBe("transcript");
    expect(timelinkFrom(document.querySelector(".cite")!)).toBeNull();
  });
});

describe("the player and the read-along view know nothing of analytics", () => {
  it.each(["player.ts", "transcript.ts"])("%s imports no analytics module", (file) => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "scripts", file), "utf8");
    expect(src).not.toMatch(/analytics|stats/i);
  });
});
