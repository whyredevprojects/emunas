import 'json.dart';
import 'localized.dart';

/// Every class, as a tree: area, then groups, then classes.
final class EmunasCatalog {
  const EmunasCatalog({
    required this.buildId,
    required this.dataSha,
    required this.languages,
    required this.aiLabel,
    required this.areas,
  });

  EmunasCatalog.fromJson(Json json)
    : buildId = json['buildId'] as String,
      dataSha = json['dataSha'] as String?,
      languages = listOf(json['languages'], ContentLanguage.fromJson),
      aiLabel = textFromJson(json['aiLabel']),
      areas = listOf(json['areas'], EmunasArea.fromJson);

  /// Identifies the build the data was exported from.
  final String buildId;

  /// The commit of the emunas repository's data, when known.
  final String? dataSha;

  /// The languages of the notes and titles.
  final List<ContentLanguage> languages;

  /// Shown with every generated text: it was written by AI and not reviewed.
  final LocalizedText aiLabel;

  final List<EmunasArea> areas;

  /// Every class, in catalog order. Each is in the tree once.
  Iterable<EmunasClass> get classes => areas.expand((a) => a.classes);

  /// The language with [code]. Throws a [StateError] if there is none.
  ContentLanguage language(String code) =>
      languages.firstWhere((l) => l.code == code);
}

/// The classes given in one language.
final class EmunasArea {
  const EmunasArea({
    required this.id,
    required this.title,
    required this.items,
  });

  EmunasArea.fromJson(Json json)
    : id = json['id'] as String,
      title = textFromJson(json['title']),
      items = listOf(json['items'], EmunasGroup.fromJson);

  /// The code of the spoken language: `en` or `yi`.
  final String id;

  final LocalizedText title;
  final List<EmunasGroup> items;

  Iterable<EmunasClass> get classes => items.expand((g) => g.classes);
}

/// An [EmunasGroup] or an [EmunasClass]. Ids are unique across both.
sealed class EmunasItem {
  const EmunasItem({required this.id});

  factory EmunasItem.fromJson(Json json) => json.containsKey('items')
      ? EmunasGroup.fromJson(json)
      : EmunasClass.fromJson(json);

  final String id;
}

enum EmunasGroupKind {
  /// A top-level heading of an area, such as Zmanim.
  category,

  /// A sefer of the Torah, holding its parshiyos.
  chumash,

  /// A parsha, a zman or a kind of simcha.
  occasion,

  /// Classes given in order, such as Tanya.
  series,

  /// One class recorded in several parts, which are its items.
  parts,
}

final class EmunasGroup extends EmunasItem {
  const EmunasGroup({
    required super.id,
    required this.kind,
    required this.title,
    required this.items,
    this.description,
  });

  EmunasGroup.fromJson(Json json)
    : kind = enumByName(
        EmunasGroupKind.values,
        json['kind'],
        EmunasGroupKind.occasion,
      ),
      title = textFromJson(json['title']),
      description = textOrNull(json['description']),
      items = listOf(json['items'], EmunasItem.fromJson),
      super(id: json['id'] as String);

  final EmunasGroupKind kind;
  final LocalizedText title;

  /// What a series is about. Generated.
  final LocalizedText? description;

  /// Never empty.
  final List<EmunasItem> items;

  /// Every class under this group, in order.
  Iterable<EmunasClass> get classes => items.expand(
    (item) => switch (item) {
      EmunasGroup() => item.classes,
      EmunasClass() => [item],
    },
  );
}

/// One recording.
final class EmunasClass extends EmunasItem {
  const EmunasClass({
    required super.id,
    required this.shiurId,
    required this.language,
    required this.title,
    required this.duration,
    required this.audioUrl,
    required this.hasNotes,
    this.catalogTitle,
    this.heading,
    this.subtitle,
    this.number,
    this.perek,
    this.years = const [],
    this.part,
    this.improvedAudioUrl,
    this.oneLiner,
  });

  EmunasClass.fromJson(Json json)
    : shiurId = json['shiurId'] as String,
      language = json['lang'] as String,
      title = json['title'] as String,
      catalogTitle = json['catalogTitle'] as String?,
      heading = json['heading'] as String?,
      subtitle = json['subtitle'] as String?,
      number = json['number'] as String?,
      perek = json['perek'] as String?,
      years = List.unmodifiable(
        (json['years'] as List<Object?>? ?? const []).cast<int>(),
      ),
      part = switch (json['part']) {
        final Json p => (number: p['number'] as int, of: p['of'] as int),
        _ => null,
      },
      duration = seconds(json['duration']),
      audioUrl = json['audioUrl'] as String,
      improvedAudioUrl = json['improvedAudioUrl'] as String?,
      oneLiner = textOrNull(json['oneLiner']),
      hasNotes = json['hasNotes'] as bool,
      super(id: json['id'] as String);

  /// The id of the class on the Emunas websites. The parts of a class share
  /// it; otherwise it equals [id].
  final String shiurId;

  /// The code of the spoken language.
  final String language;

  /// Titles repeat: many are only "Bris Milah" or "Purim Seudah". Show
  /// [heading], [perek], [number] or [years] beside them.
  final String title;

  /// The title as printed in the catalog, when [title] replaces it.
  final String? catalogTitle;

  /// The catalog's heading over this class, such as "פרקי אבות".
  final String? heading;

  final String? subtitle;

  /// Its number in the printed catalog's section.
  final String? number;

  /// The chapter of Tanya, in Hebrew letters.
  final String? perek;

  /// The Hebrew years it was given in, such as 5736. Often unknown.
  final List<int> years;

  /// Set when the class was recorded in several parts and this is one.
  final ({int number, int of})? part;

  final Duration duration;
  final String audioUrl;

  /// The same recording with the sound improved by AI. Its length is the
  /// same, so a position in one is a position in the other.
  final String? improvedAudioUrl;

  /// One sentence on the whole class. Generated.
  final LocalizedText? oneLiner;

  /// Whether there is a notes file for [id].
  final bool hasNotes;
}
