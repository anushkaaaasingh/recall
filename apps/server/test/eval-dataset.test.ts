import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  chunksContaining,
  countOccurrences,
  EVAL_DIR,
  extractCorpusDocument,
  loadDataset,
} from "../src/eval/dataset";
import { chunkText } from "../src/ingestion/text";

const dataset = await loadDataset();
const docs = new Map(dataset.manifest.documents.map((d) => [d.id, d]));
const extracted = new Map(
  await Promise.all(
    dataset.manifest.documents.map(async (d) => [d.id, await extractCorpusDocument(d)] as const),
  ),
);

describe("evaluation set", () => {
  it("has unique ids, every item type and the planned mix of questions", () => {
    const ids = dataset.queries.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(dataset.manifest.documents.map((d) => d.id)).size).toBe(docs.size);
    expect(new Set(dataset.manifest.documents.map((d) => d.type))).toEqual(
      new Set(["note", "url", "pdf"]),
    );
    const unanswerable = dataset.queries.filter((q) => q.relevant.length === 0);
    expect(unanswerable).toHaveLength(8);
    expect(dataset.queries.length - unanswerable.length).toBe(32);
    // Unanswerable ids start with "u", answerable ones with "q".
    for (const q of dataset.queries) expect(q.id.startsWith("u")).toBe(q.relevant.length === 0);
  });

  it("credits every document in ATTRIBUTION.md", async () => {
    const attribution = await readFile(path.join(EVAL_DIR, "corpus/ATTRIBUTION.md"), "utf8");
    expect(attribution).toContain(dataset.manifest.commit);
    for (const d of docs.values()) expect(attribution).toContain(d.source);
  });

  it("extracts every document with the real extractors", () => {
    for (const [id, content] of extracted) {
      expect(content.text.length, id).toBeGreaterThan(1000);
      if (docs.get(id)?.type === "pdf") expect(content.pageCount, id).toBeGreaterThan(3);
    }
  });

  it("finds every label exactly once in its document, and whole inside a chunk", () => {
    for (const q of dataset.queries) {
      for (const label of q.relevant) {
        const content = extracted.get(label.doc);
        expect(content, `${q.id}: unknown document ${label.doc}`).toBeDefined();
        if (!content) continue;
        expect(countOccurrences(content.text, label.anchor), `${q.id} in ${label.doc}`).toBe(1);
        const chunks = chunkText({
          text: content.text,
          ...(content.pageStarts ? { pageStarts: content.pageStarts } : {}),
        });
        expect(chunksContaining(chunks, label.anchor).length, `${q.id} chunk`).toBeGreaterThan(0);
      }
    }
  });

  it("matches anchors regardless of whitespace", () => {
    expect(countOccurrences("a  b\nc a b c", "a b c")).toBe(2);
    expect(chunksContaining([{ text: "x a\nb" }, { text: "a" }], "a b")).toHaveLength(1);
  });
});
