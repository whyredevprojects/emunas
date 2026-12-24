# emunas_snapshot

The catalog and class notes of the shiurim of Harav Moshe Wolfson zt"l, as published on [emunas.com](https://emunas.com), bundled as Flutter assets. An app that depends on this package has everything but the audio offline. It adds about 17 MB to the app.

- `catalog.json.gzip`: every class, with its audio links
- `notes/<class id>.json.gzip`: the notes of one class in English, Yiddish and Hebrew
- `tanya-timings.json.gzip`: when the Tanya classes read each line, by the line ids of [`seforim_offline`](https://pub.dev/packages/seforim_offline)

The notes are written by AI from the recordings and are not reviewed.

Parse the files with [`emunas_data`](https://pub.dev/packages/emunas_data), whose README has an example. This package has no code beyond the asset names, and no Flutter dependency.

## Versions

`1.<YYYYMMDD>.<n>`: the major version is the version of the format, the minor is the day the data was exported. Any `^1.x` constraint accepts newer data, and the app's `pubspec.lock` pins what it ships.
