import { describe, expect, it } from "vitest";
import { IDLE_STATE } from "../../player-ui/engine.ts";
import type { PlayerEvents, PlayerState } from "../../player-engine/types.ts";
import { attachPlayer, type EngineLike, type PlayerTracker } from "../player.ts";

function fakeEngine() {
  let state: PlayerState = { ...IDLE_STATE };
  const subs = new Set<() => void>();
  const handlers = new Map<string, Set<(ev: unknown) => void>>();
  const engine: EngineLike = {
    getState: () => state,
    subscribe: (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    on: ((type: string, fn: (ev: unknown) => void) => {
      const set = handlers.get(type) ?? new Set();
      set.add(fn);
      handlers.set(type, set);
      return () => set.delete(fn);
    }) as EngineLike["on"],
  };
  return {
    engine,
    set(patch: Partial<PlayerState>) {
      state = { ...state, ...patch };
      for (const fn of [...subs]) fn();
    },
    emit<K extends keyof PlayerEvents>(type: K, ev: PlayerEvents[K]) {
      for (const fn of handlers.get(type) ?? []) fn(ev);
    },
  };
}

function fakeTracker() {
  const sent: [string, object][] = [];
  const seen = new Set<string>();
  const hides: (() => void)[] = [];
  const tracker: PlayerTracker = {
    track: (name, props) => void sent.push([name, props]),
    once: (key, name, props) => {
      if (seen.has(key)) return;
      seen.add(key);
      sent.push([name, props]);
    },
    beforeHide: (fn) => void hides.push(fn),
  };
  return { tracker, sent, hide: () => hides.forEach((f) => f()) };
}

/** Plays `id` from `from` to `to` seconds in steps of `step`. */
function play(e: ReturnType<typeof fakeEngine>, from: number, to: number, step = 0.25) {
  for (let t = from; t <= to + 1e-9; t += step) e.set({ status: "playing", t });
}

describe("attachPlayer", () => {
  it("sends play_start once per shiur, with version, resume and the route template", () => {
    const e = fakeEngine();
    const { tracker, sent } = fakeTracker();
    attachPlayer(e.engine, tracker, () => "s/:shiurId");
    e.set({ shiurId: "yi-tanya-1-01", status: "loading", t: 0, duration: 600, playingVersion: "cleaned" });
    e.set({ status: "playing" });
    e.set({ status: "paused" });
    e.set({ status: "playing" });
    expect(sent.filter(([n]) => n === "play_start")).toEqual([
      ["play_start", { id: "yi-tanya-1-01", version: "c", resume: false, from: "s/:shiurId" }],
    ]);
    e.set({ shiurId: "en-x-2", status: "loading", t: 120, playingVersion: "original" });
    e.set({ status: "playing" });
    expect(sent.filter(([n]) => n === "play_start").at(-1)).toEqual(["play_start", { id: "en-x-2", version: "o", resume: true, from: "s/:shiurId" }]);
  });

  it("counts listened seconds only: milestones once each, a seek reaches none", () => {
    const e = fakeEngine();
    const { tracker, sent } = fakeTracker();
    attachPlayer(e.engine, tracker, () => null);
    e.set({ shiurId: "s1", duration: 100, t: 0, status: "playing" });
    e.set({ t: 95 }); // a seek: not listened
    expect(sent.filter(([n]) => n === "listen_milestone")).toEqual([]);
    e.set({ t: 0 });
    play(e, 0, 30);
    expect(sent.filter(([n]) => n === "listen_milestone").map(([, p]) => p)).toEqual([{ id: "s1", pct: 25 }]);
    play(e, 30, 60);
    expect(sent.filter(([n]) => n === "listen_milestone").map(([, p]) => (p as { pct: number }).pct)).toEqual([25, 50]);
    // play_start has no `from` outside /:ui/
    expect(sent[0]).toEqual(["play_start", { id: "s1", version: "o", resume: false }]);
  });

  it("sends listen in 10 s steps when playback stops, when the page hides and on another shiur", () => {
    const e = fakeEngine();
    const { tracker, sent, hide } = fakeTracker();
    attachPlayer(e.engine, tracker, () => null);
    e.set({ shiurId: "s1", duration: 3600, t: 0, status: "playing" });
    play(e, 0, 25);
    e.set({ status: "paused" });
    expect(sent.filter(([n]) => n === "listen")).toEqual([["listen", { id: "s1", sec: 20 }]]);
    play(e, 25, 40);
    hide();
    expect(sent.filter(([n]) => n === "listen").at(-1)).toEqual(["listen", { id: "s1", sec: 20 }]);
    play(e, 40, 52);
    e.set({ shiurId: "s2", status: "loading", t: 0 });
    expect(sent.filter(([n]) => n === "listen").at(-1)).toEqual(["listen", { id: "s1", sec: 10 }]);
  });

  it("sends listen_end on ended, and skip_undo with the kind", () => {
    const e = fakeEngine();
    const { tracker, sent } = fakeTracker();
    attachPlayer(e.engine, tracker, () => null);
    e.set({ shiurId: "s1", duration: 3600, t: 0, status: "playing" });
    e.emit("skipundo", { shiurId: "s1", kind: "singing", from: 10, to: 70, seconds: 60 } as PlayerEvents["skipundo"]);
    e.emit("ended", { shiurId: "s1" });
    expect(sent.slice(1)).toEqual([
      ["skip_undo", { kind: "singing" }],
      ["listen_end", { id: "s1" }],
    ]);
  });

  it("ignores a shiur id that is not a safe id", () => {
    const e = fakeEngine();
    const { tracker, sent } = fakeTracker();
    attachPlayer(e.engine, tracker, () => null);
    e.set({ shiurId: "not safe/../id", duration: 10, t: 0, status: "playing" });
    play(e, 0, 10);
    e.emit("ended", { shiurId: "not safe/../id" });
    expect(sent).toEqual([]);
  });
});
