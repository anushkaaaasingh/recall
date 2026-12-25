/**
 * pnpm calibrate:semantic — suggests a SEMANTIC_MIN_SCORE (D33) for the configured embedding
 * model. It embeds fixed question/passage pairs (never user data): some related, some not, and
 * proposes a cut-off on Atlas's 0–1 score scale. It changes nothing; set the value in .env.
 *
 * Cost: 16 short texts in 9 requests (well under 1,000 tokens).
 */
import { createEmbeddingProvider, EmbeddingError } from "../ai/embeddings";
import { EnvValidationError, loadWorkerEnv } from "../config/env";
import { atlasScore, cosine, suggestMinScore } from "./lib/calibration";

/** Each question with a passage that answers it. */
const PAIRS: [question: string, passage: string][] = [
  [
    "How do you combine keyword and vector search results?",
    "Reciprocal rank fusion merges ranked lists by summing one over k plus each item's rank.",
  ],
  [
    "Why does BM25 penalise long documents?",
    "BM25 normalises term frequency by document length, so long passages need more matches to score highly.",
  ],
  [
    "What does a sourdough starter need?",
    "A starter is flour and water fermented by wild yeast; feed it daily and keep it warm.",
  ],
  [
    "How should passwords be stored?",
    "Store only a slow, salted hash such as Argon2id or bcrypt, never the password itself.",
  ],
  [
    "What causes inflation?",
    "Prices rise when demand outpaces supply or when the money supply grows faster than output.",
  ],
  [
    "How do vaccines train the immune system?",
    "A vaccine exposes the body to a harmless part of a pathogen so it can build antibodies in advance.",
  ],
  [
    "What is a database index for?",
    "An index lets the database find matching rows without scanning the whole table.",
  ],
  [
    "Why do leaves change colour in autumn?",
    "As chlorophyll breaks down in autumn, yellow and orange pigments in the leaf become visible.",
  ],
];

async function main(): Promise<void> {
  const env = loadWorkerEnv();
  const provider = createEmbeddingProvider(env);
  if (provider.name === "test") {
    console.log("The test embedding provider hashes words and has no sense of meaning, so it");
    console.log("can't be calibrated. Set EMBEDDING_PROVIDER=voyage and VOYAGE_API_KEY first.");
    process.exit(1);
  }
  const questions = await Promise.all(PAIRS.map(([q]) => provider.embedQuery(q)));
  const passages = await provider.embedDocuments(PAIRS.map(([, p]) => p));

  const related: number[] = [];
  const unrelated: number[] = [];
  questions.forEach((q, i) => {
    passages.forEach((p, j) => {
      (i === j ? related : unrelated).push(atlasScore(cosine(q, p)));
    });
  });
  const s = suggestMinScore(related, unrelated);
  const fmt = (n: number) => n.toFixed(3);
  const sorted = [...unrelated].sort((a, b) => b - a);

  console.log(`Model:            ${provider.name} (${provider.model})`);
  console.log(`Related pairs:    ${String(related.length)}, lowest score ${fmt(s.lowestRelated)}`);
  console.log(
    `Unrelated pairs:  ${String(unrelated.length)}, highest score ${fmt(s.highestUnrelated)}, median ${fmt(sorted[Math.floor(sorted.length / 2)] ?? 0)}`,
  );
  console.log(
    s.separated
      ? "Related and unrelated pairs are cleanly separated."
      : "Some unrelated pairs scored above a related one; the suggestion keeps every related pair.",
  );
  console.log("");
  console.log(`Suggested: SEMANTIC_MIN_SCORE=${fmt(s.minScore)}`);
  console.log("Add it to .env and restart the API. Raise it if unrelated items still appear;");
  console.log("lower it if relevant passages go missing.");
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError || err instanceof EmbeddingError) {
    console.error(err.message);
  } else {
    console.error("Calibration failed:", err instanceof Error ? err.message : err);
  }
  process.exit(1);
});
