# @emunas/app-data

Exports the site build as the data of the Emunas app: served at `app-data.emunas.com`, where the app downloads it, and as the Dart package `emunas_snapshot` (`dart/README.md`), which the Chassidus archive reads.

```
npm run app-data:build -- [--corpus .corpus] [--package-dir dart/emunas_snapshot/data/v1] [--server-dir packages/app-data/dist]
```

Run it after `corpus:build`. It writes the same files three times: plain under `.corpus/app/v1/`, where the guard's post-pass can scan them, gzipped in the package, and gzipped for the server.

## The server

`wrangler.jsonc`: a Worker of static files, deployed from `main` by `.github/workflows/app-data.yml` after the guard passed.

- `/v1/manifest.json` lists every file with its size and hash. The app asks for it each time it starts, and downloads what it doesn't have.
- `/v1/files/<sha256>.json.gz` never changes, so whoever has it keeps it. A class whose notes changed is one small file; a title is the catalog (0.4 MB).
- The data goes live with a merge to `main`, for apps that people already have. **Within v1, only add optional fields.** A change that an old app can't read is a `v2` folder beside `v1`, and `v1` goes on being built.

## The files


- **Input:** `.corpus/`, plus `titles.json`, `tanya-timings.json` and `tanya-starts.json` here. Never `data/`. The transcript is not exported, and neither are the topic, people and story pages.
- **Format:** `src/types.ts`. `dart/emunas_data` has the same shapes in Dart, so change both together. Published versions last forever: within v1, only add optional fields.
- **Tree** (`src/tree.ts`): area (spoken language), category, then parsha, zman or series. The two printed guides are merged. The build fails when a shiur lands in no group.
- **Parts** (`src/notes.ts`): the app plays one file per class, so each recording of a multi-part shiur is a class of its own (`<shiur id>-part-<n>`) with its own notes, timed from its start.
- **Tanya timings** (`tanya-timings.json`): when each class reads each line of the Tanya. Generated; see `docs/tanya-timings.md`. With it, `starts`: where each chapter begins in a class without timings that learns more than one (`tanya-starts.json`, by hand).
- **Titles** (`titles.json`, by shiur id): display titles that replace the catalog's. English classes whose printed title has no English word get an English one, and file-name titles such as "HSHR" get a readable one. The printed title stays in `catalogTitle`. The English titles were written by AI from the printed ones and are not reviewed. A test fails when an English class has no English title.
