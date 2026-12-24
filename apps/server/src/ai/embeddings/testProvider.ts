import { createHash } from "node:crypto";
import { tokenize } from "../../ingestion/text";
import type { EmbeddingProvider } from "./types";

/**
 * Deterministic embeddings for tests and CI only (D19): feature hashing of the BM25 tokens,
 * L2-normalised. Texts sharing words get similar vectors, which is enough to exercise the
 * pipeline and vector search mechanics. It has no semantic understanding, so env validation
 * refuses it in production and the UI never presents its results as real semantic search.
 */
export class TestEmbeddingProvider implements EmbeddingProvider {
  readonly name = "test";
  readonly model = "recall-test-hash-v1";

  constructor(readonly dimensions = 64) {}

  embedDocuments(texts: readonly string[]): Promise<number[][]> {
    return Promise.resolve(texts.map((text) => this.#vector(text)));
  }

  embedQuery(text: string): Promise<number[]> {
    return Promise.resolve(this.#vector(text));
  }

  #vector(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0);
    for (const token of tokenize(text)) {
      const digest = createHash("sha256").update(token).digest();
      const slot = digest.readUInt32BE(0) % this.dimensions;
      vector[slot] = (vector[slot] ?? 0) + ((digest[4] ?? 0) & 1 ? 1 : -1);
    }
    const norm = Math.hypot(...vector);
    return norm === 0 ? vector : vector.map((v) => v / norm);
  }
}
