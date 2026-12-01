/**
 * UI strings of the read-along disclosure on the shiur page (docs/sites/transcript-view-design.md
 * §4). Kept apart from `shiur/strings.ts` so the shiur page's own tables stay as they are; same
 * `createT` pattern: `yi` and `he` are typed against the English key union.
 *
 * None of these strings may contain a term on the guard's meta-comment list (the static ones are
 * built into the page; the client ones ride on `data-*` attributes), so the label is "Text", not the
 * word the guard forbids. A unit test checks every language with `findMetaComments`.
 *
 * Wording status: the Yiddish and Hebrew are drafts for the owner's copy pass. The time buttons
 * reuse the shell's `time.playFrom` / `time.playFromPart`.
 */
import { byUiLang, createT, type MessageTable, type MessageTables, type TFunction } from "@emunas/i18n";
import type { Ed } from "../../lib/edition.ts";

export const shiurTextEn = {
  "transcript.summary": "Text of the shiur",
  "transcript.note.highAsr":
    "Written down by machine from the recording and not checked by a person. It may contain mistakes, and the times are approximate.",
  "transcript.note.reviewed": "Written down from the recording and checked by a person. The times are approximate.",
  "transcript.openInAnalyze": "Open the text in Analyze",
  "transcript.gap": "A few words are missing here.",
  "transcript.part": "Part {n}",
  "transcript.partNoText": "No text for this part.",
  "transcript.backToCurrent": "Back to the current place",
  "transcript.loading": "Loading the text",
  "transcript.failed": "The text could not be loaded.",
  "transcript.retry": "Try again",
} as const;

export type ShiurTextKey = keyof typeof shiurTextEn;

export const shiurTextYi: MessageTable<ShiurTextKey> = {
  "transcript.summary": "טעקסט פונעם שיעור",
  "transcript.note.highAsr":
    "אפגעשריבן דורך א מאשין פון דער רעקארדירונג, און נישט איבערגעקוקט דורך א מענטש. עס קענען זיין טעותים, און די צייטן זענען בערך.",
  "transcript.note.reviewed": "אפגעשריבן פון דער רעקארדירונג און איבערגעקוקט דורך א מענטש. די צייטן זענען בערך.",
  "transcript.openInAnalyze": "עפענען דעם טעקסט אין עיון",
  "transcript.gap": "דא פעלן עטליכע ווערטער.",
  "transcript.part": "טייל {n}",
  "transcript.partNoText": "פאר דעם טייל איז נישטא קיין טעקסט.",
  "transcript.backToCurrent": "צוריק צום יעצטיגן ארט",
  "transcript.loading": "מ׳לאדט דעם טעקסט",
  "transcript.failed": "מ׳האט נישט געקענט לאדן דעם טעקסט.",
  "transcript.retry": "פרובירט נאכאמאל",
};

export const shiurTextHe: MessageTable<ShiurTextKey> = {
  "transcript.summary": "טקסט השיעור",
  "transcript.note.highAsr": "נכתב במכונה מתוך ההקלטה ולא נבדק בידי אדם. ייתכנו בו טעויות, והזמנים מקורבים.",
  "transcript.note.reviewed": "נכתב מתוך ההקלטה ונבדק בידי אדם. הזמנים מקורבים.",
  "transcript.openInAnalyze": "פתיחת הטקסט בעיון",
  "transcript.gap": "כאן חסרות כמה מילים.",
  "transcript.part": "חלק {n}",
  "transcript.partNoText": "אין טקסט לחלק זה.",
  "transcript.backToCurrent": "חזרה למקום הנוכחי",
  "transcript.loading": "הטקסט נטען",
  "transcript.failed": "לא ניתן היה לטעון את הטקסט.",
  "transcript.retry": "לנסות שוב",
};

export const shiurTextTables: MessageTables<ShiurTextKey> = { en: shiurTextEn, yi: shiurTextYi, he: shiurTextHe };

const ts = byUiLang((ed) => createT<ShiurTextKey>(shiurTextTables, ed));

/** The typed `t()` for the read-along strings of an edition. */
export function useShiurTextT(ed: Ed): TFunction<ShiurTextKey> {
  return ts[ed];
}
