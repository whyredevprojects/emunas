/**
 * The listener's choice between the original recording and its copy with the sound improved by AI
 * (docs/sites/cleaned-audio-ux.md). Apart from the wording in ./audio-version.ts so that a script
 * that only reads the choice (Library's "this week" player) does not ship every language's strings.
 */

/** Which copy of a recording plays: the original (the default) or the AI-improved one. */
export type AudioVersion = "cleaned" | "original";

/** Every value of `AudioVersion`; the first is the default. */
export const AUDIO_VERSIONS: readonly AudioVersion[] = ["original", "cleaned"];

/** The default version: a missing, blocked or unknown stored value means this. */
export const DEFAULT_AUDIO_VERSION: AudioVersion = "original";

/**
 * `localStorage` key of the listener's one global choice, the same on both sites (each site has its
 * own origin, so the choices stay independent). Values: `"cleaned"` | `"original"`. Read and write
 * it inside try/catch; only an explicit click writes it.
 */
export const AUDIO_VERSION_KEY = "emunas.audioVersion";

/** Narrows a stored value: `"cleaned"` stays, anything else (missing, garbage) is the default. */
export function parseAudioVersion(value: unknown): AudioVersion {
  return value === "cleaned" ? "cleaned" : DEFAULT_AUDIO_VERSION;
}
