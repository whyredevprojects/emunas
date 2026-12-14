/**
 * The build day of "This week" (`buildDate` of @emunas/calendar/week: `EMUNAS_BUILD_DATE`, else
 * today in New York), taken once per build, so every language's page is built for the same day
 * even when a build runs across midnight.
 */
import { buildDate } from "@emunas/calendar/week";

let day: string | undefined;

export function homeBuildDate(): string {
  day ??= buildDate(process.env);
  return day;
}
