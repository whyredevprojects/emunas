/// The Emunas catalog and class notes, as Flutter assets of this package.
///
/// Load a file with `rootBundle.load` and parse it with
/// `package:emunas_data`.
library;

const _data = 'packages/emunas_snapshot/data/v1';

/// The asset key of the catalog. Parse it with `parseCatalog`.
const catalogAsset = '$_data/catalog.json.gzip';

/// The asset key of the Tanya timings. Parse it with `parseTanyaTimings`.
const tanyaTimingsAsset = '$_data/tanya-timings.json.gzip';

/// The asset key of the notes of the class [classId]. Parse it with
/// `parseClassNotes`. Only classes with `hasNotes` have one.
String notesAsset(String classId) => '$_data/notes/$classId.json.gzip';
