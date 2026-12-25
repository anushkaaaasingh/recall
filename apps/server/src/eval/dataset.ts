/**
 * The evaluation set (PHASE6_PLAN Task 6.1, D38): an openly licensed corpus in `eval/corpus/`
 * and labelled questions in `eval/queries.json`. Labels name a document and an exact anchor
 * phrase instead of chunk ids, so they stay valid when chunking changes.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { DOCUMENT_TYPES } from "@recall/shared";
import { z } from "zod";
import { extractNote, extractPdf, type ExtractedContent } from "../ingestion/extractors";
import { extractHtml } from "../ingestion/url/html";

export const EVAL_DIR = path.resolve(import.meta.dirname, "../../../../eval");

const id = z.string().regex(/^[a-z0-9-]+$/);

export const manifestSchema = z.strictObject({
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  license: z.string().min(1),
  documents: z
    .array(
      z.strictObject({
        id,
        type: z.enum(DOCUMENT_TYPES),
        title: z.string().min(1),
        file: z.string().regex(/^[a-z0-9-]+\.(txt|html|pdf)$/),
        source: z.url(),
      }),
    )
    .min(1),
});
export type EvalManifest = z.infer<typeof manifestSchema>;
export type EvalDocument = EvalManifest["documents"][number];

export const queriesSchema = z.strictObject({
  version: z.literal(1),
  notes: z.string(),
  queries: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[qu]\d{2}$/),
        question: z.string().min(5).max(500),
        /** Empty: the corpus doesn't answer it. */
        relevant: z.array(z.strictObject({ doc: id, anchor: z.string().min(6) })),
      }),
    )
    .min(1),
});
export type EvalQuery = z.infer<typeof queriesSchema>["queries"][number];

export async function loadDataset(dir = EVAL_DIR) {
  const manifest = manifestSchema.parse(
    JSON.parse(await readFile(path.join(dir, "corpus/manifest.json"), "utf8")),
  );
  const { queries } = queriesSchema.parse(
    JSON.parse(await readFile(path.join(dir, "queries.json"), "utf8")),
  );
  return { manifest, queries };
}

/** Extracts a corpus document with the same extractors the worker uses for that item type. */
export async function extractCorpusDocument(
  doc: EvalDocument,
  dir = EVAL_DIR,
): Promise<ExtractedContent> {
  const file = path.join(dir, "corpus", doc.file);
  if (doc.type === "pdf") return extractPdf(new Uint8Array(await readFile(file)));
  const text = await readFile(file, "utf8");
  if (doc.type === "url") return { text: extractHtml(text, doc.source).text };
  return extractNote(text);
}

/** Whitespace-insensitive, so line breaks from PDF extraction don't matter. */
export const normalizeForMatch = (text: string) => text.replace(/\s+/g, " ").trim();

export function countOccurrences(text: string, anchor: string): number {
  const haystack = normalizeForMatch(text);
  const needle = normalizeForMatch(anchor);
  let count = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
    count += 1;
  }
  return count;
}

/**
 * The chunks that contain the whole anchor. With overlapping chunks an anchor can sit in two;
 * retrieving either one counts as finding the relevant passage.
 */
export function chunksContaining<T extends { text: string }>(
  chunks: readonly T[],
  anchor: string,
): T[] {
  return chunks.filter((chunk) => countOccurrences(chunk.text, anchor) > 0);
}
