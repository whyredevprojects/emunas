# Showing approved Sofer.ai transcripts on Library and Analyze: UX and tech design

Read-only design. Nothing in `/home/user/emunas` was changed. Paths are relative to the repo root.

## 0. What exists today (checked in the code)

| Piece | State |
|---|---|
| Gate `packages/corpus/src/transcript-gate.ts` | Built. `corpus:build` writes `.corpus/transcript/<recordingId>.json` (`{schemaVersion, recordingId, quality, lang, version, cues}`) only with `EMUNAS_TRANSCRIPT_VIEW=on`, an eligibility entry, a `sofer.ai/` model and a matching identity (`model`, `mode`, `transcribedAt`). `readPublishedTranscripts()` is the site-side re-check. |
| Guard `packages/corpus-guard/src/eligible.ts`, `post.ts` | Built. Accepts any shipped `…/transcript/<id>.json` with exactly the gate's shape and version; every other file is scanned as before (so transcript text inlined in HTML would fail the verbatim scan). |
| Eligibility `site-policy/transcript-eligibility.json` | Empty. `packages/config/test/site-policy.test.ts` asserts it is empty. |
| Analyze | A Transcript tab exists behind the build-time `TRANSCRIPT_VIEW` literal (`apps/live/app/features/transcript/`, wired in `listening-room/tabs.tsx`). It is a flat list of cues with a time button each, marks the active cue, has no auto-scroll, finds its files by probing `/data/transcript/<id>.json` for every recording on every room open, and its time buttons pass `end`, so playback pauses after one phrase. There is no `?tab=` parameter; the tab is React state only. |
| Library | Nothing. No emitter, no UI. `apps/quiet/test/shiur-page.test.ts` and `shiur-view.test.ts` assert that the default build has no `transcri…` text. |
| Workflows | `EMUNAS_TRANSCRIPT_VIEW` is not set anywhere in `.github/workflows/`. |

Facts that shape the design:

- The three recordings are each the only recording of their shiur: `yi-emunah-1-01`, `yi-simchos-unc-bar-mitzvah-03`, `en-miscellaneous-en-08`. 39 of 1,063 shiurim have more than one recording, so the multi-recording path must work but cannot be seen on staging with these three.
- Size: about 13 bytes of JSON per second of audio (17.5 KB for 23 min). A 4-hour Purim seudah would be about 200 KB raw, 60 KB brotli.
- The English recording has `language: null`, so the public file's `lang` is null.
- `alignment.checks.soferGaps` has 1 to 5 stretches of 5 to 15 s per recording. One recording also has a `soferRepeats` entry (a phrase Sofer repeated four times in the last 6 s).
- Cleaned (Sidon) audio: times map 1:1. `docs/sites/cleaned-audio-ux.md` requires the improved copy to have the original's duration within 0.5 s, with no trimming or padding, and both players already keep the same local second when switching. No time mapping is needed.
- The guard's meta-comment check (`packages/corpus-guard/src/meta-comment.ts`) fails any built HTML page or data file whose visible text contains `transcri*`, `תמלול*`, `איבערשרייבונג*`, `טראנסקריפ*` and similar. JS bundles are not checked for these, URLs and ids are skipped. This decides the labels (§4).
- Analyze's e2e test "the client bundle carries no transcript component" greps `/transcript/i` over the default build's assets. No code outside the `TRANSCRIPT_VIEW` branch may contain that literal.

## 1. Decisions on the owner's three ideas

1. **Analyze tab plus `?tab=`: yes.** The tab exists; it needs a rebuild of its inside (§2) and the query parameter. `?tab=` works for every tab, not only this one.
2. **Library: do both.** A closed disclosure on the shiur page that opens a fixed-height panel with its own scroll, and inside it a link that opens the same text in Analyze. I agree with the fixed-height panel and would not use a plain link alone: Library readers are the ones least likely to want a second app, and sending them away drops their place in the audio. The panel is closed by default and loads nothing until opened, so the page stays as light and quiet as it is now. One correction to the idea: the text cannot be in the page's HTML (the guard would flag it, rightly), so the panel fetches `/transcript/<id>.json` when opened; without script the disclosure still shows the note and the Analyze link.
3. **Play from here and auto-follow: yes to both, phrase-level.** Two changes to the idea:
   - Show the text as **paragraphs of phrases**, not one row per phrase. 150 to 700 rows with a timestamp each reads like a log. Each paragraph gets one real time button; each phrase inside it is a click target for pointer users.
   - **Follow stops when the reader scrolls** and a "Back to the current place" button brings it back. There is no separate follow switch.

## 2. The read-along view (same behaviour in both apps)

### Layout

- A heading, then one honesty line (§4), then the text.
- Paragraphs: a new paragraph starts after a phrase that ends a sentence (`.`, `?`, `!`, `׃`) once the paragraph is 30 s long, always by 75 s, at every flagged gap, and at every recording boundary. This is a pure function over `cues`.
- Each paragraph: a time button at the inline start (visible `mm:ss` in an LTR isolate, accessible name "Play from 12:34"), then the phrases as inline `<span data-cue>` elements.
- Direction: the text block takes `lang`/`dir` from the file's `lang`; when it is null, from the shiur's language. So a Yiddish shiur reads RTL inside an English interface and the English shiur reads LTR inside the Hebrew one. Controls (heading, note, buttons) follow the interface direction. Use logical CSS properties only.
- Multi-recording shiurim: one section per recording in shiur order, headed "Part n" (only when the shiur has more than one recording). A part with no eligible file shows its heading and one muted line, "No text for this part."
- Flagged gaps: a muted inline marker on its own line between paragraphs, "A few words are missing here.", with a time button that plays the gap. Yes, mark them: otherwise the listener hears 5 to 15 s of speech while the highlight sits still and has no way to know why.

### Play from here

- Paragraph time button and phrase click both seek to `start − 1.5 s` (not before the recording's start) and play. Times are good to 1 to 3 s, so the lead-in keeps the first words from being cut.
- After such a click the clicked phrase is pinned as the active one until the position passes its start, so the highlight does not jump to the phrase before it.
- A phrase click is ignored when the click ended a text selection, when a modifier key is held, or when the audio is not playable. The text stays selectable and copyable.
- Playback continues past the phrase. (The current tab passes `end` and pauses after one phrase; drop that.)
- Keyboard and screen readers use the paragraph buttons (at most 75 s apart) and the scrubber. Phrases are not buttons: 700 tab stops would make the page unusable from the keyboard.

### Auto-follow

- Active phrase: the last phrase whose start is at or before the position (it stays lit through pauses instead of flickering off between phrases). It gets a calm background and `aria-current="true"`. No live-region announcements: they would talk over the shiur.
- Follow is on while this shiur is playing and the view is visible. When the active phrase leaves the comfort band (20% to 65% of the scroll area's height) the area scrolls to put it at 30%. Inside the band nothing moves, so the view moves about once per paragraph, not once per phrase.
- Any scroll the reader makes (wheel, touch, keys, scrollbar) or a text selection pauses follow. A button then appears pinned to the bottom of the scroll area: "Back to the current place", with an arrow pointing up or down toward it. Pressing it scrolls there and resumes follow. Any play-from-here click also resumes it.
- `prefers-reduced-motion: reduce`: no automatic scrolling at all. The button appears whenever the active phrase is out of view and jumps there without animation.
- Scrolling is always inside the transcript's own scroll area, never the page. The area is a `role="region"` with a label and `tabindex="0"` so it can be scrolled from the keyboard, and has `overscroll-behavior: contain`.
- All phrases are in the DOM (no virtual list), so the browser's find-in-page works. Use `content-visibility: auto` on paragraphs for long shiurim.

### Analyze placement

- The tab stays last in the companion tabs, label "Text". It is listed as soon as the shiur file says a recording has text (§5), so there is no probe and no tab popping in late. The file is fetched when the tab is first selected.
- The tab panel holds the scroll area: `block-size: calc(100dvh − header − dock − tab list)`, minimum 20rem, on every screen size. On a phone the reader scrolls the page until the tab list reaches the top, then scrolls the text.
- `?tab=<id>`: read on load for every tab id. An explicit `tab` wins over the tab implied by `m`. Selecting a tab rewrites the URL with `replace` (no history entries, no scroll reset), keeping `t` and `m`; the first tab removes the parameter. An unknown id, or `transcript` on a shiur without text, falls back to the first tab and the parameter is removed. Opening with `?tab=transcript` scrolls the tab list to the top of the viewport.
- The parser must be generic (`tabs.includes(value)`); the literal `"transcript"` stays in `features/transcript/contract.ts` behind `TRANSCRIPT_VIEW`.

### Library placement

- A `<details class="transcript">` after the notes area and before previous/next, closed by default, hidden in print. Summary: "Text of the shiur".
- Inside, in the static HTML: the honesty line and the link "Open the text in Analyze" (`<Analyze shiur URL>?tab=transcript`). With script, the link's `t` is set to the current position on click, so Analyze opens where the listener is.
- With script, opening it fetches the files and renders the view into a panel of `max-block-size: min(60svh, 30rem)` with its own scroll. The page below does not move after the first open.
- It uses the existing player through `initPlayer()`'s return value (`now()`, `seekGlobal()`, `audios`): it listens to `timeupdate`, `play` and `seeking` on the audios. No change to `scripts/player.ts`. The player already docks at the top once playing, so the panel and the controls are visible together.
- Load failure: one line "The text could not be loaded." and a "Try again" button.

### When there is nothing to show

- No eligible recording: nothing. No tab, no disclosure, no link, no empty state. The default builds stay byte-identical in this respect.
- Some recordings eligible: the view appears with the per-part line described above.

## 3. Playback notes

- **Multi-recording:** cues are recording-local; the view adds the recording's `offset` to get shiur-global seconds. Analyze's `room.playAt(global)` and Library's `seekGlobal(global, true)` both already pick the right recording.
- **Cleaned audio:** 1:1, no mapping (§0). Staging checklist: run `npm run cleaned:verify --workspace=@emunas/audio -- --verify-duration` for the three recordings.
- **Noise skipping (Analyze):** skips move the position; the active phrase follows the position, nothing else to do.
- **Performance (Analyze):** `room.now` changes several times a second. Compute the active index in the tab, memoize paragraphs (`React.memo`), and change only two phrases' class per tick.

## 4. Labelling

**Decided by the owner after this design (2026-12-01):** the word "transcript" is allowed. The guard's
meta-comment list no longer holds the transcript words (it still flags judgments of the shiur), and
both apps label the view "Transcript" (yi and he "תמלול"), with the note reworded to say "transcript".
The rest of this section is the original reasoning, kept for the record; the table's strings are
superseded by `apps/live/app/features/transcript/strings.ts` and the `transcript.*` keys of
`apps/quiet/src/components/shiur/strings.ts`.

The guard's meta-comment rule forbids "transcript" and its Yiddish and Hebrew forms in any built page. Library's label is static HTML, so it would fail on every eligible shiur page. Two ways out:

- **Chosen: wording without those words, the same in both apps.** No allow-list entry, the guard's rule stays as tight as it is, and the existing draft tab label ("Text") is kept.
- Alternative if the owner wants the word "Transcript": add entries to `site-policy/meta-comment-allow.json` for Library shiur pages. An entry's phrase would have to be the bare word, which would then also let that word through in generated notes on those pages. I advise against it.

The URL keeps `?tab=transcript` (URLs are not scanned and nobody reads them).

The note says how the text was made and that times are approximate. It says nothing about the shiur.

| Key | en | yi | he |
|---|---|---|---|
| tab (Analyze) | Text | טעקסט | טקסט |
| heading / Library summary | Text of the shiur | טעקסט פונעם שיעור | טקסט השיעור |
| note, `high-asr` | Written down by machine from the recording and not checked by a person. It may contain mistakes, and the times are approximate. | אפגעשריבן דורך א מאשין פון דער רעקארדירונג, און נישט איבערגעקוקט דורך א מענטש. עס קענען זיין טעותים, און די צייטן זענען בערך. | נכתב במכונה מתוך ההקלטה ולא נבדק בידי אדם. ייתכנו בו טעויות, והזמנים מקורבים. |
| note, `reviewed` | Written down from the recording and checked by a person. The times are approximate. | אפגעשריבן פון דער רעקארדירונג און איבערגעקוקט דורך א מענטש. די צייטן זענען בערך. | נכתב מתוך ההקלטה ונבדק בידי אדם. הזמנים מקורבים. |
| gap | A few words are missing here. | דא פעלן עטליכע ווערטער. | כאן חסרות כמה מילים. |
| part | Part {n} | טייל {n} | חלק {n} |
| partNoText | No text for this part. | פאר דעם טייל איז נישטא קיין טעקסט. | אין טקסט לחלק זה. |
| backToCurrent | Back to the current place | צוריק צום יעצטיגן ארט | חזרה למקום הנוכחי |
| playFrom | Play from {time} | (existing `room.playFrom` / `time.playFrom`) | (existing) |
| loading | Loading the text | מ׳לאדט דעם טעקסט | הטקסט נטען |
| failed | The text could not be loaded. | מ׳האט נישט געקענט לאדן דעם טעקסט. | לא ניתן היה לטעון את הטקסט. |
| retry | Try again | פרובירט נאכאמאל | לנסות שוב |
| openInAnalyze (Library) | Open the text in Analyze | עפענען דעם טעקסט אין עיון | פתיחת הטקסט בעיון |

The three staging entries use `quality: "high-asr"`: Sofer.ai output that nobody has proofread. The Yiddish and Hebrew are drafts for the owner's copy pass (the existing strings are marked "not yet signed off" too). None of the strings contains a term on the guard's list; a unit test in each app checks that with `findMetaComments`.

## 5. Data flow

```
data/transcripts/<id>.json ──(gate: flag + eligibility + sofer.ai + identity)──▶ .corpus/transcript/<id>.json
     corpus:build (emitEligibleTranscripts)                                        │
                                                                                   ├─ Analyze: data-build emit ▶ public/data/transcript/<id>.json ▶ build/client/data/transcript/<id>.json
                                                                                   └─ Library: Astro endpoint   ▶ dist/transcript/<id>.json
guard post-pass accepts exactly those files (eligible.ts) and scans everything else as before
```

- **Public file shape (changed, schemaVersion stays 1, nothing has shipped):**
  `{ schemaVersion: 1, recordingId, quality: "reviewed" | "high-asr", lang: string | null, version: <16 hex>, cues: [start, end, text][], gaps: [start, end][] }`.
  `gaps` is always present (may be empty), recording-local seconds, sorted, merged where they overlap, clamped to the duration. It comes from `alignment.checks.soferGaps` with the word count dropped (numbers only, no text). Whisper-derived counts never ship.
- **Analyze:** `data-build/cli.ts emit` already copies the gate's files. Add: it stamps `recordings[].transcript.eligible = true` in `public/data/shiur/<id>.json` for recordings whose file it wrote (schema changes from the literal `false` to a boolean). `.corpus/shiurim/` keeps `false`; the stamp is made by the same build that re-checks the flag, so it cannot go stale.
- **Library:** `readPublishedTranscripts(corpusDir)` at build time tells the shiur page which recordings have text, and a static endpoint `src/pages/transcript/[id].json.ts` writes the same files to `dist/transcript/`. With the flag off `getStaticPaths` is empty and no folder exists.
- **Gate and guard:** unchanged in principle. Only `transcript-gate.ts` reads `data/transcripts`. The guard's shape check learns `gaps`. The guard must report 0 findings with the flag on and with it off.
- **Search:** `allowSearch` stays `false`. Nothing in Pagefind, D1, Vectorize or the quick index reads these files (Library's Pagefind index is built from corpus records, not from HTML). A search hit on text the reader cannot see in the result would present machine text as a finding about the shiur. In-page find covers reading.
- **Search engines:** send `X-Robots-Tag: noindex` on `/transcript/*` (Library) and `/data/transcript/*` (Analyze), so the JSON never appears in a search engine as the site's text.
- **Budgets:**
  - Transcript file: at most 80 KiB brotli and 400 KB raw each (new `transcript` target in `apps/live/data-build/budgets.ts`, replacing the current "no target"; Library checks the same numbers in its build test).
  - File count: one file per eligible recording per site. Library is at 13,392 of 18,000 files, Analyze at about 7,200 data files; all 1,129 recordings would still fit.
  - Library client script: at most 3 KB brotli, in its own chunk, referenced only from pages that have the disclosure. Shiur page HTML grows by under 1 KB on eligible pages and by nothing elsewhere.
  - Analyze: the feature stays out of the default bundle (existing `bundle.test.ts`); with the flag on it is a lazy chunk of at most 5 KB brotli and the room's first load does not fetch a transcript.

## 6. Open points for the owner

1. The label "Text" versus "Transcript" (§4). Decided: "Transcript".
2. `soferRepeats`: `y-sets-emunah-01-a-emunah-yiddish` ends with one phrase written four times. The design shows the text as Sofer gave it and relies on the note. If that is not acceptable, the approver should not approve recordings with a `soferRepeats` entry until the pipeline fixes them; the site should not edit the text.
3. CLAUDE.md says the exception "is planned". Once this ships, that sentence and "Transcripts are never shown on the sites" want a small edit by the owner. Done: the section is now "Transcripts on the sites: only through the transcript gate".

## 7. Implementation plan

Two workstreams on one branch. No file is touched by both.

### Contract (owned by A; B relies on it)

- **A's first commit is the contract commit** (gate shape, guard shape, shared view module). B develops against the text below from the start and runs its flag-on tests once that commit is on the branch.
- File shape: as in §5. `lang` may be null; the consumer falls back to the shiur's language.
- Shared pure module `@emunas/corpus/transcript-view` (`packages/corpus/src/transcript-view.ts`, browser-safe, no Node imports):
  - `type PublicTranscriptFile`
  - `parsePublicTranscript(body: unknown, recordingId: string): PublicTranscriptFile | null`
  - `transcriptParagraphs(file, offset): { start: number; cues: { t: number; end: number; text: string }[]; gapBefore: [number, number] | null }[]` (shiur-global seconds)
  - `activeCueIndex(starts: readonly number[], now: number): number`
  - `PLAY_LEAD_SEC = 1.5`
- Build-side reader: `readPublishedTranscripts(corpusDir)` from `@emunas/corpus/transcript-gate` (exists).
- URLs: Analyze serves `/data/transcript/<recordingId>.json`; Library serves `/transcript/<recordingId>.json`.
- Query parameter: `tab`, value `transcript`, on `/{ui}/s/{shiurId}`; combines with `t` (seconds) and `m`. B builds the link itself from `links.live.shiur(ed, id)` with the URL API; `packages/links` is not changed.
- Flag: `EMUNAS_TRANSCRIPT_VIEW=on`. Policy override for tests: `EMUNAS_SITE_POLICY_DIR`.
- i18n: each app keeps its own table next to its feature (as today), with the copy in §4. No shared i18n file changes.

### Workstream A: Analyze, shared packages, data build, policy, workflows

Files:

- `packages/corpus/src/transcript-gate.ts`: read `alignment.checks.soferGaps` (optional), add `gaps` to `PublicTranscriptSchema` and `toPublicTranscript`.
- `packages/corpus/src/transcript-view.ts` (new) and `packages/corpus/package.json` (export).
- `packages/corpus-guard/src/eligible.ts`: `PUBLIC_KEYS` and shape check include `gaps`.
- `packages/corpus/test/transcript-gate.test.ts`, `packages/corpus/test/transcript-view.test.ts` (new), `packages/corpus-guard/test/eligible.test.ts`, `packages/corpus-guard/test/guard.test.ts`.
- `site-policy/transcript-eligibility.json` (the three entries, §8), `site-policy/README.md`, `packages/config/test/site-policy.test.ts` (replace "ships empty" with: every entry validates, model starts with `sofer.ai/`, `allowSearch` is false, identity equals the current transcript).
- `apps/live/data-build/schemas.ts`, `cli.ts`, `emit.ts` (stamp `transcript.eligible`), `budgets.ts` (transcript target); `apps/live/app/data/types.ts` if the type lives there.
- `apps/live/app/features/transcript/`: `TranscriptTab.tsx` (rewrite), `contract.ts` (re-export the shared module, keep `TRANSCRIPT_TAB` and `transcriptPath`), `use-transcripts.ts` (load on first selection, error and retry), `use-follow.ts` (new), `Transcript.module.css` (new), `strings.ts`, `index.ts`, and their tests.
- `apps/live/app/features/listening-room/`: `tabs.tsx` (tab from the descriptor, lazy panel), `ListeningRoom.tsx` and `model.ts` (`?tab=` read and write), `room.test.tsx`, `model.test.ts`.
- `apps/live/public/_headers` or the Live Worker: `noindex` for `/data/transcript/*`.
- `apps/live/test/e2e/transcript.spec.ts` (new) and the Playwright config for a flag-on build.
- `.github/workflows/deploy.yml`, `.github/workflows/ci.yml` (§8), `tests/chain/site-chain.ts` and its test if the step list changes.
- Docs: `docs/sites/tech-live.md` §3.5, `docs/sites/ops-runbook.md` (new section: approving a recording, the staging preview).

Components: `TranscriptTab` (region, heading, note, parts), `TranscriptPart`, `Paragraph` (memo), `GapMarker`, `BackToCurrent`, hook `useFollow(scrollerRef, activeEl, playing)`.

i18n keys (`features/transcript/strings.ts`): `tx.tab`, `tx.heading`, `tx.note.highAsr`, `tx.note.reviewed`, `tx.gap`, `tx.part`, `tx.partNoText`, `tx.backToCurrent`, `tx.loading`, `tx.failed`, `tx.retry`. Remove `tx.none`, `tx.reviewed`, `tx.highAsr`, `tx.note`.

Tests:

- Unit: gate emits `gaps` (merged, clamped, no counts) and still nothing for flag off, identity mismatch or a non-Sofer model; guard accepts the new shape and rejects a file without `gaps` or with an extra key; `transcriptParagraphs` (sentence break, 75 s cap, gap, recording boundary), `activeCueIndex`; strings hold no guard term in any `UI_LANGS` language.
- Component (jsdom): tab listed from the descriptor without a fetch; fetch on first selection; phrase click calls `playAt(start − 1.5)` with no `end`; pinned active phrase; RTL text block inside an LTR interface and the reverse; null `lang` falls back to the shiur's; partial eligibility shows the per-part line; follow pauses on a user scroll and the button resumes it; reduced motion never scrolls.
- `?tab=`: opens the named tab; `tab` beats `m`; unknown value or no text falls back and is removed; selecting a tab uses `replace` and keeps `t`.
- Existing `bundle.test.ts` and the e2e bundle grep stay green with the flag off.
- `site.test.ts`: extend to the stamped descriptor, `gaps`, and the transcript budget; guard 0 findings with the flag on and off.
- e2e (flag-on build, synthetic fixture): open `/en/s/<id>?tab=transcript`, play from a phrase, the highlight moves, scroll away, press the button; keyboard reaches the scroll area and the paragraph buttons; axe clean in `en`, `yi`, `he`.

Acceptance:

- Default build: no `transcript/` folder, no transcript code in the bundle, guard 0 findings, all existing tests green.
- Flag on with the three entries: exactly three files in `.corpus/transcript/` and `build/client/data/transcript/`; the three shiurim show the tab at once; every other shiur shows none and fetches nothing; guard 0 findings; budgets pass.
- `?tab=transcript` works on load and survives a reload; other tabs get `?tab=` too.
- Play from here, follow, pause on scroll, back to current, and reduced motion behave as in §2 on a desktop and a phone, in all three interface languages.
- Switching between original and improved audio keeps the highlight on the same phrase.

### Workstream B: Library

Files:

- `apps/quiet/src/components/transcript/Transcript.astro` (new): the `<details>`, summary, note, Analyze link, an empty panel, strings and recording list in `data-*` attributes. Renders nothing when no recording is eligible.
- `apps/quiet/src/components/transcript/published.ts` (new): memoized `publishedTranscripts(corpusDir)` over `readPublishedTranscripts`, and `eligibleParts(shiur)`.
- `apps/quiet/src/components/transcript/strings.ts` (new, separate from `shiur/strings.ts` so `shiur-view.test.ts` keeps passing), `transcript.css` (new).
- `apps/quiet/src/scripts/transcript.ts` (new): fetch on first open, render with `transcriptParagraphs`, play from here through the player, follow, back to current, the `t` on the Analyze link.
- `apps/quiet/src/pages/transcript/[id].json.ts` (new): the static endpoint.
- `apps/quiet/src/components/shiur/ShiurPage.astro` (place the component; keep `initPlayer`'s return value and import `scripts/transcript.ts` dynamically only when the disclosure is on the page), `apps/quiet/src/pages/[ed]/shiur/[id]/index.astro` (pass the eligible parts).
- `apps/quiet/public/_headers` (`/transcript/*`: `Cache-Control: public, max-age=3600` and `X-Robots-Tag: noindex`), `apps/quiet/src/styles/print.css` (hide the disclosure).
- Tests: `apps/quiet/test/transcript.test.ts`, `transcript-page.test.ts`, `e2e/transcript.test.ts` (new).
- Docs: `docs/sites/tech-quiet.md` §3.6, `docs/sites/concept-quiet.md` §9.
- `site-policy/meta-comment-allow.json` belongs to B but should stay empty.

Components: `Transcript.astro` (static shell) and the client module (`render`, `follow`, `backToCurrent`), both using the shared view module.

i18n keys (`transcript/strings.ts`): `transcript.summary`, `transcript.note.highAsr`, `transcript.note.reviewed`, `transcript.openInAnalyze`, `transcript.gap`, `transcript.part`, `transcript.partNoText`, `transcript.backToCurrent`, `transcript.loading`, `transcript.failed`, `transcript.retry`; the time button reuses `time.playFrom` and `time.playFromPart`.

Tests:

- Unit: strings hold no guard term in any `UI_LANGS` language; link builder gives `…/s/<id>?tab=transcript` and adds `t`; client module on a DOM fixture: lazy fetch on first open only, paragraphs, gap marker, per-part line, phrase click calls `seekGlobal(start − 1.5, true)`, follow pause and resume, reduced motion, failure and retry; script size at most 3 KB brotli.
- Page build (mini corpus, synthetic transcript, as `apps/live/app/features/transcript/site.test.ts` does): flag off gives no disclosure, no `dist/transcript/`, and the existing `/transcri/` assertions hold; flag on gives one `dist/transcript/<id>.json`, the disclosure on that shiur's page in every edition from `UI_LANGS` and on no other page, no cue text in any HTML file, and the guard post-pass over `dist` with 0 findings (and a "flag-off" finding when the same output is checked without the flag).
- e2e: open the disclosure, the text loads, play from a phrase, highlight moves, scroll away and return, the page below does not shift, the Analyze link carries `tab` and `t`; without script the disclosure shows the note and the link; RTL and LTR editions; keyboard; axe clean; the footer dedication is still the last line.

Acceptance:

- Default build output is unchanged for every page (no disclosure, no file, no reference to the script).
- Flag on with the three entries: three files in `dist/transcript/`; the three shiur pages show the closed disclosure in `en`, `yi` and `he`; opening it loads the text in a panel of fixed maximum height with its own scroll.
- The "Open the text in Analyze" link opens Analyze on the Transcript tab at the listener's position.
- Guard 0 findings on `apps/quiet/dist`; file and size budgets pass; `meta-comment-allow.json` is still `[]`.

## 8. Staging preview

1. Eligibility entries (A commits them; identity values are the transcripts' current top-level fields; put the approver's name in `approvedBy`):

```json
{
  "policyVersion": 1,
  "eligible": {
    "y-sets-emunah-01-a-emunah-yiddish": {
      "model": "sofer.ai/v1", "mode": "text-anchored", "transcribedAt": "2026-12-01T00:46:46.381211Z",
      "quality": "high-asr", "approvedBy": "<owner>", "approvedAt": "2026-12-01", "allowSearch": false,
      "note": "staging preview"
    },
    "y-simchos-bar-mitzvah-03-bar-mitzva-toldos": {
      "model": "sofer.ai/v1", "mode": "text-anchored", "transcribedAt": "2026-12-01T00:46:46.396041Z",
      "quality": "high-asr", "approvedBy": "<owner>", "approvedAt": "2026-12-01", "allowSearch": false,
      "note": "staging preview"
    },
    "e-english-topics-08-e-misc-satmar": {
      "model": "sofer.ai/v1", "mode": "sofer-timestamps", "transcribedAt": "2026-12-01T00:47:11.837951Z",
      "quality": "high-asr", "approvedBy": "<owner>", "approvedAt": "2026-12-01", "allowSearch": false,
      "note": "staging preview"
    }
  }
}
```

   Committing these is safe for production: with the flag off the gate and the guard read neither this file nor any transcript. If a recording is re-transcribed, its `transcribedAt` changes and the entry stops matching until it is re-approved.

2. The flag. It must be set for the whole chain (corpus build, Live data build, both app builds, guard post-pass), so it goes in the job's `env`:
   - `deploy.yml`, job `deploy`: `EMUNAS_TRANSCRIPT_VIEW: ${{ (inputs.target || 'production') == 'staging' && vars.EMUNAS_TRANSCRIPT_VIEW || '' }}`. Production cannot get the flag by accident; going live later is a deliberate one-line change. Also add `EMUNAS_TRANSCRIPT_VIEW: ""` to the unit-test step's blanked variables.
   - In GitHub: Settings, Environments, `staging`, Variables: `EMUNAS_TRANSCRIPT_VIEW` = `on`.
   - Optional, for per-PR previews: `ci.yml`, job `build`: `EMUNAS_TRANSCRIPT_VIEW: ${{ vars.EMUNAS_TRANSCRIPT_VIEW_PREVIEW || '' }}` with a repository variable of that name. A different name is used on purpose, because a repository-level variable is inherited by the `production` environment. The `e2e` job stays flag-off and keeps proving the default bundle is clean.
3. Deploy: Actions, `deploy`, Run workflow, pick the branch, `target: staging`. This is the right preview for this feature, because Library's link goes to the staging Analyze host; in a `pr-<n>` preview that link points at whatever staging currently runs.
4. Check on `https://emunas-quiet-staging.<sub>.workers.dev` and `https://emunas-live-staging.<sub>.workers.dev`:
   - `/{ed}/shiur/yi-emunah-1-01/`, `/{ed}/shiur/yi-simchos-unc-bar-mitzvah-03/`, `/{ed}/shiur/en-miscellaneous-en-08/` for each of `en`, `yi`, `he`;
   - `/{ui}/s/<same ids>?tab=transcript` in Analyze;
   - a shiur without an entry shows nothing new in either app;
   - the run's guard post-pass line reads "9 eligible transcript files" (three each in `.corpus`, the Library output and the Analyze output) and 0 findings;
   - `cleaned:verify -- --verify-duration` passes for the three recordings, and switching audio version keeps the highlight in place.
5. Local equivalent: `EMUNAS_TRANSCRIPT_VIEW=on npm run site:chain`.
