# Dart packages

What reads the data of the Emunas app from Dart:

| Package | Holds |
|---|---|
| `emunas_data` | The models and the parser. Pure Dart. The Emunas app (in the lessons2 repository) uses it. |
| `emunas_snapshot` | The files: the catalog, one notes file per class and the Tanya timings, as Flutter assets. The Chassidus archive reads it; the app did until it began to download the data. |

New data reaches the app from `app-data.emunas.com`, with each merge to `main` ([packages/app-data](../packages/app-data/README.md)). It reaches the archive as a new `emunas_snapshot` version.

## Building the data

`emunas_snapshot/data/` is generated and not in git. From the repo root, after `npm ci`:

```sh
export EMUNAS_MEDIA_ORIGIN=https://media.emunas.com
npm run corpus:build
npm run app-data:build
cd dart && dart pub get
(cd emunas_data && dart test)
(cd emunas_snapshot && dart test)
```

`packages/app-data` does the export and describes the format. It reads the site build (`.corpus/`), never `data/`, so the sites' rules on what may be published hold here too. The workflow `app-data.yml` also runs the guard over the exported files.

To use a checkout before publishing, build the data and add a git-ignored `pubspec_overrides.yaml` at the app's workspace root:

```yaml
dependency_overrides:
  emunas_data: { path: ../emunas/dart/emunas_data }
  emunas_snapshot: { path: ../emunas/dart/emunas_snapshot }
```

## Publishing

**A version on pub.dev cannot be deleted**, and neither can the notes in it. Publish only when the owner says so.

pub.dev accepts automated publishing only for a package that already exists, so the first version of each is published by hand, `emunas_data` first. Build the data as above, including the guard steps in `app-data.yml`, then run `dart pub publish` in each package folder.

After that, on each package's Admin page on pub.dev, enable publishing from GitHub Actions for `whyredevprojects/emunas` with the tag pattern `emunas_data-v{{version}}` or `emunas_snapshot-v{{version}}`. From then on, pushing a tag publishes:

- `emunas_data-v1.1.0`: the version must match its `pubspec.yaml`, and `CHANGELOG.md` should describe it.
- `emunas_snapshot-v1.20270115.0`: `1.<YYYYMMDD>.<n>`; the workflow writes the version into the pubspec.

The major version of both is the format's version (`data/v1`).
