/** `tanya-timings.json` (written by `npm run tanya:timings`) as the app's file. */
import { APP_DATA_VERSION, type AppClass, type AppTanyaTimings } from "./types.ts";

export interface TanyaTimingsFile {
  classes: readonly {
    id: string;
    lines: readonly { line: string; chapter: number; start: number; end: number; confidence: number }[];
  }[];
}

export function tanyaTimingsOf(file: TanyaTimingsFile, classes: readonly AppClass[]): AppTanyaTimings {
  const durations = new Map(classes.map((c) => [c.id, c.duration]));
  return {
    version: APP_DATA_VERSION,
    classes: file.classes.flatMap(({ id, lines }) => {
      const duration = durations.get(id);
      // Excluded from the sites since the timings were made, or not playable.
      if (duration === undefined) return [];
      const readings = lines.map(({ line, chapter, start, end, confidence }) => ({
        line, chapter, t: start, end: Math.min(end, duration), confidence,
      }));
      if (readings.some((r) => r.t > r.end)) throw new Error(`tanya-timings.json: ${id} has a reading outside its recording`);
      return [{ id, readings }];
    }),
  };
}
