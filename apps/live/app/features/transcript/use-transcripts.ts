/**
 * Loads the public files of the recordings the shiur file marks as having text
 * (`recordings[].transcript.eligible`, stamped by the data build), from
 * `/data/transcript/<recordingId>.json`. Called by the Transcript tab, which mounts only when the tab is
 * selected, so the room's first load fetches nothing. Loaded files are kept for the page's life, so
 * switching tabs does not fetch again. Only reachable when TRANSCRIPT_VIEW is on.
 */
import { useCallback, useEffect, useState } from "react";
import { parsePublicTranscript, transcriptPath, type PublicTranscriptFile } from "./contract.ts";

export type TranscriptFetch = (input: string, init?: { signal?: AbortSignal | null }) => Promise<Response>;

const defaultFetch: TranscriptFetch = (input, init) => globalThis.fetch(input, init ?? undefined);
let fetcher: TranscriptFetch = defaultFetch;
const cache = new Map<string, PublicTranscriptFile>();

/** Tests and fixture mode replace the fetch implementation (this also empties the cache). */
export function configureTranscriptFetch(f: TranscriptFetch | null): void {
  fetcher = f ?? defaultFetch;
  cache.clear();
}

/** One recording's file; throws on a network error, a non-OK answer or a body of the wrong shape. */
async function loadOne(id: string, signal: AbortSignal | undefined): Promise<PublicTranscriptFile> {
  const hit = cache.get(id);
  if (hit) return hit;
  const path = transcriptPath(id);
  if (!path) throw new Error("bad recording id");
  const res = await fetcher(path, { signal: signal ?? null });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const file = parsePublicTranscript(await res.json(), id);
  if (!file) throw new Error("not a public file");
  cache.set(id, file);
  return file;
}

/** The files of `recordingIds`, in that order. Rejects when any of them cannot be loaded. */
export async function loadTranscripts(recordingIds: readonly string[], signal?: AbortSignal): Promise<Map<string, PublicTranscriptFile>> {
  const files = await Promise.all(recordingIds.map((id) => loadOne(id, signal)));
  return new Map(recordingIds.map((id, i) => [id, files[i]!]));
}

export type TranscriptsState =
  | { status: "loading" }
  | { status: "ready"; files: ReadonlyMap<string, PublicTranscriptFile> }
  | { status: "error" };

export function useTranscripts(recordingIds: readonly string[]): { state: TranscriptsState; retry: () => void } {
  const key = recordingIds.join("\n");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<TranscriptsState>(() => {
    const ids = key === "" ? [] : key.split("\n");
    return ids.every((id) => cache.has(id)) ? { status: "ready", files: new Map(ids.map((id) => [id, cache.get(id)!])) } : { status: "loading" };
  });
  useEffect(() => {
    const ids = key === "" ? [] : key.split("\n");
    if (ids.every((id) => cache.has(id))) {
      setState({ status: "ready", files: new Map(ids.map((id) => [id, cache.get(id)!])) });
      return;
    }
    const ctl = new AbortController();
    setState({ status: "loading" });
    loadTranscripts(ids, ctl.signal).then(
      (files) => {
        if (!ctl.signal.aborted) setState({ status: "ready", files });
      },
      () => {
        if (!ctl.signal.aborted) setState({ status: "error" });
      },
    );
    return () => ctl.abort();
  }, [key, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, retry };
}
