/** `tanya-timings.json` (written by `npm run tanya:timings`) and `tanya-starts.json` (by hand) as the app's file. */
import { APP_DATA_VERSION, type AppClass, type AppTanyaTimings } from "./types.ts";

export interface TanyaTimingsFile {
  classes: readonly {
    id: string;
    lines: readonly { line: string; chapter: number; start: number; end: number; confidence: number }[];
  }[];
}

export interface TanyaStartsFile {
  classes: readonly { id: string; chapters: readonly { chapter: number; start: number; why: string }[] }[];
}

export function tanyaTimingsOf(file: TanyaTimingsFile, startsFile: TanyaStartsFile, classes: readonly AppClass[]): AppTanyaTimings {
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
    starts: startsFile.classes.flatMap(({ id, chapters }) => {
      const duration = durations.get(id);
      if (duration === undefined) return [];
      if (file.classes.some((c) => c.id === id)) throw new Error(`tanya-starts.json: ${id} has timings, which say it better`);
      if (chapters.some((c, i) => c.start >= duration || (i > 0 && c.start <= chapters[i - 1]!.start))) {
        throw new Error(`tanya-starts.json: ${id} has a start outside its recording or out of order`);
      }
      return [{ id, chapters: chapters.map(({ chapter, start }) => ({ chapter, t: start })) }];
    }),
  };
}
