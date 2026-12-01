/**
 * UI strings of the Text tab (docs/sites/transcript-view-design.md §4). Kept with the feature so that,
 * with TRANSCRIPT_VIEW off, none of them reaches the bundle. No string uses a term on the guard's
 * meta-comment list (checked in `transcript.test.tsx`). The note says how the text was made and that
 * times are approximate; it says nothing about the shiur. Yiddish and Hebrew are drafts for the
 * owner's copy pass (W5.3 glossary, docs/sites/copy-review.md); not yet signed off.
 */
import { createT, type MessageTable, type TFunction, type UiLang } from "@emunas/i18n";

export const transcriptEn = {
  "tx.tab": "Text",
  "tx.heading": "Text of the shiur",
  "tx.note.highAsr":
    "Written down by machine from the recording and not checked by a person. It may contain mistakes, and the times are approximate.",
  "tx.note.reviewed": "Written down from the recording and checked by a person. The times are approximate.",
  "tx.gap": "A few words are missing here.",
  "tx.part": "Part {n}",
  "tx.partNoText": "No text for this part.",
  "tx.backToCurrent": "Back to the current place",
  "tx.loading": "Loading the text",
  "tx.failed": "The text could not be loaded.",
  "tx.retry": "Try again",
} as const;

export type TranscriptKey = keyof typeof transcriptEn;

export const transcriptYi: MessageTable<TranscriptKey> = {
  "tx.tab": "טעקסט",
  "tx.heading": "טעקסט פונעם שיעור",
  "tx.note.highAsr": "אפגעשריבן דורך א מאשין פון דער רעקארדירונג, און נישט איבערגעקוקט דורך א מענטש. עס קענען זיין טעותים, און די צייטן זענען בערך.",
  "tx.note.reviewed": "אפגעשריבן פון דער רעקארדירונג און איבערגעקוקט דורך א מענטש. די צייטן זענען בערך.",
  "tx.gap": "דא פעלן עטליכע ווערטער.",
  "tx.part": "טייל {n}",
  "tx.partNoText": "פאר דעם טייל איז נישטא קיין טעקסט.",
  "tx.backToCurrent": "צוריק צום יעצטיגן ארט",
  "tx.loading": "מ׳לאדט דעם טעקסט",
  "tx.failed": "מ׳האט נישט געקענט לאדן דעם טעקסט.",
  "tx.retry": "פרובירט נאכאמאל",
};

export const transcriptHe: MessageTable<TranscriptKey> = {
  "tx.tab": "טקסט",
  "tx.heading": "טקסט השיעור",
  "tx.note.highAsr": "נכתב במכונה מתוך ההקלטה ולא נבדק בידי אדם. ייתכנו בו טעויות, והזמנים מקורבים.",
  "tx.note.reviewed": "נכתב מתוך ההקלטה ונבדק בידי אדם. הזמנים מקורבים.",
  "tx.gap": "כאן חסרות כמה מילים.",
  "tx.part": "חלק {n}",
  "tx.partNoText": "אין טקסט לחלק זה.",
  "tx.backToCurrent": "חזרה למקום הנוכחי",
  "tx.loading": "הטקסט נטען",
  "tx.failed": "לא ניתן היה לטעון את הטקסט.",
  "tx.retry": "לנסות שוב",
};

export const TRANSCRIPT_TABLES = { en: transcriptEn, yi: transcriptYi, he: transcriptHe } as const;

export type TranscriptT = TFunction<TranscriptKey>;

export function transcriptT(ui: UiLang): TranscriptT {
  return createT<TranscriptKey>(TRANSCRIPT_TABLES, ui);
}
