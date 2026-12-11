/**
 * `ListenMeter`: seconds actually listened to one recording, shared by Library and Analyze
 * (00-decisions D4). Milestones are measured on listened seconds ÷ duration, so seeking ahead
 * reaches none. Pure: the sites feed it positions from their player.
 */
import { LISTEN_STEP, MAX_LISTEN_SECONDS, MILESTONES, type Milestone } from "./events.ts";

export class ListenMeter {
  /** Largest position step counted as continuous playback, in seconds (timeupdate fires every ~250 ms; 2 s allows 4× speed). */
  static readonly MAX_STEP = 2;

  #last: number | null = null;
  #total = 0;
  #flushed = 0;
  readonly #hit = new Set<Milestone>();

  /** One position report; `playing` false (paused, stalled) breaks the run. */
  tick(pos: number, playing: boolean): void {
    if (!Number.isFinite(pos)) {
      this.#last = null;
      return;
    }
    const last = this.#last;
    if (playing && last !== null && pos > last && pos - last <= ListenMeter.MAX_STEP) this.#total += pos - last;
    this.#last = playing ? pos : null;
  }

  /** A seek or jump: the next tick starts a new run. */
  reset(): void {
    this.#last = null;
  }

  /** Seconds listened so far. */
  get total(): number {
    return this.#total;
  }

  /** Milestones newly reached for a recording of `duration` seconds, each returned once. */
  reached(duration: number): Milestone[] {
    if (!Number.isFinite(duration) || duration <= 0) return [];
    const pct = (this.#total / duration) * 100;
    const out: Milestone[] = [];
    for (const m of MILESTONES) {
      if (pct >= m && !this.#hit.has(m)) {
        this.#hit.add(m);
        out.push(m);
      }
    }
    return out;
  }

  /** Seconds to report since the last take, in whole `LISTEN_STEP`s and at most the cap; 0 when under one step. */
  takeDelta(): number {
    const d = Math.min(Math.floor((this.#total - this.#flushed) / LISTEN_STEP) * LISTEN_STEP, MAX_LISTEN_SECONDS);
    if (d < LISTEN_STEP) return 0;
    this.#flushed += d;
    return d;
  }
}
