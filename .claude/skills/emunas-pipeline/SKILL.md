---
name: emunas-pipeline
description: Run, resume or redo the emunas shiurim data pipeline (Harav Moshe Wolfson shiurim) - buy Sofer.ai transcriptions and align them, ingest the catalogs, and process every shiur with Opus subagents into extractions and bilingual write-ups via batch runs, then translate the published text into further languages (Hebrew) as overlays. Use when the user wants to (re)run processing, add or replace transcripts (e.g. Sofer.ai transcriptions paid for by sponsors), translate (P4c), check progress, or fix a stuck batch.
---

# Emunas pipeline

Turns transcripts of ~1,000 shiurim into structured data (sections with timestamps, summaries, sources, insights, stories, Q&A, takeaways) and a long-form write-up, in English and Yiddish, using Claude Opus subagents; P4c then translates the published text into further languages (today Hebrew) as overlay files. Work happens on the session's own branch and reaches `main` through a pull request; progress survives in git. This session runs the batches itself: there is no separate runner session or scheduled task.

Read these before acting: `docs/data-generation-plan.md` (what and why), `docs/pilot-results.md` (model choice: Opus for everything, no cleanup pass), `docs/batch-runbook.md` (the exact per-batch procedure).

## Pieces

| Thing | Where |
|---|---|
| Catalogs (2012 pocket guide + uncatalogued guide) | `data/catalog/` |
| Transcripts, compact, one per recording. **The repo is their only home** (no R2 copy) | `data/transcripts/<recordingId>.json` (fields: key, duration, model, mode, transcribedAt, segments `[start,end,text]`, `alignment` on Sofer.ai ones) |
| Whisper transcripts replaced by Sofer.ai ones (kept as the alignment reference) | `data/transcripts-whisper/<recordingId>.json` |
| Sofer.ai purchases: ledger of every submission, raw responses | `data/sofer/ledger.json`, `data/sofer/raw/<recordingId>.json` (`scripts/sofer.ts`, `scripts/lib/sofer*.ts`) |
| Shiur / recording / series records | `data/derived/ingest.json` (`npm run ingest`) |
| Work queue, one entry per in-scope shiur | `data/derived/manifest.json` (`npm run batch:*`) |
| Outputs | `data/derived/shiurim/<shiurId>/{input.txt,meta.json,extraction.json,writeup.json}` |
| Audits, usage log | `data/derived/audits/`, `data/derived/usage.tsv` |
| Prompts | `prompts/run-shiur.md` (per-shiur agent), `p4-extract.md`, `p4b-writeup.md`, `yiddish-style.md`, `p4c-translate.md`, `hebrew-style.md`, `audit.md`, `judge.md` |
| Translations (P4c): further content languages (`TRANSLATION_LANGS` in `src/types.ts`, today `he`) as overlays keyed by text path and pinned to a hash of the en/yi source | `data/derived/shiurim/<shiurId>/i18n/<lang>.json`, `data/derived/corpus/i18n/<lang>/<part>.json` (`npm run translate`, `scripts/translate.ts`; procedure in `docs/translation-runbook.md`) |
| Which transcripts may be processed | `config/asr-policy.json` |

`data/transcripts-whisper/` is kept on purpose (the owner may use it later). For now it is used only for alignment timing (`sofer:align`), the `soferGaps` check and ingest's duplicate hash (and the site guard reads it to catch leaks), never as content for processing, translation or the sites.

R2 (bucket `emunas`) holds only audio now. `ingest` lists it for audio keys and sizes and needs `.env` with `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. It is gitignored: ask the user for the keys (never commit them, never print them). Batches, Sofer.ai and alignment run from the repo alone. The bucket still has leftover `transcripts/` objects from before; ingest ignores them, and the owner may delete them.

## Common jobs

### Check progress
```
git pull && npm run -s batch:status
```
### After transcripts change
Commit the new `data/transcripts/` files, then `npm run -s ingest && npm run -s batch:init`. `batch:init` keeps every status; new shiurim come in as pending.

### Add new recordings (e.g. from an outside site)
Done once for the Chabad 19 Kislev melave malka talks (commits "Catalog the Mashgiach's 19 Kislev..." through "Corpus: add the 15 new 19 Kislev shiurim incrementally").
1. **Check for duplicates first, by audio.** File names and lengths are not enough: 3 of 18 such files were recordings already in the collection under other names (a Chanukah file, a parsha file), with an announcement added at the start. Compare text similarity of the extractions (catches candidates after processing) and, before upload, cross-correlate a minute of audio against likely candidates (same zman/parsha, length within a minute). A copy goes in the catalog with `duplicate_of`, not as a new shiur.
2. **Catalog before R2.** Add rows to `data/catalog/uncatalogued-guide.json` (and the file to `uncatalogued-audio.json`) first: ingest fails on bucket audio that no catalog lists, but only warns on catalog rows without audio. Rows from an outside source carry `"source"` and its ids in the note.
3. **Transcribe on Kaggle** (the user's account; `KAGGLE_API_TOKEN`): Yiddish with `ivrit-ai/yi-whisper-large-v3-ct2`, faster-whisper, float16, sequential `beam_size=5`, `vad_filter=True`, `condition_on_previous_text=False`, `language="yi"`; mark `"mode": "careful"` so `config/asr-policy.json` accepts it. Stock Whisper language detection calls Yiddish "de" (and sometimes "en"): check any file it routes to English. Write each result straight to `data/transcripts/<recordingId>.json` in the compact shape (`CompactTranscript` in `src/types.ts`) and commit it; nothing goes to R2. Or buy it from Sofer.ai (below).
4. **Sidon copy** for every playable recording at `fixed/sidon/<audio key>` (sarulab-speech/sidon-v0.1, 96 s chunks, fp16; MP3 48 kHz mono 64 kbps, loudnorm -16 LUFS, the original's tags copied). `npm run cleaned:verify --workspace=@emunas/audio -- --verify-duration` must pass (within 0.5 s).
5. Upload the audio, commit the transcripts, then `ingest`, `batch:init`; run the batch (`docs/batch-runbook.md`) and P4c for the new shiurim.
6. **Corpus layer, incrementally:** `corpus:aggregate`; agents write a new `topic-tags/chunk-NN-<name>.json` (closed list), aliases/new entities, story tellings and teaching-cluster members (each agent its own files); `corpus:link`; `corpus:assemble` (integrity must show no issues, existing shiur-tags unchanged except where new aliases add a link); then P4c for the corpus parts `translate -- status he` reports.

### Replace transcripts with Sofer.ai (sponsor-funded, a few hundred dollars at a time)
Sofer.ai standard batch costs $1.00 per audio hour (v1 model, done within 24 h) and returns **text only** for Yiddish. We time it ourselves against the Whisper transcript. The whole catalog is about 886 h (yi 670, en 216). The budget is the user's: never submit without an explicit `--max-usd` they gave in this conversation.

1. **Plan (free).** `npm run -s sofer:plan -- --series <id> | --shiur <ids> | --lang yi|en [--limit-hours N] [--check-urls]`. Shiurim are taken whole, and duplicates are skipped. The pre-check leaves out every recording that already has a Sofer.ai transcript, a raw file or a live ledger row, so nothing is paid for twice. Show the user the totals.
2. **Key.** `SOFER_API_KEY` in `.env`, or have the user save it for host `api.sofer.ai` (request_credential). Never ask for it in chat.
3. **Submit.** The ledger must be committed first. Run `npm run -s sofer:submit -- <same selection> --max-usd <X> --yes`. It checks the budget (counting today's earlier submissions), HEADs every audio URL (`https://media.emunas.com/<key>`) and checks the Sofer.ai balance, then writes `data/sofer/ledger.json` before polling. **Commit and push the ledger immediately.** A row with status `UNKNOWN` (submit failed mid-call) blocks resubmission until someone checks the Sofer.ai dashboard and fixes it by hand.
4. **Fetch.** `npm run -s sofer:fetch` writes `data/sofer/raw/<recordingId>.json` for every completed job. It is slow on purpose (5 requests/minute). `sofer:status` summarizes the ledger. Commit the raw files and the ledger.
5. **Align.** Note `git rev-parse HEAD`, then run `npm run -s sofer:align` (or `-- <recordingIds>`; `--dry-run` first).
   - It anchors Sofer.ai's words to the Whisper words and their times, cuts segments of about 4–10 s, and writes `data/transcripts/<id>.json` with `model: "sofer.ai/<model>"` and an `alignment` block. It moves the Whisper file to `data/transcripts-whisper/` once.
   - Owner-verified corrections go in `data/sofer/corrections.json` (`[{recordingId, find, replace, near, note}]`; `find` must match exactly once within ±20 s of `near`, else the file fails); they are applied before aligning and recorded in `alignment.corrections`. Never edit `data/sofer/raw/`.
   - Files with errors are not written. Files with `needsAudioAlignment` (long unanchored stretches) are written but wait for an audio forced-alignment pass (MMS, `ctc-forced-aligner`, best on a rented GPU), which is not built yet: list them for the user.
   - Warnings to pass on to the user, who may want to listen: `soferGaps` (stretches Whisper transcribed that Sofer.ai left out) and `soferRepeats` (a phrase Sofer.ai repeated, usually where it lost the audio). Sofer.ai also mishears an occasional citation; the processing agents can't hear it, so name such spots too.
   - **Track the repeats** after every align: `npm run -s sofer:repeats` rewrites `data/sofer/repeats-report.json` (commit it) and prints how many back-to-back repeats are 3+, 4+ and 5+, and in how many recordings. Report those counts to the user each time. Nothing acts on repeats yet; the user decides once more of the catalog is transcribed. Their thinking so far (2026-12-01): a 2-copy repeat is usually how he spoke and is fine. At 3 copies nothing is lost after the second, so the text could be shown once or twice with a note that the recording may be poor there. At 4 that is more likely, and at 5+ it is almost certainly a stretch where the sound was too poor to make out (the one 4-copy case so far, the end of yi-emunah-1-01, was unintelligible audio, not missed content). Do not trim or mark repeats until they decide.
   - Measured on the first 3 recordings: about 53–65% of words anchor to Whisper. Against Sofer.ai's own English word timings, text anchoring put the median word 0.6 s off, 95% within 3.5 s.
6. **Re-queue.** `npm run -s batch:reset-changed -- <that commit> --dry-run`, check the list, run it without `--dry-run`, then `ingest` and `batch:init`. `config/asr-policy.json` already accepts `sofer.ai/` transcripts. Commit and push.
7. **Process** with batches (below) and P4c for those shiurim.
8. **Remap their corpus links.** Run `npm run -s corpus:remap -- <commit from step 5> <shiurIds...> --dry-run --review out/remap-review.json`. Have an Opus agent decide each review item against the old and new extractions, and write its answers as a `--decisions` file (`[{shiurId, kind, old, new|null}]`). Then run it for real with `--decisions`. It rewrites the corpus inputs (topic-tags, raw/links, stories, teaching-clusters, concepts' examples) and runs `corpus:assemble`, whose integrity must show no issues. Don't run `corpus:link` in between: it would recompute every source link from the aliases.
9. **Merge as you go.** With the remap done, converted shiurim can reach `main` in each PR.
10. **When the conversion is finished** (or the sponsor money is spent), run one full corpus pass over everything: `corpus:aggregate`, the agent files against the existing closed topic list (add topics only where the new data clearly calls for them), `corpus:link`, `corpus:assemble`, then P4c of the corpus parts. That is where the better text pays off: new stories and sources get linked, duplicate stories merge, and teaching clusters are rebuilt. Corpus files point into extractions **by index**, so never re-extract a shiur without step 8 or this pass.

**Showing Sofer.ai transcripts on the sites.** Automatic: once a recording's `data/transcripts/<id>.json` is a Sofer.ai transcript (`model` starts with `sofer.ai/`), the transcript gate publishes it on both sites at the next build, with no approval step. To hold back a specific bad transcript, add it to `site-policy/transcript-exclusions.json` (`docs/sites/ops-runbook.md` §13). The gate and guard never publish any other model; Whisper text never reaches the sites (CLAUDE.md).

### Run batches
Follow `docs/batch-runbook.md` in this session: `batch:next` prints one prompt per group, each goes to an Opus subagent (Agent tool, at most 18 at once), then `batch:finalize`, one audit, commit and push to your branch.
- Batch size: one shiur costs ~155–190k subagent tokens (Opus, extraction + write-up in one agent). Ask the user what share of their session limit a batch may use and calibrate from the first batch: on Max 5x a 60-shiur batch used ~80% of a 5-hour window; on Max 10x use ~135.

### Translate into Hebrew (P4c)
Follow `docs/translation-runbook.md`; the agent contract is `prompts/p4c-translate.md`, the wording rules `prompts/hebrew-style.md`. Translation reads only the published en/yi text, never transcripts, `input.txt` or `heardAs`/`asrNotes`.
```
npm run -s translate -- status he                          # done / stale / missing
npm run -s translate -- status he --missing --shard 2/5    # shiur ids still to do in shard 2 of 5
npm run -s translate -- source he <shiurId...>             # sources into out/translate/he/shiurim/
npm run -s translate -- corpus-source he                   # corpus parts into out/translate/he/corpus/
npm run -s translate -- validate <file...>                 # check outputs before committing
```
- Work through the shards (`--shard k/N`) in this session, launching Opus subagents on groups of 3–4 shiurim or 1–2 corpus parts with the runbook's prompt template. Run one group alone first and read it against `hebrew-style.md`.
- Validate every output yourself, commit only `data/derived/**/i18n/**` (never `out/`), push every few groups.
- A shiur reprocessed after translation shows as **stale** in `status`: translate it again. The sites skip stale overlays and fall back to Yiddish meanwhile.
- Another language: "Adding another language" in the runbook.

### Change prompts
Edit the prompt and bump its version constant (`scripts/lib/versions.ts`); `batch:next` refuses to run if prompt headers and versions disagree. Re-run already-done shiurim only if the change matters: `npm run -s batch:mark -- <id> pending`.

## Known problems and fixes

- **Dropped task notification.** A worker restart can drop a subagent's notification. Never wait more than 15 minutes: check the agent's output files on disk, log missing usage as `0 0 0 no-usage`, finalize, commit, push.
- **Language starvation.** `batch:next` interleaves languages by catalog order; if one language stalls, run a batch with `--lang en|yi`.
- **Subagent limit.** At most 20 concurrent subagents per session; the runbook keeps 18.
- **Agents using stray tools.** Agent prompts say file and shell tools only. Haiku did this more than Opus; don't use Haiku for extraction (it also lost every quality comparison).

## Quality checks
- `npm run -s validate -- <files>` runs every structural rule (timestamps tile, caps, both languages present, source-reference rules, write-up length).
- Each batch audits one random shiur (`prompts/audit.md`); `serious` marks it `needs_review`.
- For model or prompt comparisons, follow the pilot setup: blind X/Y pairs (`scripts/blind-pair.ts`) judged by Opus with `prompts/judge.md`, counting concrete errors.
