/**
 * UI strings of the Transcript tab (docs/sites/transcript-view-design.md §4). Kept with the feature so
 * that, with TRANSCRIPT_VIEW off, none of them reaches the bundle. No string judges the shiur (the
 * guard's term list, checked in `transcript.test.tsx`). The note says how the transcript was made and
 * that times are approximate; it says nothing about the shiur. Yiddish and Hebrew are drafts for the
 * owner's copy pass (W5.3 glossary, docs/sites/copy-review.md); not yet signed off.
 */
import { createT, type MessageTable, type TFunction, type UiLang } from "@emunas/i18n";

export const transcriptEn = {
  "tx.tab": "Transcript",
  "tx.heading": "Transcript",
  "tx.note.highAsr":
    "A machine transcript of the recording, not checked by a person. It may contain mistakes, and the times are approximate.",
  "tx.note.reviewed": "A transcript of the recording, checked by a person. The times are approximate.",
  "tx.gap": "A few words are missing here.",
  "tx.part": "Part {n}",
  "tx.partNoText": "No transcript for this part.",
  "tx.backToCurrent": "Back to the current place",
  "tx.loading": "Loading the transcript",
  "tx.failed": "The transcript could not be loaded.",
  "tx.retry": "Try again",
} as const;

export type TranscriptKey = keyof typeof transcriptEn;

export const transcriptYi: MessageTable<TranscriptKey> = {
  "tx.tab": "תמלול",
  "tx.heading": "תמלול",
  "tx.note.highAsr":
    "א תמלול פון דער רעקארדירונג, געמאכט דורך א מאשין און נישט איבערגעקוקט דורך א מענטש. עס קענען זיין טעותים, און די צייטן זענען בערך.",
  "tx.note.reviewed": "א תמלול פון דער רעקארדירונג, איבערגעקוקט דורך א מענטש. די צייטן זענען בערך.",
  "tx.gap": "דא פעלן עטליכע ווערטער.",
  "tx.part": "טייל {n}",
  "tx.partNoText": "פאר דעם טייל איז נישטא קיין תמלול.",
  "tx.backToCurrent": "צוריק צום יעצטיגן ארט",
  "tx.loading": "מ׳לאדט דעם תמלול",
  "tx.failed": "מ׳האט נישט געקענט לאדן דעם תמלול.",
  "tx.retry": "פרובירט נאכאמאל",
};

export const transcriptHe: MessageTable<TranscriptKey> = {
  "tx.tab": "תמלול",
  "tx.heading": "תמלול",
  "tx.note.highAsr": "תמלול ממוחשב של ההקלטה, שלא נבדק בידי אדם. ייתכנו בו טעויות, והזמנים מקורבים.",
  "tx.note.reviewed": "תמלול של ההקלטה, שנבדק בידי אדם. הזמנים מקורבים.",
  "tx.gap": "כאן חסרות כמה מילים.",
  "tx.part": "חלק {n}",
  "tx.partNoText": "אין תמלול לחלק זה.",
  "tx.backToCurrent": "חזרה למקום הנוכחי",
  "tx.loading": "התמלול נטען",
  "tx.failed": "לא ניתן היה לטעון את התמלול.",
  "tx.retry": "לנסות שוב",
};

export const TRANSCRIPT_TABLES = { en: transcriptEn, yi: transcriptYi, he: transcriptHe } as const;

export type TranscriptT = TFunction<TranscriptKey>;

export function transcriptT(ui: UiLang): TranscriptT {
  return createT<TranscriptKey>(TRANSCRIPT_TABLES, ui);
}
