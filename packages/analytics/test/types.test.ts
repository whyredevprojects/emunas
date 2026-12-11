/** Compile-time checks of the client types (`npm run typecheck` runs tsc over this file). */
import { describe, expect, it } from "vitest";
import { createTracker, noopTracker, type Tracker } from "../src/client.ts";
import type { ClientEventName, Event, PropsOf, SearchText } from "../src/events.ts";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>(): T => true as T;

describe("types", () => {
  it("narrows events per site", () => {
    assert<Equal<ClientEventName<"home">, "outbound" | "visit">>();
    assert<Equal<PropsOf<"listen_milestone">, { readonly id: string; readonly pct: 25 | 50 | 75 | 90 }>>();
    const lib: Tracker<"library"> = noopTracker();
    lib.track("play_start", { id: "s1", version: "o", resume: false });
    lib.track("search", { results: "0", qlen: "1-2", zero: true });
    // @ts-expect-error unknown event
    lib.track("nope", {});
    // @ts-expect-error Analyze-only event
    lib.track("room_tab", { tab: "read" });
    // @ts-expect-error Worker-only event
    lib.track("file_download", { id: "a.pdf" });
    // @ts-expect-error wrong enum value
    lib.track("play_start", { id: "s1", version: "original", resume: false });
    // @ts-expect-error missing prop
    lib.track("play_start", { id: "s1", version: "o" });
    // @ts-expect-error unknown prop
    lib.track("audio_version", { to: "c", extra: 1 });
    // @ts-expect-error raw string as search text: only scrubSearchText makes SearchText
    lib.track("search", { results: "0", qlen: "1-2", zero: true, q: "free text" });
    lib.track("search", { results: "0", qlen: "1-2", zero: true, q: "x" as SearchText });
    // @ts-expect-error language not in UI_LANGS
    lib.track("ui_switch", { from: "en", to: "fr" });
    const ev: Event<"listen_end"> = { n: "listen_end", p: "/", id: "x" };
    expect(ev.n).toBe("listen_end");
    expect(typeof createTracker).toBe("function");
  });
});
