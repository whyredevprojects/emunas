import 'dart:convert';

import 'package:archive/archive.dart';

import 'catalog.dart';
import 'json.dart';
import 'notes.dart';
import 'tanya_timings.dart';

/// The data version these models read (`data/v1`).
const _version = 1;

/// Parses the catalog file. Throws a [FormatException] when [bytes] are not
/// a version 1 catalog.
EmunasCatalog parseCatalog(List<int> bytes) =>
    _parse(bytes, EmunasCatalog.fromJson);

/// Parses the notes file of a class. Throws a [FormatException] when [bytes]
/// are not version 1 notes.
ClassNotes parseClassNotes(List<int> bytes) =>
    _parse(bytes, ClassNotes.fromJson);

/// Parses the Tanya timings file. Throws a [FormatException] when [bytes] are
/// not version 1 timings.
TanyaTimings parseTanyaTimings(List<int> bytes) =>
    _parse(bytes, TanyaTimings.fromJson);

T _parse<T>(List<int> bytes, T Function(Json) fromJson) {
  // The files are gzipped, but a web server may already have unpacked them.
  final packed = bytes.length > 2 && bytes[0] == 0x1f && bytes[1] == 0x8b;
  final json = jsonDecode(
    utf8.decode(packed ? const GZipDecoder().decodeBytes(bytes) : bytes),
  );
  if (json is! Json || json['version'] != _version) {
    throw const FormatException('Not Emunas data of version $_version');
  }
  try {
    return fromJson(json);
  } on TypeError catch (e) {
    throw FormatException('Malformed Emunas data: $e');
  }
}
