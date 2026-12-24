import 'dart:io';

import 'package:emunas_data/emunas_data.dart';
import 'package:emunas_snapshot/emunas_snapshot.dart';
import 'package:test/test.dart';

/// Flutter serves a package's file `data/…` as `packages/<name>/data/…`.
File _file(String asset) =>
    File(asset.replaceFirst('packages/emunas_snapshot/', ''));

/// Reads the real data: run `npm run app-data:build` first.
void main() {
  final catalog = parseCatalog(_file(catalogAsset).readAsBytesSync());

  test('has both areas and a media host an app can play from', () {
    expect(catalog.areas.map((a) => a.id), ['en', 'yi']);
    expect(catalog.classes.length, greaterThan(1000));
    for (final c in catalog.classes) {
      for (final url in [c.audioUrl, ?c.improvedAudioUrl]) {
        expect(Uri.parse(url).scheme, 'https', reason: c.id);
        expect(url, isNot(contains('.invalid/')), reason: c.id);
      }
    }
  });

  test('the Tanya timings fit their classes', () {
    final timings = parseTanyaTimings(
      _file(tanyaTimingsAsset).readAsBytesSync(),
    );
    final classes = {for (final c in catalog.classes) c.id: c};
    expect(timings.classes, isNotEmpty);
    for (final MapEntry(key: id, value: readings) in timings.classes.entries) {
      expect(readings, isNotEmpty, reason: id);
      expect(readings.last.end, lessThanOrEqualTo(classes[id]!.duration));
    }
  });

  test('every class with notes has a file that parses, and no other file', () {
    final withNotes = catalog.classes.where((c) => c.hasNotes).toList();
    for (final c in withNotes) {
      final notes = parseClassNotes(_file(notesAsset(c.id)).readAsBytesSync());
      expect(notes.classId, c.id);
      expect(notes.chapters, isNotEmpty, reason: c.id);
      expect(notes.chapters.last.end, lessThanOrEqualTo(c.duration));
    }
    expect(Directory('data/v1/notes').listSync(), hasLength(withNotes.length));
  });
}
