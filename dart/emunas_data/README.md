# emunas_data

Dart models and parser for the shiurim of Harav Moshe Wolfson zt"l, as published on [emunas.com](https://emunas.com): the catalog, and the notes of each class in English, Yiddish and Hebrew. The files are in [`emunas_snapshot`](https://pub.dev/packages/emunas_snapshot). This package is pure Dart.

```dart
import 'package:emunas_data/emunas_data.dart';
import 'package:emunas_snapshot/emunas_snapshot.dart';
import 'package:flutter/services.dart';

Future<Uint8List> load(String asset) async =>
    Uint8List.sublistView(await rootBundle.load(asset));

final catalog = parseCatalog(await load(catalogAsset));
final reader = catalog.language('he');

for (final group in catalog.areas.first.items) {
  print(group.title.pick(reader).value);
}

final shiur = catalog.classes.firstWhere((c) => c.hasNotes);
final notes = parseClassNotes(await load(notesAsset(shiur.id)));
print(notes.abstract.pick(reader).value);
```

## Good to know

- **The notes are written by AI from the recordings and are not reviewed.** Show `catalog.aiLabel` with them. That covers everything in `ClassNotes`, and `oneLiner` and `description` in the catalog.
- `pick` returns the text with the language it is really in. Lay the text out by that language, not by the reader's.
- The catalog is one tree: area (spoken language), groups, classes. Every class is in it once, and ids are unique across groups and classes.
- A class recorded in several parts is a group of kind `parts` with one `EmunasClass` per part. Each part has its own notes, timed from its own start.
- Titles repeat ("Bris Milah", "Purim Seudah"). Show the heading, chapter, number or year beside them.
