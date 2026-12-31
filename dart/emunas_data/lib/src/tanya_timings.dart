import 'json.dart';

/// When the Tanya classes read each line of the text, to follow along.
///
/// Only the classes that read enough of the text are here. The line ids are
/// those of `package:seforim_offline`.
final class TanyaTimings {
  const TanyaTimings(this.classes, {this.starts = const {}});

  factory TanyaTimings.fromJson(Json json) => TanyaTimings(
    Map.unmodifiable({
      for (final c in json['classes'] as List<Object?>)
        (c as Json)['id'] as String: listOf(
          c['readings'],
          TanyaReading.fromJson,
        ),
    }),
    starts: Map.unmodifiable({
      for (final c in json['starts'] as List<Object?>? ?? const [])
        (c as Json)['id'] as String: listOf(
          c['chapters'],
          TanyaChapterStart.fromJson,
        ),
    }),
  );

  /// The readings of each class in the order they are heard, by class id.
  final Map<String, List<TanyaReading>> classes;

  /// Where each chapter begins in a class that learns more than one and isn't
  /// in [classes], in the order heard, by class id.
  final Map<String, List<TanyaChapterStart>> starts;
}

/// Where a class begins to learn a chapter.
final class TanyaChapterStart {
  const TanyaChapterStart({required this.chapter, required this.start});

  factory TanyaChapterStart.fromJson(Json json) => TanyaChapterStart(
    chapter: json['chapter'] as int,
    start: seconds(json['t']),
  );

  /// The chapter of Likkutei Amarim; 0 for the introduction.
  final int chapter;

  final Duration start;
}

/// One reading of a line, or of part of it. A class can read a line more
/// than once.
final class TanyaReading {
  const TanyaReading({
    required this.lineId,
    required this.chapter,
    required this.start,
    required this.end,
    required this.confidence,
  });

  factory TanyaReading.fromJson(Json json) => TanyaReading(
    lineId: json['line'] as String,
    chapter: json['chapter'] as int,
    start: seconds(json['t']),
    end: seconds(json['end']),
    confidence: (json['confidence'] as num).toDouble(),
  );

  final String lineId;

  /// The chapter of Likkutei Amarim; 0 for the foreword.
  final int chapter;

  final Duration start;
  final Duration end;

  /// 1 when the reading opens with the line's beginning, else lower. To play
  /// a line, prefer the reading with the highest.
  final double confidence;
}
