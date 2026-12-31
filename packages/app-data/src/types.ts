/**
 * The files of the Dart package `emunas_snapshot` (`data/v1/`). `dart/emunas_data` parses them, so a
 * change here needs the same change in its models. Published versions last forever: within v1 only
 * add optional fields. A breaking change is a new `APP_DATA_VERSION` and a new major version of
 * both packages.
 */
import type { LocalizedText, UiLang } from "@emunas/i18n";
import type { Ed, MentionKind, SectionKind } from "@emunas/corpus/public";

export const APP_DATA_VERSION = 1;

/** A text in one or more languages. Readers pick along `AppLanguage.fallback`. */
export type Texts = Partial<Record<UiLang, string>>;

// ---------------------------------------------------------------- catalog.json

export interface AppLanguage {
  code: UiLang;
  /** The language's name in itself. */
  name: string;
  dir: "ltr" | "rtl";
  /** Languages to try for a text, in order; starts with `code`. */
  fallback: readonly UiLang[];
}

export interface AppCatalog {
  version: typeof APP_DATA_VERSION;
  /** Identifies the site build and the data commit this was exported from. */
  buildId: string;
  dataSha: string | null;
  languages: AppLanguage[];
  /** The standing label to show with every generated text. */
  aiLabel: LocalizedText;
  /** One per spoken language. Every class is in exactly one area, once. */
  areas: AppArea[];
}

export interface AppArea {
  id: Ed;
  title: LocalizedText;
  items: AppGroup[];
}

/**
 * - `category`: a top-level heading of an area.
 * - `chumash`, `occasion`: subdivisions (a sefer; a parsha, a zman or a kind of simcha).
 * - `series`: classes given in order.
 * - `parts`: one class recorded in several parts; its items are the parts.
 */
export type AppGroupKind = "category" | "chumash" | "occasion" | "series" | "parts";

export interface AppGroup {
  /** Unique across groups and classes. */
  id: string;
  kind: AppGroupKind;
  title: Texts;
  /** Generated (series only). */
  description?: LocalizedText;
  items: AppItem[];
}

/** One recording. A class recorded in several parts is one `AppClass` per part. */
export interface AppClass {
  /** The shiur id of the websites, plus `-part-<n>` for a part. */
  id: string;
  shiurId: string;
  /** Spoken language. */
  lang: Ed;
  title: string;
  /** The title as printed in the catalog, when `title` replaces it. */
  catalogTitle?: string;
  /** Catalog heading (`פרקי אבות`), second title line, number and Tanya chapter, as printed (the chapter corrected by `site-policy/catalog-corrections.json`). */
  heading?: string;
  subtitle?: string;
  number?: string;
  perek?: string;
  /** Hebrew years. */
  years?: number[];
  part?: { number: number; of: number };
  /** Seconds. */
  duration: number;
  audioUrl: string;
  /** The same recording with the sound improved by AI; same length. */
  improvedAudioUrl?: string;
  /** Generated. For a part: of the whole class. */
  oneLiner?: LocalizedText;
  /** Whether `notes/<id>.json` exists. */
  hasNotes: boolean;
}

export type AppItem = AppGroup | AppClass;

// ---------------------------------------------------------------- notes/<class id>.json

/** Seconds from the start of this class's own recording. */
export interface AppMoment {
  text: LocalizedText;
  t: number;
  end?: number;
  /** The pipeline was less sure of this item. */
  soft?: true;
}

export interface AppChapter {
  title: LocalizedText;
  summary: LocalizedText;
  t: number;
  end: number;
  kind: SectionKind;
  sub?: { title: LocalizedText; summary: LocalizedText; t: number }[];
}

export interface AppQuestion {
  question: LocalizedText;
  answer: LocalizedText;
  t: number;
  answerAt?: number;
  soft?: true;
}

export interface AppStory {
  title: LocalizedText;
  text: LocalizedText;
  t: number;
  end?: number;
  soft?: true;
}

export interface AppSource {
  /** `en` always; `yi` and `he` when the Hebrew name is known. */
  label: Texts;
  /** Sefaria's reference, only when the source was identified with certainty. */
  sefariaRef?: string;
  mention: MentionKind;
  t: number;
  soft?: true;
}

export interface AppWriteupBlock {
  /** Index into `chapters`. */
  chapter: number;
  heading?: string;
  paragraphs: { text: string; t: number; end?: number; /** Indexes into `sources`. */ sources?: number[] }[];
}

export interface AppNotes {
  version: typeof APP_DATA_VERSION;
  id: string;
  shiurId: string;
  /** For a part: of the whole class. */
  abstract: LocalizedText;
  keyPoints: AppMoment[];
  chapters: AppChapter[];
  writeup: Partial<Record<UiLang, AppWriteupBlock[]>>;
  questions: AppQuestion[];
  stories: AppStory[];
  insights: AppMoment[];
  takeaways: AppMoment[];
  sources: AppSource[];
}

// ---------------------------------------------------------------- tanya-timings.json

/**
 * When the Tanya classes read each line of the text. Only classes that read enough of it to follow
 * along are here. The line ids are those of the Dart package `seforim_offline`.
 */
export interface AppTanyaTimings {
  version: typeof APP_DATA_VERSION;
  /** By class id. */
  classes: { id: string; readings: AppReading[] }[];
  /**
   * Classes without timings that learn more than one chapter: where each begins, in the order heard.
   * Seconds from the start of the recording; chapter 0 is the introduction.
   */
  starts: { id: string; chapters: { chapter: number; t: number }[] }[];
}

/** One reading of a line, or of part of it. In order of `t`; a line can be read more than once. */
export interface AppReading {
  line: string;
  /** Chapter of Likkutei Amarim; 0 for the foreword. */
  chapter: number;
  /** Seconds from the start of the class's recording. */
  t: number;
  end: number;
  /** 1 when the reading opens with the line's beginning, else lower: where to play the line from. */
  confidence: number;
}

/** `manifest.json`: what the newest build is made of. */
export interface AppManifest {
  /** The format's version, the `v1` of the addresses. */
  schema: "1";
  /** The same for two builds that hold the same. */
  build: string;
  /** By path. The server has each at `/v1/files/<sha256>.json.gz`. */
  files: { path: string; bytes: number; sha256: string }[];
}
