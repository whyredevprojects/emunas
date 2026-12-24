/// A decoded JSON object. A value of the wrong type throws a [TypeError],
/// which `parse.dart` turns into a [FormatException].
typedef Json = Map<String, Object?>;

List<T> listOf<T>(Object? json, T Function(Json) fromJson) => json == null
    ? const []
    : List.unmodifiable(
        (json as List<Object?>).map((e) => fromJson(e as Json)),
      );

Duration seconds(Object? value) =>
    Duration(milliseconds: ((value as num) * 1000).round());

Duration? secondsOrNull(Object? value) => value == null ? null : seconds(value);

T enumByName<T extends Enum>(List<T> values, Object? name, T fallback) {
  for (final v in values) {
    if (v.name == name) return v;
  }
  return fallback;
}
