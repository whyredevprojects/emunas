/**
 * The Transcript tab of the listening room: the read-along view (docs/sites/transcript-view-design.md §2).
 * Loaded lazily by `listening-room/tabs.tsx`; listed only when
 * the shiur file marks a recording as having text, and fetched when the tab is first selected.
 *
 * - A heading, one note on how the text was made, then the text in its own scroll area
 *   (`role="region"`, focusable, `overscroll-behavior: contain`).
 * - The text is paragraphs of phrases (`transcriptParagraphs`). Each paragraph has one real time
 *   button; each phrase is a click target for pointer users (not a button: hundreds of tab stops
 *   would make the page unusable from the keyboard). Flagged gaps are a muted line with a time button.
 * - Play from here seeks to `start − 1.5 s` (not before the recording's start) and keeps playing;
 *   the clicked phrase stays lit until the position passes its start.
 * - The active phrase is the last one whose start is at or before the position (`aria-current`, no
 *   live region). `useFollow` keeps it in view and pauses when the reader scrolls.
 * - The text block takes the file's language and direction (else the shiur's); controls follow the
 *   interface. Multi-recording shiurim get one "Part n" section per recording.
 */
import { track } from "../../analytics/index.ts";
import { UI_DIR, formatClock, isUiLang, type UiLang } from "@emunas/i18n";
import { memo, useEffect, useMemo, useRef, type JSX, type MouseEvent } from "react";
import type { RoomContext } from "../listening-room/context.ts";
import type { RoomT } from "../listening-room/strings.ts";
import {
  PLAY_LEAD_SEC,
  activeCueIndex,
  transcriptParagraphs,
  type PublicTranscriptFile,
  type ViewParagraph,
} from "./contract.ts";
import { transcriptT, type TranscriptT } from "./strings.ts";
import { transcriptStyles as s } from "./styles.ts";
import { useFitScroller } from "./use-fit.ts";
import { useFollow } from "./use-follow.ts";
import { useTranscripts } from "./use-transcripts.ts";

/** One recording as the view lays it out. */
interface PartView {
  id: string;
  order: number;
  offset: number;
  file: PublicTranscriptFile | null;
  paragraphs: ViewParagraph[];
  /** Index of this part's first phrase in the shiur-wide phrase list. */
  base: number;
}

function buildParts(
  recordings: readonly { id: string; order: number; offset: number }[],
  files: ReadonlyMap<string, PublicTranscriptFile>,
): { parts: PartView[]; starts: number[]; mins: number[] } {
  const parts: PartView[] = [];
  const starts: number[] = [];
  const mins: number[] = [];
  for (const r of recordings) {
    const file = files.get(r.id) ?? null;
    const paragraphs = file ? transcriptParagraphs(file, r.offset) : [];
    parts.push({ id: r.id, order: r.order, offset: r.offset, file, paragraphs, base: starts.length });
    for (const p of paragraphs) {
      for (const c of p.cues) {
        starts.push(c.t);
        mins.push(r.offset);
      }
    }
  }
  return { parts, starts, mins };
}

function textDir(file: PublicTranscriptFile, shiurLang: string): { lang: string; dir: "ltr" | "rtl" } {
  const lang = file.lang ?? shiurLang;
  return { lang, dir: isUiLang(lang) ? UI_DIR[lang] : "ltr" };
}

export function TranscriptTab({ room }: { room: RoomContext }): JSX.Element {
  const t = transcriptT(room.ui);
  const eligibleIds = room.shiur.recordings.filter((r) => r.transcript.eligible).map((r) => r.id);
  const { state, retry } = useTranscripts(eligibleIds);
  const headingId = `tx-heading-${room.shiur.id}`;

  if (state.status !== "ready") {
    return (
      <div className={s.view} data-transcript-tab="">
        <h3 className={s.heading} id={headingId}>
          {t("tx.heading")}
        </h3>
        {state.status === "loading" ? (
          <p className={s.note} role="status">
            {t("tx.loading")}
          </p>
        ) : (
          <p className={s.note} role="alert">
            {t("tx.failed")}{" "}
            <button type="button" className={s.retry} onClick={retry}>
              {t("tx.retry")}
            </button>
          </p>
        )}
      </div>
    );
  }
  return <ReadAlong room={room} t={t} files={state.files} headingId={headingId} />;
}

function ReadAlong({
  room,
  t,
  files,
  headingId,
}: {
  room: RoomContext;
  t: TranscriptT;
  files: ReadonlyMap<string, PublicTranscriptFile>;
  headingId: string;
}): JSX.Element {
  const { parts, starts, mins } = useMemo(() => buildParts(room.shiur.recordings, files), [room.shiur.recordings, files]);
  const multi = room.shiur.recordings.length > 1;
  const scrollerRef = useRef<HTMLDivElement>(null);

  // A clicked phrase stays the active one until the position passes its start.
  const pinned = useRef<number | null>(null);
  let active = room.now === null ? -1 : activeCueIndex(starts, room.now);
  const pin = pinned.current;
  if (pin !== null) {
    if (room.now === null || room.now < starts[pin]!) active = pin;
  }
  useEffect(() => {
    if (pinned.current !== null && room.now !== null && room.now >= starts[pinned.current]!) pinned.current = null;
  }, [room.now, starts]);

  useFitScroller(scrollerRef);
  const follow = useFollow(scrollerRef, active, room.playing);

  // Stable across ticks so memoized paragraphs do not re-render.
  const roomRef = useRef(room);
  roomRef.current = room;
  const followRef = useRef(follow);
  followRef.current = follow;
  const actions = useMemo(
    () => ({
      /** Play from a time (a paragraph or gap button): lead-in, not before the recording's start. */
      playFrom(time: number, recordingStart: number, cue: number | null): void {
        const r = roomRef.current;
        if (!r.playable) return;
        pinned.current = cue;
        followRef.current.resume();
        r.playAt(Math.max(recordingStart, time - PLAY_LEAD_SEC));
      },
    }),
    [],
  );

  const onTextClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!roomRef.current.playable) return;
    const sel = globalThis.getSelection?.();
    if (sel && !sel.isCollapsed) return; // the click ended a text selection
    const target = (e.target as Element | null)?.closest?.("[data-cue]");
    if (!target) return;
    const idx = Number(target.getAttribute("data-cue"));
    if (!Number.isInteger(idx) || idx < 0 || idx >= starts.length) return;
    actions.playFrom(starts[idx]!, mins[idx]!, idx);
    track("timelink", { from: "transcript" });
  };
  const backToCurrent = () => {
    track("transcript_back", {});
    follow.backToCurrent();
  };

  return (
    <div className={s.view} data-transcript-tab="">
      <h3 className={s.heading} id={headingId}>
        {t("tx.heading")}
      </h3>
      <p className={s.note} data-tx-note="">
        {t("tx.note")}
      </p>
      <div className={s.frame}>
        <div
          ref={scrollerRef}
          className={s.scroller}
          role="region"
          aria-labelledby={headingId}
          tabIndex={0}
          data-tx-scroller=""
          onClick={onTextClick}
        >
          {parts.map((p) => (
            <section key={p.id} className={s.part} data-recording={p.id}>
              {multi ? <h4 className={s.partTitle}>{t("tx.part", { n: p.order + 1 })}</h4> : null}
              {p.file ? (
                <PartText room={room} t={t} part={p} active={active} actions={actions} />
              ) : (
                <p className={s.muted} data-tx-no-text="">
                  {t("tx.partNoText")}
                </p>
              )}
            </section>
          ))}
        </div>
        {follow.showBack ? (
          <button type="button" className={s.back} onClick={backToCurrent} data-tx-back={follow.direction ?? ""}>
            {follow.direction ? <span aria-hidden="true">{follow.direction === "up" ? "↑" : "↓"}</span> : null}
            {t("tx.backToCurrent")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

interface Actions {
  playFrom(time: number, recordingStart: number, cue: number | null): void;
}

function PartText({
  room,
  t,
  part,
  active,
  actions,
}: {
  room: RoomContext;
  t: TranscriptT;
  part: PartView;
  active: number;
  actions: Actions;
}): JSX.Element {
  const { lang, dir } = textDir(part.file!, room.shiur.lang);
  const playLabel = room.rt; // cached per language, so the memoized paragraphs stay put
  let base = part.base;
  return (
    <div className={s.text} lang={lang} dir={dir}>
      {part.paragraphs.map((p) => {
        const first = base;
        base += p.cues.length;
        const local = active >= first && active < first + p.cues.length ? active - first : -1;
        return (
          <Paragraph
            key={`${p.start}-${first}`}
            ui={room.ui}
            playLabel={playLabel}
            gapLabel={t("tx.gap")}
            playable={room.playable}
            paragraph={p}
            first={first}
            active={local}
            recordingStart={part.offset}
            actions={actions}
          />
        );
      })}
    </div>
  );
}

const Paragraph = memo(function Paragraph({
  ui,
  playLabel,
  gapLabel,
  playable,
  paragraph,
  first,
  active,
  recordingStart,
  actions,
}: {
  ui: UiLang;
  playLabel: RoomT;
  gapLabel: string;
  playable: boolean;
  paragraph: ViewParagraph;
  first: number;
  /** Index of the active phrase within this paragraph, or -1. */
  active: number;
  recordingStart: number;
  actions: Actions;
}): JSX.Element {
  const gap = paragraph.gapBefore;
  return (
    <>
      {gap ? (
        <p className={s.gap} data-tx-gap="" lang={ui} dir={UI_DIR[ui]}>
          <TimeBtn ui={ui} label={playLabel} at={gap[0]} playable={playable} onPlay={() => actions.playFrom(gap[0], recordingStart, null)} />
          <span>{gapLabel}</span>
        </p>
      ) : null}
      {paragraph.cues.length > 0 ? (
        <p className={s.paragraph} data-tx-paragraph={first}>
          <TimeBtn
            ui={ui}
            label={playLabel}
            at={paragraph.start}
            playable={playable}
            onPlay={() => actions.playFrom(paragraph.start, recordingStart, first)}
          />
          {" "}
          <span className={s.flow}>
            {paragraph.cues.map((c, i) => (
              <span key={i}>
                {i > 0 ? " " : null}
                <span
                  className={i === active ? `${s.phrase} ${s.current}` : s.phrase}
                  data-cue={first + i}
                  aria-current={i === active ? "true" : undefined}
                >
                  {c.text}
                </span>
              </span>
            ))}
          </span>
        </p>
      ) : null}
    </>
  );
});

/** Its name is in the interface language (`lang`), also inside the recording's text block. */
function TimeBtn({
  ui,
  label,
  at,
  playable,
  onPlay,
}: {
  ui: UiLang;
  label: RoomT;
  at: number;
  playable: boolean;
  onPlay: () => void;
}): JSX.Element {
  const time = formatClock(at);
  return (
    <button
      type="button"
      className={s.time}
      onClick={(e) => {
        e.stopPropagation();
        onPlay();
      }}
      disabled={!playable}
      aria-label={label("room.playFrom", { time })}
      lang={ui}
      data-seek={at}
    >
      <span className={s.clock} dir="ltr">
        {time}
      </span>
    </button>
  );
}
