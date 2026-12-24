/** `PublicShiur` → one `AppNotes` per recording, with times counted from that recording's start. */
import { round3, toLocal, type LayerWork, type Moment, type PublicShiur, type PublicSource } from "@emunas/corpus/public";
import { UI_LANGS } from "@emunas/i18n";
import { parseSefariaRef, refLabel } from "@emunas/normalize";
import { APP_DATA_VERSION, type AppMoment, type AppNotes, type AppSource, type AppWriteupBlock, type Texts } from "./types.ts";

/** The class id of one recording of a shiur. */
export function classId(shiur: PublicShiur, recordingIndex: number): string {
  return shiur.recordings.length === 1 ? shiur.id : `${shiur.id}-part-${recordingIndex + 1}`;
}

/** The corpus work of a source moment, by moment id (`layer/shiur/<id>.json` + `layer/works.json`). */
export type WorkOfSource = ReadonlyMap<string, LayerWork>;

export function sourceLabel(source: PublicSource, work: LayerWork | undefined): Texts {
  const en = source.ref ?? source.work;
  if (en === null) throw new Error(`${source.id}: a source with neither a ref nor a work`);
  const he = hebrewLabel(source, work);
  return he ? { en, yi: he, he } : { en };
}

/** Undefined when no Hebrew label would say as much as the English one. */
function hebrewLabel(source: PublicSource, work: LayerWork | undefined): string | undefined {
  const parsed = source.sefariaRef === null ? null : parseSefariaRef(source.sefariaRef);
  if (!parsed?.ok) return source.ref === null || source.ref === source.work ? work?.titleHe : undefined;
  const place = refLabel(parsed, "he");
  if (parsed.commentator === null) return place;
  // `refLabel` names only the base text. The work is "רש״י" or "רש״י על בראשית".
  return work && `${work.titleHe.split(" על ")[0]} על ${place}`;
}

export function notesOf(shiur: PublicShiur, works: WorkOfSource): AppNotes[] {
  const notes = shiur.notes;
  if (!notes) return [];

  return shiur.recordings.map((rec, index) => {
    const local = (t: number): number => round3(Math.min(Math.max(0, t - rec.offset), rec.duration));
    /** Items with no time cannot be placed in a part, so every part keeps them, at its start. */
    const here = (t: number | null): boolean => t === null || toLocal(shiur, t)?.recordingId === rec.id;
    const time = (t: number | null): number => (t === null ? 0 : local(t));
    const span = (m: { t: number | null; end: number | null }): { t: number; end?: number } => ({
      t: time(m.t),
      ...(m.t !== null && m.end !== null ? { end: local(m.end) } : {}),
    });
    const soft = (m: { soft?: true }): { soft?: true } => (m.soft ? { soft: true } : {});
    const moments = (list: readonly Moment[]): AppMoment[] =>
      list.filter((m) => here(m.t)).map((m) => ({ text: m.text, ...span(m), ...soft(m) }));

    const chapters = notes.chapters.filter((c) => c.recordingId === rec.id);
    const chapterAt = new Map(chapters.map((c, i) => [c.idx, i]));

    const inPart = (b: { sectionIndex: number }): boolean => chapterAt.has(b.sectionIndex);
    const cited = new Set(
      UI_LANGS.flatMap((lang) => notes.writeup[lang] ?? [])
        .filter(inPart)
        .flatMap((b) => b.paragraphs.flatMap((p) => p.src)),
    );
    // A paragraph may cite a source heard in another part; keep it, so the citation still resolves.
    const sources = notes.sources.filter((s) => here(s.t) || cited.has(s.idx));
    const sourceAt = new Map(sources.map((s, i) => [s.idx, i]));

    const writeup: AppNotes["writeup"] = {};
    for (const lang of UI_LANGS) {
      const blocks = notes.writeup[lang];
      if (!blocks) continue;
      writeup[lang] = blocks.filter(inPart).map((b): AppWriteupBlock => ({
        chapter: chapterAt.get(b.sectionIndex)!,
        ...(b.heading === null ? {} : { heading: b.heading }),
        paragraphs: b.paragraphs.map((p) => ({
          text: p.text,
          ...span(p),
          ...(p.src.length > 0 ? { sources: p.src.map((i) => sourceAt.get(i)!) } : {}),
        })),
      }));
    }

    return {
      version: APP_DATA_VERSION,
      id: classId(shiur, index),
      shiurId: shiur.id,
      abstract: notes.summary.abstract,
      keyPoints: moments(notes.summary.keyPoints),
      chapters: chapters.map((c) => ({
        title: c.title,
        summary: c.summary,
        t: local(c.t),
        end: local(c.end),
        kind: c.kind,
        ...(c.sub.length > 0 ? { sub: c.sub.map((s) => ({ title: s.title, summary: s.summary, t: local(s.t) })) } : {}),
      })),
      writeup,
      questions: notes.questions
        .filter((q) => here(q.tq))
        .map((q) => ({
          question: q.q,
          answer: q.a,
          t: time(q.tq),
          // An answer in a later part has no time in this recording.
          ...(q.ta !== null && here(q.ta) ? { answerAt: local(q.ta) } : {}),
          ...soft(q),
        })),
      stories: notes.stories
        .filter((s) => here(s.t))
        .map((s) => ({ title: s.title, text: s.retelling, ...span(s), ...soft(s) })),
      insights: moments(notes.insights),
      takeaways: moments(notes.takeaways),
      sources: sources.map((s): AppSource => ({
        label: sourceLabel(s, works.get(s.id)),
        ...(s.resolution === "resolved" && s.sefariaRef ? { sefariaRef: s.sefariaRef.trim() } : {}),
        mention: s.mention,
        t: time(s.t),
        ...soft(s),
      })),
    };
  });
}
