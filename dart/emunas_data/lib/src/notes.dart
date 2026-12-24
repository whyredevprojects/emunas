import 'json.dart';
import 'localized.dart';

/// The notes of one class. All of it is generated: show it with
/// `EmunasCatalog.aiLabel`. Every time counts from the start of the class's
/// own recording.
final class ClassNotes {
  const ClassNotes({
    required this.classId,
    required this.shiurId,
    required this.abstract,
    required this.keyPoints,
    required this.chapters,
    required this.writeup,
    required this.questions,
    required this.stories,
    required this.insights,
    required this.takeaways,
    required this.sources,
  });

  ClassNotes.fromJson(Json json)
    : classId = json['id'] as String,
      shiurId = json['shiurId'] as String,
      abstract = textFromJson(json['abstract']),
      keyPoints = listOf(json['keyPoints'], NoteMoment.fromJson),
      chapters = listOf(json['chapters'], NoteChapter.fromJson),
      writeup = Localized({
        for (final MapEntry(:key, :value) in (json['writeup'] as Json).entries)
          key: listOf(value, WriteupBlock.fromJson),
      }),
      questions = listOf(json['questions'], NoteQuestion.fromJson),
      stories = listOf(json['stories'], NoteStory.fromJson),
      insights = listOf(json['insights'], NoteMoment.fromJson),
      takeaways = listOf(json['takeaways'], NoteMoment.fromJson),
      sources = listOf(json['sources'], NoteSource.fromJson);

  final String classId;
  final String shiurId;

  /// A paragraph on the class. For a part, on the whole class.
  final LocalizedText abstract;

  final List<NoteMoment> keyPoints;

  /// They cover the recording from start to end without gaps.
  final List<NoteChapter> chapters;

  /// The long written version. A language is present only when the whole
  /// write-up exists in it.
  final Localized<List<WriteupBlock>> writeup;

  final List<NoteQuestion> questions;
  final List<NoteStory> stories;
  final List<NoteMoment> insights;
  final List<NoteMoment> takeaways;
  final List<NoteSource> sources;
}

final class NoteMoment {
  const NoteMoment({
    required this.text,
    required this.start,
    this.end,
    this.unsure = false,
  });

  NoteMoment.fromJson(Json json)
    : text = textFromJson(json['text']),
      start = seconds(json['t']),
      end = secondsOrNull(json['end']),
      unsure = json['soft'] == true;

  final LocalizedText text;
  final Duration start;
  final Duration? end;

  /// The generator was less sure of this item.
  final bool unsure;
}

/// What a chapter holds.
enum ChapterKind {
  intro('intro'),
  main('main'),
  story('story'),
  tangent('tangent'),
  closing('closing'),
  brachah('brachah'),
  singing('singing'),
  otherSpeaker('other_speaker'),
  noise('noise');

  const ChapterKind(this.json);

  /// The value in the data files.
  final String json;

  static ChapterKind _parse(Object? json) =>
      values.firstWhere((k) => k.json == json, orElse: () => main);
}

final class NoteChapter {
  const NoteChapter({
    required this.title,
    required this.summary,
    required this.start,
    required this.end,
    this.kind = ChapterKind.main,
    this.subchapters = const [],
  });

  NoteChapter.fromJson(Json json)
    : title = textFromJson(json['title']),
      summary = textFromJson(json['summary']),
      start = seconds(json['t']),
      end = seconds(json['end']),
      kind = ChapterKind._parse(json['kind']),
      subchapters = listOf(json['sub'], NoteSubchapter.fromJson);

  final LocalizedText title;
  final LocalizedText summary;
  final Duration start;
  final Duration end;
  final ChapterKind kind;

  /// Usually empty.
  final List<NoteSubchapter> subchapters;
}

final class NoteSubchapter {
  const NoteSubchapter({
    required this.title,
    required this.summary,
    required this.start,
  });

  NoteSubchapter.fromJson(Json json)
    : title = textFromJson(json['title']),
      summary = textFromJson(json['summary']),
      start = seconds(json['t']);

  final LocalizedText title;
  final LocalizedText summary;
  final Duration start;
}

/// The write-up of one chapter.
final class WriteupBlock {
  const WriteupBlock({
    required this.chapter,
    required this.paragraphs,
    this.heading,
  });

  WriteupBlock.fromJson(Json json)
    : chapter = json['chapter'] as int,
      heading = json['heading'] as String?,
      paragraphs = listOf(json['paragraphs'], WriteupParagraph.fromJson);

  /// Index into [ClassNotes.chapters].
  final int chapter;

  final String? heading;
  final List<WriteupParagraph> paragraphs;
}

final class WriteupParagraph {
  const WriteupParagraph({
    required this.text,
    required this.start,
    this.end,
    this.sources = const [],
  });

  WriteupParagraph.fromJson(Json json)
    : text = json['text'] as String,
      start = seconds(json['t']),
      end = secondsOrNull(json['end']),
      sources = List.unmodifiable(
        (json['sources'] as List<Object?>? ?? const []).cast<int>(),
      );

  final String text;
  final Duration start;
  final Duration? end;

  /// Indexes into [ClassNotes.sources].
  final List<int> sources;
}

final class NoteQuestion {
  const NoteQuestion({
    required this.question,
    required this.answer,
    required this.start,
    this.answerStart,
    this.unsure = false,
  });

  NoteQuestion.fromJson(Json json)
    : question = textFromJson(json['question']),
      answer = textFromJson(json['answer']),
      start = seconds(json['t']),
      answerStart = secondsOrNull(json['answerAt']),
      unsure = json['soft'] == true;

  final LocalizedText question;
  final LocalizedText answer;
  final Duration start;
  final Duration? answerStart;
  final bool unsure;
}

final class NoteStory {
  const NoteStory({
    required this.title,
    required this.text,
    required this.start,
    this.end,
    this.unsure = false,
  });

  NoteStory.fromJson(Json json)
    : title = textFromJson(json['title']),
      text = textFromJson(json['text']),
      start = seconds(json['t']),
      end = secondsOrNull(json['end']),
      unsure = json['soft'] == true;

  final LocalizedText title;
  final LocalizedText text;
  final Duration start;
  final Duration? end;
  final bool unsure;
}

/// How the class used a source.
enum SourceMention { quoted, paraphrased, alluded }

final class NoteSource {
  const NoteSource({
    required this.label,
    required this.start,
    this.sefariaRef,
    this.mention = SourceMention.alluded,
    this.unsure = false,
  });

  NoteSource.fromJson(Json json)
    : label = textFromJson(json['label']),
      sefariaRef = json['sefariaRef'] as String?,
      mention = enumByName(
        SourceMention.values,
        json['mention'],
        SourceMention.alluded,
      ),
      start = seconds(json['t']),
      unsure = json['soft'] == true;

  /// "Rashi on Bereishis 1:1". In Hebrew letters where that is known.
  final LocalizedText label;

  /// Sefaria's reference ("Rashi on Genesis 1:1"), present only when the
  /// source was identified with certainty.
  final String? sefariaRef;

  final SourceMention mention;
  final Duration start;
  final bool unsure;
}
