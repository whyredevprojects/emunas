/**
 * `/transcript/<recordingId>.json`: the public file of each recording whose text may ship
 * (docs/sites/transcript-view-design.md §5), the same bytes' shape the gate wrote to
 * `.corpus/transcript/`. The list comes from `readPublishedTranscripts` (flag, eligibility entry and
 * identity re-checked at build time), so with the flag off there are no paths and no folder.
 * Served with `X-Robots-Tag: noindex` (public/_headers).
 */
import type { APIRoute, GetStaticPaths } from "astro";
import type { PublicTranscriptFile } from "@emunas/corpus/transcript-view";
import { findCorpusDir } from "../../components/shiur/corpus.ts";
import { publishedTranscripts } from "../../components/transcript/published.ts";

export const getStaticPaths = (() => {
  const dir = findCorpusDir();
  if (!dir) return [];
  return [...publishedTranscripts(dir)].map(([id, file]) => ({ params: { id }, props: { file } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute<{ file: PublicTranscriptFile }> = ({ props }) =>
  new Response(`${JSON.stringify(props.file)}\n`, { headers: { "Content-Type": "application/json; charset=utf-8" } });
