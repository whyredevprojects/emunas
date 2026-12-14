/**
 * UI strings of the shiur page (concept-quiet §5.4). Kept next to the shiur components so the
 * page does not edit the shell's shared tables (`src/i18n/`, W2.3); same `createT` pattern, same
 * rule: `yi` and `he` are typed against the English key union, so a missing key fails `tsc`.
 *
 * The `transcript.*` keys are the read-along disclosure (components/transcript/Transcript.astro,
 * docs/sites/transcript-view-design.md §4): static ones are built into the page, the client ones
 * ride on its `data-*` attributes. The time buttons reuse the shell's `time.playFrom` /
 * `time.playFromPart`.
 *
 * Wording status: unreviewed (W5.3 does the fixed-copy pass). Plain voice, reported speech,
 * "the Mashgiach" / "דער משגיח" / "המשגיח"; no "content" vocabulary.
 */
import { byUiLang, createT, type MessageTable, type MessageTables, type TFunction } from "@emunas/i18n";
import type { Ed } from "../../lib/edition.ts";

export const shiurEn = {
  "about.heading": "About this shiur",

  "prevNext.label": "Previous and next",
  "prevNext.prev": "Previous:",
  "prevNext.next": "Next:",
  "prevNext.seriesFallback": "Series",
  "prevNext.noTitle": "Untitled",

  "resume.label": "Continue from {time}",
  "resume.labelPart": "Continue from {time} (part {part})",
  "upNext.series": "Next in this series",
  "upNext.section": "Next in this section",
  "upNext.close": "Close",

  "live.open": "Open in Analyze",
  "report.link": "Report an error on this page",
  "report.subject": "Error report: {id}",
  "report.body": "Shiur: {id}\nPage: {url}\n\nWhat is wrong:\n",

  "transcript.summary": "Transcript",
  "transcript.note":
    "A machine transcript of the recording, not checked by a person. It may contain mistakes, and the times are approximate.",
  "transcript.openInAnalyze": "Open the transcript in Analyze",
  "transcript.gap": "A few words are missing here.",
  "transcript.part": "Part {n}",
  "transcript.partNoText": "No transcript for this part.",
  "transcript.backToCurrent": "Back to the current place",
  "transcript.loading": "Loading the transcript",
  "transcript.failed": "The transcript could not be loaded.",
  "transcript.retry": "Try again",
} as const;

export type ShiurKey = keyof typeof shiurEn;

export const shiurYi: MessageTable<ShiurKey> = {
  "about.heading": "וועגן דעם שיעור",

  "prevNext.label": "פריערדיגער און קומענדיגער",
  "prevNext.prev": "פריערדיגער:",
  "prevNext.next": "קומענדיגער:",
  "prevNext.seriesFallback": "סדרה",
  "prevNext.noTitle": "אן א קעפל",

  "resume.label": "ווייטער הערן פון {time}",
  "resume.labelPart": "ווייטער הערן פון {time} (טייל {part})",
  "upNext.series": "ווייטער אין דער סדרה",
  "upNext.section": "ווייטער אין דער אפטיילונג",
  "upNext.close": "פארמאכן",

  "live.open": "עפענען אין עיון",
  "report.link": "מעלדן א טעות אויף דעם בלאט",
  "report.subject": "א טעות: {id}",
  "report.body": "שיעור: {id}\nבלאט: {url}\n\nוואס איז נישט ריכטיג:\n",

  "transcript.summary": "תמלול",
  "transcript.note":
    "א תמלול פון דער רעקארדירונג, געמאכט דורך א מאשין און נישט איבערגעקוקט דורך א מענטש. עס קענען זיין טעותים, און די צייטן זענען בערך.",
  "transcript.openInAnalyze": "עפענען דעם תמלול אין עיון",
  "transcript.gap": "דא פעלן עטליכע ווערטער.",
  "transcript.part": "טייל {n}",
  "transcript.partNoText": "פאר דעם טייל איז נישטא קיין תמלול.",
  "transcript.backToCurrent": "צוריק צום יעצטיגן ארט",
  "transcript.loading": "מ׳לאדט דעם תמלול",
  "transcript.failed": "מ׳האט נישט געקענט לאדן דעם תמלול.",
  "transcript.retry": "פרובירט נאכאמאל",
};

export const shiurHe: MessageTable<ShiurKey> = {
  "about.heading": "על השיעור",

  "prevNext.label": "הקודם והבא",
  "prevNext.prev": "הקודם:",
  "prevNext.next": "הבא:",
  "prevNext.seriesFallback": "סדרה",
  "prevNext.noTitle": "ללא כותרת",

  "resume.label": "המשך מ־{time}",
  "resume.labelPart": "המשך מ־{time} (חלק {part})",
  "upNext.series": "הבא בסדרה",
  "upNext.section": "הבא במדור",
  "upNext.close": "סגירה",

  "live.open": "פתיחה בעיון",
  "report.link": "דיווח על טעות בדף זה",
  "report.subject": "דיווח על טעות: {id}",
  "report.body": "שיעור: {id}\nדף: {url}\n\nמה אינו נכון:\n",

  "transcript.summary": "תמלול",
  "transcript.note": "תמלול ממוחשב של ההקלטה, שלא נבדק בידי אדם. ייתכנו בו טעויות, והזמנים מקורבים.",
  "transcript.openInAnalyze": "פתיחת התמלול בעיון",
  "transcript.gap": "כאן חסרות כמה מילים.",
  "transcript.part": "חלק {n}",
  "transcript.partNoText": "אין תמלול לחלק זה.",
  "transcript.backToCurrent": "חזרה למקום הנוכחי",
  "transcript.loading": "התמלול נטען",
  "transcript.failed": "לא ניתן היה לטעון את התמלול.",
  "transcript.retry": "לנסות שוב",
};

export const shiurTables: MessageTables<ShiurKey> = { en: shiurEn, yi: shiurYi, he: shiurHe };

const ts = byUiLang((ed) => createT<ShiurKey>(shiurTables, ed));

/** The typed `t()` for the shiur page strings of an edition. */
export function useShiurT(ed: Ed): TFunction<ShiurKey> {
  return ts[ed];
}
