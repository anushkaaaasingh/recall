/**
 * Helpers for `pnpm calibrate:semantic` (D33). Kept pure so they can be unit-tested without a
 * network call.
 */

export function cosine(a: readonly number[], b: readonly number[]): number {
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

/** Atlas reports cosine similarity as `vectorSearchScore = (1 + cosine) / 2`, from 0 to 1. */
export const atlasScore = (cosineSimilarity: number) => (1 + cosineSimilarity) / 2;

export type Suggestion = {
  /** Value for SEMANTIC_MIN_SCORE, on Atlas's 0–1 scale, rounded to 3 decimals. */
  minScore: number;
  /** True when every related pair scored above every unrelated one. */
  separated: boolean;
  lowestRelated: number;
  highestUnrelated: number;
};

/**
 * Picks a cut-off between related and unrelated scores (both on Atlas's scale). When they don't
 * overlap it takes the midpoint. When they do, it keeps every related pair, because dropping a
 * relevant passage is worse than sending a weak one the model can still reject.
 */
export function suggestMinScore(
  related: readonly number[],
  unrelated: readonly number[],
): Suggestion {
  if (related.length === 0 || unrelated.length === 0) {
    throw new Error("Need at least one related and one unrelated score.");
  }
  const lowestRelated = Math.min(...related);
  const highestUnrelated = Math.max(...unrelated);
  const separated = highestUnrelated < lowestRelated;
  const raw = separated ? (lowestRelated + highestUnrelated) / 2 : lowestRelated - 0.005;
  const minScore = Math.max(0, Math.min(1, Math.floor(raw * 1000) / 1000));
  return { minScore, separated, lowestRelated, highestUnrelated };
}
