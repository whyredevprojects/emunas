import { describe, expect, it } from "vitest";
import { ListenMeter } from "../src/listen.ts";

const play = (m: ListenMeter, from: number, to: number, step = 0.25) => {
  for (let t = from; t <= to + 1e-9; t += step) m.tick(t, true);
};

describe("ListenMeter", () => {
  it("adds continuous ticks", () => {
    const m = new ListenMeter();
    play(m, 0, 30);
    expect(m.total).toBeCloseTo(30);
  });
  it("does not count jumps, backward seeks, paused ticks or a reset", () => {
    const m = new ListenMeter();
    play(m, 0, 10);
    m.tick(100, true); // jump of 90 s
    expect(m.total).toBeCloseTo(10);
    m.tick(50, true); // backward
    expect(m.total).toBeCloseTo(10);
    m.tick(51, false);
    m.tick(52, false);
    expect(m.total).toBeCloseTo(10);
    m.tick(60, true);
    m.reset();
    m.tick(61, true);
    expect(m.total).toBeCloseTo(10);
    m.tick(Number.NaN, true);
    m.tick(62, true);
    expect(m.total).toBeCloseTo(10);
  });
  it("allows fast playback up to the max step", () => {
    const m = new ListenMeter();
    for (let t = 0; t <= 20; t += 2) m.tick(t, true);
    expect(m.total).toBe(20);
  });
  it("reaches 25/50/75/90 once each, on seconds listened", () => {
    const m = new ListenMeter();
    expect(m.reached(100)).toEqual([]);
    play(m, 0, 30);
    expect(m.reached(100)).toEqual([25]);
    expect(m.reached(100)).toEqual([]);
    play(m, 30, 95);
    expect(m.reached(100)).toEqual([50, 75, 90]);
    expect(m.reached(0)).toEqual([]);
    expect(m.reached(Number.NaN)).toEqual([]);
  });
  it("seeking to the end reaches nothing", () => {
    const m = new ListenMeter();
    m.tick(0, true);
    m.tick(95, true);
    expect(m.reached(100)).toEqual([]);
  });
  it("takes deltas in 10 s steps without double reporting", () => {
    const m = new ListenMeter();
    play(m, 0, 9);
    expect(m.takeDelta()).toBe(0);
    play(m, 9, 25);
    expect(m.takeDelta()).toBe(20);
    expect(m.takeDelta()).toBe(0);
    play(m, 25, 31);
    expect(m.takeDelta()).toBe(10);
  });
  it("caps one delta at 4 hours", () => {
    const m = new ListenMeter();
    for (let t = 0; t <= 15_000; t += 2) m.tick(t, true);
    expect(m.takeDelta()).toBe(14_400);
    expect(m.takeDelta()).toBe(600);
  });
});
