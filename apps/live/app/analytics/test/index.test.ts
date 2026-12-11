import { afterEach, describe, expect, it, vi } from "vitest";
import { pageview, pageviewPath, setAnalyticsSink, startAnalytics, track, utmOnly } from "../index.ts";

afterEach(() => setAnalyticsSink(null));

describe("pageviewPath", () => {
  it("is the pathname only, one slash after the interface language, none at the end of a page", () => {
    expect(pageviewPath("/en")).toBe("/en/");
    expect(pageviewPath("/en/")).toBe("/en/");
    expect(pageviewPath("/yi/s/x/")).toBe("/yi/s/x");
    expect(pageviewPath("//he//explore")).toBe("/he/explore");
    expect(pageviewPath("/en/search?q=emunah#top")).toBe("/en/search");
    expect(pageviewPath("/")).toBe("/");
  });
});

describe("utmOnly", () => {
  it("keeps the utm_* parameters and nothing else (never a search query)", () => {
    expect(utmOnly("?q=emunah&utm_source=mail&tab=sources&utm_campaign=x")).toBe("?utm_source=mail&utm_campaign=x");
    expect(utmOnly("?q=emunah")).toBe("");
    expect(utmOnly("")).toBe("");
  });
});

describe("a build without a stats target", () => {
  it("does nothing: no runtime, no buffer, no timers", () => {
    const timers = vi.spyOn(globalThis, "setTimeout");
    startAnalytics();
    pageview("/en/", "");
    track("room_tab", { tab: "read" }, { coalesce: "x" });
    expect(timers).not.toHaveBeenCalled();
  });

  it("hands calls to a test sink", () => {
    const calls: unknown[] = [];
    setAnalyticsSink((name, props) => calls.push([name, props]));
    track("shelf", { action: "share", n: 2 });
    expect(calls).toEqual([["shelf", { action: "share", n: 2 }]]);
  });
});
