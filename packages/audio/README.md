# @emunas/audio

Public audio URLs for both sites (integration-plan Amendment A1, work package W2.8). Pure TypeScript,
no dependencies, safe in browsers, Workers and Node.

Audio is served straight from the existing `emunas` R2 bucket on its public custom domain
`media.<domain>` (CORS set on the bucket by the owner). There is no audio Worker, no `/audio/*`
route, no copy into a second bucket and no `AUDIO_ENABLED` switch.

| Export | What |
|---|---|
| `mediaUrl(audioKey, origin)` | `${origin}/${encodeURIComponent(segment)…}`: each `/`-separated segment of the bucket key is percent-encoded (spaces, `#`, `?`, Hebrew → UTF-8 octets), slashes kept, no Unicode normalisation. Throws on an invalid origin or a refused key. |
| `mediaTimeUrl(url, sec)` | `${url}#t=<floor(sec)>` media-fragment link (no-JS seek). |
| `normalizeMediaOrigin(origin)` | `https://host[:port]` only (`http` only for localhost); trailing slash dropped; anything else throws. |
| `refuseKey(key)` | Keys that never become URLs: empty, leading `/`, empty/`.`/`..` segments, backslash, control characters, or containing `transcripts/` or `.vtt`. |
| `unplayableReason(key)` / `isPlayableKey(key)` | Playability rule: only `.mp3` (any case) is playable; `.WMA` and anything else → `not-mp3`. Refused keys are unplayable too. |
| `buildAudioTable(recordings, { origin, only?, onIssue? })` | `recordingId → { canonicalId, size, playable, url }`. `duplicateOf` chains resolve to the canonical recording, whose key gives the URL. Unplayable canonical (or broken chain) → `playable: false, url: null`. Never throws on data; issues go to `onIssue`. Sorted keys. The bucket key is never copied into the table. |
| `mp3SiblingKey(key)` / `servedKey(key, transcoded)` | The `.mp3` key next to a non-mp3 object; the key to link (itself if playable, else its sibling when the original key is listed in `site-policy/audio-transcoded.json`, else null). `buildAudioTable` takes the list as `mp3Siblings` (size then 0, unknown). |
| `DEFAULT_MEDIA_ORIGIN` | `https://media.example.invalid`, the dev placeholder used when `EMUNAS_MEDIA_ORIGIN` is unset. |

`@emunas/corpus` calls `buildAudioTable` during `corpus:build`, writes `.corpus/audio-table.json`
and emits `recordings[].audioUrl` / `playable` in every `PublicShiur`. Apps read those; they do not
need this package except for `mediaTimeUrl`.

Real ingest (2026-11-15): 1,003 in-scope recordings, 1,000 playable, 3 unplayable `.WMA`
(`y-zemanim-adar-purim-02-11-purim-katan`, `…-purim-katan-5779`,
`y-zemanim-kislev-and-choref-02-22-zos-chanukah-5778`), shown as unavailable until someone
transcodes them (owner decision): `npm run transcode:wma` (scripts/transcode-wma.ts, ops-runbook §10)
uploads an MP3 next to each and lists it in `site-policy/audio-transcoded.json`.

## ID3 tag plan

`npm run tags:plan --workspace=@emunas/audio` (`scripts/tag-plan.ts`, rules in `src/tag-plan.ts`)
writes `out/audio-tags/plan.json`, `plan.tsv` and `albums.tsv` (gitignored). The plan covers the
ID3 tags of every downloadable MP3 and its improved copy. It reads `data/derived/ingest.json` and
the two `site-policy/audio-*.json` files, and needs no credentials. It writes nothing to R2: a
separate applier will rewrite the tags in the bucket from `plan.json`.

- Artist and album artist are `Harav Moshe Wolfson zt"l` on every file, the genre is `Speech`, and the
  language is `yid` or `eng`. The Hebrew year goes in `TXXX:HEBREW_YEAR`.
- Each bucket folder has one album (`FOLDER_ALBUMS`). A new folder is an error until it gets a row.
  The Purim CD folders share one album per year, with disc numbers.
- Tracks are numbered `n/total` in file-name order within the folder.
- Titles are in Latin script: the English catalog title, or the file name tidied up, or, for a file
  name with no words, the Latin catalog title plus "part i of n". `TITLE_OVERRIDES` sets titles by
  hand: DOS short names, and one file name in Hebrew letters.
- The comment holds the Hebrew catalog title, heading, sub-title and year. The applier keeps the
  descriptions already in a file's COMM or `TXXX:comment` (`CARRY_OVER_FRAMES`) and drops every other
  existing frame.
- Every file gets the same front-cover picture: `assets/cover.jpg`, a 224×224 baseline JPEG of about
  10 KB. The plan records its size and SHA-256, and the command refuses a progressive JPEG or one
  over 32 KB.
- Duplicates (`duplicateOf`) and untranscoded `.WMA` files are left out.

The command exits 1 on errors: a folder without an album, an empty or non-Latin title, or a stale
override or album row.

## Applying the tags

`npm run tags:apply --workspace=@emunas/audio` (`scripts/tag-apply.ts`) reads `out/audio-tags/plan.json`.
mutagen does the tagging, through `scripts/id3_tag.py` (`pip install mutagen`). The TypeScript script
handles the bucket, with the R2 credentials from `.env`.

- **Dry run (the default):** writes nothing to R2. It reads the tag block and ID3v1 tag of every
  planned object and reports frames added, changed and dropped, and the descriptions it carries
  over. It also downloads a sample (one file per album), tags it locally and runs every check;
  the first few tagged copies stay in `out/audio-tags/sample/`. It writes `dry-run.json` and
  `dry-run.md` there.
- **`--apply [--limit N] [--only <prefix>]`:** the real run. For each object it downloads the file,
  tags it locally and checks it. The audio between the tags must be byte-for-byte unchanged, and the
  tags must read back exactly as planned. It then backs up the original tag blocks to
  `tag-backup/<key>.head` / `.tail` (never overwritten). If the object changed meanwhile it skips
  it; otherwise it uploads the file with the object's headers and checks the size. Done keys go to
  `out/audio-tags/applied.jsonl`, so a rerun continues where the last one stopped.
- **Restore:** a file is its `.head` backup, then the audio, then its `.tail` backup.
- **Afterwards:** purge the media domain's cache and regenerate anything that records sizes or ETags.

## Tests

`npm test`: origin validation, per-segment encoding round-trips (spaces, Hebrew, `#`, `?`, `%`,
NFD), refused keys, playability, the table (duplicates → canonical URL, `.WMA` unplayable, broken
chains), the table over the real `data/derived/ingest.json`, and the tag plan (rules, and invariants
over the real ingest: no errors, every recording once, tracks 1..n per folder).
