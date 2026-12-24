/**
 * pnpm smoke:embeddings: one real call to the configured embedding provider, to check the
 * key, model and dimensions before ingesting a library. It embeds three fixed sentences (never
 * user data) and checks that a related pair scores higher than an unrelated one. Nothing but
 * the model, dimensions, timing and scores is printed.
 */
import { createEmbeddingProvider, EmbeddingError } from "../ai/embeddings";
import { EnvValidationError, loadWorkerEnv } from "../config/env";

const DOCS = [
  "Reciprocal rank fusion merges ranked lists by summing one over k plus each rank.",
  "Sourdough bread needs a mature starter, flour, water and a long, cool fermentation.",
];
const QUERY = "How do you combine keyword and vector search rankings?";

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

async function main(): Promise<void> {
  const env = loadWorkerEnv();
  const provider = createEmbeddingProvider(env);
  const started = performance.now();
  const docs = await provider.embedDocuments(DOCS);
  const query = await provider.embedQuery(QUERY);
  const ms = Math.round(performance.now() - started);
  const [related, unrelated] = docs.map((d) => cosine(query, d));
  if (related === undefined || unrelated === undefined) throw new Error("Missing vectors");

  console.log(`Provider:   ${provider.name} (${provider.model})`);
  console.log(`Dimensions: ${String(query.length)} (expected ${String(env.EMBEDDING_DIMENSIONS)})`);
  console.log(`Time:       ${String(ms)} ms for 3 texts in 2 requests`);
  console.log(`Similarity: related ${related.toFixed(3)}, unrelated ${unrelated.toFixed(3)}`);
  if (provider.name === "test") {
    console.log("Note: the test provider hashes words; it has no understanding of meaning.");
  }
  if (query.length !== env.EMBEDDING_DIMENSIONS) throw new Error("Dimension mismatch");
  if (provider.name !== "test" && related <= unrelated) {
    throw new Error("The related sentence did not score higher. Check EMBEDDING_MODEL.");
  }
  console.log("OK");
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError || err instanceof EmbeddingError) {
    console.error(err.message);
  } else {
    console.error("Embedding smoke test failed:", err instanceof Error ? err.message : err);
  }
  process.exit(1);
});
