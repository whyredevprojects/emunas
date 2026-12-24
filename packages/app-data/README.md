# @emunas/app-data

Exports the site build as the data of the Dart package `emunas_snapshot` (`dart/README.md`).

```
npm run app-data:build -- [--corpus .corpus] [--package-dir dart/emunas_snapshot/data/v1]
```

Run it after `corpus:build`. It writes the same files twice: plain under `.corpus/app/v1/`, where the guard's post-pass can scan them, and gzipped in the package.

- **Input:** `.corpus/`, plus `titles.json` and `tanya-timings.json` here. Never `data/`. The transcript is not exported, and neither are the topic, people and story pages.
- **Format:** `src/types.ts`. `dart/emunas_data` has the same shapes in Dart, so change both together. Published versions last forever: within v1, only add optional fields.
- **Tree** (`src/tree.ts`): area (spoken language), category, then parsha, zman or series. The two printed guides are merged. The build fails when a shiur lands in no group.
- **Parts** (`src/notes.ts`): the app plays one file per class, so each recording of a multi-part shiur is a class of its own (`<shiur id>-part-<n>`) with its own notes, timed from its start.
- **Tanya timings** (`tanya-timings.json`): when each class reads each line of the Tanya. Generated; see `docs/tanya-timings.md`.
- **Titles** (`titles.json`, by shiur id): display titles that replace the catalog's. English classes whose printed title has no English word get an English one, and file-name titles such as "HSHR" get a readable one. The printed title stays in `catalogTitle`. The English titles were written by AI from the printed ones and are not reviewed. A test fails when an English class has no English title.
