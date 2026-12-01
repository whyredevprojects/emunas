// @vitest-environment jsdom
/**
 * The Transcript tab inside the listening room with TRANSCRIPT_VIEW on (mocked here; the build-time literal
 * is false in unit tests): the tab is listed from the shiur file's stamp with no fetch, the file is
 * fetched when the tab is first selected, `?tab=transcript` opens it (and scrolls the tab list up),
 * and a shiur without text shows no tab, fetches nothing and drops the parameter. Synthetic text only.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { RouterProvider } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPlayerEngine, type PlayerEngine } from "../../player-engine/index.ts";
import { FakeAudio, FakeClock, fakeMediaSession } from "../../player-engine/test/fakes.ts";
import { appDescribe, installEngine } from "../../player-ui/index.ts";
import { settingsStore } from "../../shell/settings.ts";
import { createTestRouter } from "../../shell/test-router.tsx";
import { configureData, resetDataConfig, type ShiurFile } from "../listening-room/data.ts";
import { clone, fixtureFetch, tvbb } from "../listening-room/test-fixtures.ts";
import type { PublicTranscriptFile } from "./contract.ts";
import { configureTranscriptFetch } from "./use-transcripts.ts";

vi.mock("../../config/feature-flags.ts", () => ({ TRANSCRIPT_VIEW: true, transcriptViewDefine: () => ({}) }));

const rec1 = tvbb.recordings[1]!;
const stamped: ShiurFile = clone(tvbb);
for (const r of stamped.recordings) r.transcript = { eligible: r.id === rec1.id };
const body: PublicTranscriptFile = {
  schemaVersion: 1,
  recordingId: rec1.id,
  quality: "high-asr",
  lang: "yi",
  version: "0123456789abcdef",
  cues: [[0, 4, "synthetic room phrase"]],
  gaps: [],
};

let clock: FakeClock;
let engine: PlayerEngine;
let calls: string[];
let withText = true;

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
  configureData({
    fetch: async (input, init) => {
      if (withText && input.endsWith(`/shiur/${tvbb.id}.json`)) return new Response(JSON.stringify(stamped));
      return fixtureFetch(input, init);
    },
  });
});

afterAll(() => {
  resetDataConfig();
  installEngine(null);
});

beforeEach(() => {
  settingsStore.getState().reset();
  clock = new FakeClock();
  const durations = new Proxy({} as Record<string, number>, { get: () => 5000 });
  engine = createPlayerEngine({ audio: new FakeAudio(clock, durations), clock, mediaSession: fakeMediaSession().env, lifecycle: null, describe: appDescribe });
  installEngine(engine);
  calls = [];
  configureTranscriptFetch(async (input) => {
    calls.push(input);
    return new Response(JSON.stringify(body));
  });
});

afterEach(() => {
  cleanup();
  engine.destroy();
  configureTranscriptFetch(null);
  withText = true;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      clock.flush();
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function openAt(path: string) {
  const router = createTestRouter(path);
  const utils = render(<RouterProvider router={router} />);
  await settle();
  await screen.findByRole("tablist");
  await settle();
  return { router, ...utils };
}

describe("Transcript tab in the room (flag on)", () => {
  it("is listed at once from the shiur file, fetched only when first selected", async () => {
    const { router } = await openAt(`/en/s/${tvbb.id}`);
    const names = within(screen.getByRole("tablist")).getAllByRole("tab").map((t) => t.textContent);
    expect(names.at(-1)).toBe("Transcript");
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole("tab", { name: "Transcript" }));
    await settle();
    await screen.findByText("synthetic room phrase");
    expect(calls).toEqual([`/data/transcript/${rec1.id}.json`]);
    expect(new URLSearchParams(router.state.location.search).get("tab")).toBe("transcript");
    // Away and back: no second fetch.
    fireEvent.click(screen.getByRole("tab", { name: "Sources" }));
    await settle();
    fireEvent.click(screen.getByRole("tab", { name: "Transcript" }));
    await settle();
    await screen.findByText("synthetic room phrase");
    expect(calls).toHaveLength(1);
  });

  it("?tab=transcript opens the tab and scrolls the tab list to the top", async () => {
    const scroll = vi.fn();
    vi.stubGlobal("scrollTo", scroll);
    const rect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (!this.hasAttribute("data-room-tabs")) return rect.call(this);
      return { top: 300, bottom: 400, height: 100, left: 0, right: 100, width: 100, x: 0, y: 300, toJSON: () => ({}) } as DOMRect;
    });
    await openAt(`/en/s/${tvbb.id}?t=30&tab=transcript`);
    expect(screen.getByRole("tab", { name: "Transcript", selected: true })).toBeTruthy();
    await screen.findByText("synthetic room phrase");
    expect(scroll).toHaveBeenCalledWith({ top: 300, behavior: "auto" });
  });

  it("a shiur without text: no tab, no fetch, and ?tab=transcript falls back and is removed", async () => {
    withText = false;
    const { router } = await openAt(`/en/s/${tvbb.id}?tab=transcript`);
    expect(screen.queryByRole("tab", { name: "Transcript" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Read", selected: true })).toBeTruthy();
    expect(new URLSearchParams(router.state.location.search).has("tab")).toBe(false);
    expect(calls).toEqual([]);
  });
});
