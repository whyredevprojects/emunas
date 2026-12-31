import 'dart:convert';

import 'package:archive/archive.dart';
import 'package:emunas_data/emunas_data.dart';
import 'package:test/test.dart';

const _text = {'en': 'text', 'yi': 'טעקסט'};

Map<String, Object?> _class(
  String id, [
  Map<String, Object?> more = const {},
]) => {
  'id': id,
  'shiurId': id,
  'lang': 'yi',
  'title': 'Title',
  'duration': 61.25,
  'audioUrl': 'https://media.test/a.mp3',
  'hasNotes': true,
  ...more,
};

final _catalog = {
  'version': 1,
  'buildId': 'b',
  'dataSha': null,
  'languages': [
    {
      'code': 'he',
      'name': 'עברית',
      'dir': 'rtl',
      'fallback': ['he', 'yi', 'en'],
    },
  ],
  'aiLabel': _text,
  'areas': [
    {
      'id': 'yi',
      'title': _text,
      'items': [
        {
          'id': 'yi-purim',
          'kind': 'category',
          'title': _text,
          'items': [
            _class('single', {
              'years': [5736],
              'improvedAudioUrl': 'https://media.test/b.mp3',
            }),
            {
              'id': 'long',
              'kind': 'parts',
              'title': {'yi': 'Purim'},
              'items': [
                _class('long-part-1', {
                  'shiurId': 'long',
                  'part': {'number': 1, 'of': 1},
                }),
              ],
            },
          ],
        },
      ],
    },
  ],
};

Map<String, Object?> _notes() => {
  'version': 1,
  'id': 'single',
  'shiurId': 'single',
  'abstract': _text,
  'keyPoints': [
    {'text': _text, 't': 1.5, 'end': 2, 'soft': true},
  ],
  'chapters': [
    {
      'title': _text,
      'summary': _text,
      't': 0,
      'end': 9,
      'kind': 'other_speaker',
    },
    {'title': _text, 'summary': _text, 't': 9, 'end': 10, 'kind': 'new kind'},
  ],
  'writeup': {
    'en': [
      {
        'chapter': 0,
        'paragraphs': [
          {
            'text': 'p',
            't': 3,
            'sources': [0],
          },
        ],
      },
    ],
  },
  'questions': <Object?>[],
  'stories': <Object?>[],
  'insights': <Object?>[],
  'takeaways': <Object?>[],
  'sources': [
    {'label': _text, 't': 0, 'mention': 'quoted'},
  ],
};

List<int> _bytes(Object? json) => utf8.encode(jsonEncode(json));

void main() {
  test('reads the tree', () {
    final catalog = parseCatalog(_bytes(_catalog));
    expect(catalog.classes.map((c) => c.id), ['single', 'long-part-1']);

    final [single, parts] = catalog.areas.single.items.single.items;
    single as EmunasClass;
    expect(single.duration, const Duration(seconds: 61, milliseconds: 250));
    expect(single.years, [5736]);
    expect(single.improvedAudioUrl, isNotNull);
    expect(single.part, isNull);
    parts as EmunasGroup;
    expect(parts.kind, EmunasGroupKind.parts);
    expect(parts.classes.single.part, (number: 1, of: 1));
  });

  test('picks a language along the fallback, and says which', () {
    final hebrew = parseCatalog(_bytes(_catalog)).language('he');
    expect(hebrew.isRtl, isTrue);
    expect(const Localized({'en': 'e', 'yi': 'y'}).pick(hebrew), (
      value: 'y',
      language: 'yi',
    ));
    expect(const Localized({'fr': 'f'}).pick(hebrew).language, 'fr');
  });

  test('reads notes, packed or already unpacked', () {
    final plain = _bytes(_notes());
    for (final bytes in [plain, const GZipEncoder().encodeBytes(plain)]) {
      final notes = parseClassNotes(bytes);
      expect(notes.keyPoints.single.start, const Duration(milliseconds: 1500));
      expect(notes.keyPoints.single.unsure, isTrue);
      expect(notes.writeup.byLanguage['en']!.single.paragraphs.single.sources, [
        0,
      ]);
      expect(notes.sources.single.mention, SourceMention.quoted);
    }
  });

  test('reads a chapter kind it does not know as main', () {
    expect(parseClassNotes(_bytes(_notes())).chapters.map((c) => c.kind), [
      ChapterKind.otherSpeaker,
      ChapterKind.main,
    ]);
  });

  test('refuses anything else with a FormatException', () {
    for (final json in [
      <Object?>[],
      {..._notes(), 'version': 2},
      {..._notes(), 'abstract': 'not localized'},
      {..._notes(), 'chapters': 3},
    ]) {
      expect(() => parseClassNotes(_bytes(json)), throwsFormatException);
    }
  });

  test('parses the Tanya timings', () {
    final timings = parseTanyaTimings(
      utf8.encode(
        jsonEncode({
          'version': 1,
          'classes': [
            {
              'id': 'yi-tanya-1-07',
              'readings': [
                {
                  'line': 'hmrgw4b5',
                  'chapter': 2,
                  't': 1287.5,
                  'end': 1304,
                  'confidence': 1,
                },
              ],
            },
          ],
        }),
      ),
    );
    final reading = timings.classes['yi-tanya-1-07']!.single;
    expect(reading.lineId, 'hmrgw4b5');
    expect(reading.chapter, 2);
    expect(reading.start, const Duration(milliseconds: 1287500));
    expect(reading.end, const Duration(seconds: 1304));
    expect(reading.confidence, 1.0);
    expect(timings.starts, isEmpty);
  });

  test('parses where the chapters of a class begin', () {
    final timings = parseTanyaTimings(
      utf8.encode(
        jsonEncode({
          'version': 1,
          'classes': <Object>[],
          'starts': [
            {
              'id': 'yi-tanya-2-01',
              'chapters': [
                {'chapter': 0, 't': 306.16},
                {'chapter': 18, 't': 632.24},
              ],
            },
          ],
        }),
      ),
    );
    final [intro, second] = timings.starts['yi-tanya-2-01']!;
    expect(intro.chapter, 0);
    expect(intro.start, const Duration(milliseconds: 306160));
    expect(second.chapter, 18);
    expect(second.start, const Duration(milliseconds: 632240));
  });
}
