import 'json.dart';

/// A language the texts are written in.
final class ContentLanguage {
  const ContentLanguage({
    required this.code,
    required this.name,
    required this.isRtl,
    required this.fallback,
  });

  ContentLanguage.fromJson(Json json)
    : code = json['code'] as String,
      name = json['name'] as String,
      isRtl = json['dir'] == 'rtl',
      fallback = List.unmodifiable(
        (json['fallback'] as List<Object?>).cast<String>(),
      );

  /// `en`, `yi` or `he`; later versions may add languages.
  final String code;

  /// The language's name in itself.
  final String name;

  final bool isRtl;

  /// The codes to try for a reader of this language, starting with [code].
  final List<String> fallback;
}

/// A value in one or more languages.
final class Localized<T> {
  const Localized(this.byLanguage);

  final Map<String, T> byLanguage;

  /// The value for a reader of [language], and the code of the language it
  /// is really in: a text without a Hebrew translation falls back to Yiddish,
  /// and must be laid out as Yiddish.
  ({T value, String language}) pick(ContentLanguage language) {
    for (final code in language.fallback) {
      final value = byLanguage[code];
      if (value != null) return (value: value, language: code);
    }
    final first = byLanguage.entries.first;
    return (value: first.value, language: first.key);
  }
}

typedef LocalizedText = Localized<String>;

LocalizedText textFromJson(Object? json) =>
    Localized(Map.unmodifiable((json as Json).cast<String, String>()));

LocalizedText? textOrNull(Object? json) =>
    json == null ? null : textFromJson(json);
