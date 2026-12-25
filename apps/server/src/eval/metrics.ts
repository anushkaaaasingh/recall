/**
 * Ranking metrics for the retrieval evaluation (PHASE6_PLAN Task 6.2). Relevance is binary and
 * counted per label: a label is found at the first rank where any of its chunks appears, and
 * each label counts once even if several of its chunks are retrieved.
 */

/** For one query: the retrieved chunk ids in rank order, and each label's acceptable chunk ids. */
export type RankedJudgement = {
  retrieved: readonly string[];
  labels: readonly (readonly string[])[];
};

/** 1-based rank at which each label is first found, or undefined if it isn't retrieved. */
export function labelRanks({ retrieved, labels }: RankedJudgement): (number | undefined)[] {
  return labels.map((chunkIds) => {
    const index = retrieved.findIndex((id) => chunkIds.includes(id));
    return index === -1 ? undefined : index + 1;
  });
}

/** Share of the query's labels found in the top `k`. */
export function recallAt(judgement: RankedJudgement, k: number): number {
  if (judgement.labels.length === 0) throw new Error("recall needs at least one label");
  const found = labelRanks(judgement).filter((rank) => rank !== undefined && rank <= k).length;
  return found / judgement.labels.length;
}

/** 1 / rank of the first relevant result, or 0 if none is retrieved (within `k`, if given). */
export function reciprocalRank(judgement: RankedJudgement, k = Infinity): number {
  const ranks = labelRanks(judgement).filter((r): r is number => r !== undefined && r <= k);
  return ranks.length === 0 ? 0 : 1 / Math.min(...ranks);
}

/**
 * NDCG@k with binary gains: DCG = Σ 1 / log2(rank + 1) over labels found within k, divided by
 * the DCG of a perfect ranking (all labels at the top).
 */
export function ndcgAt(judgement: RankedJudgement, k: number): number {
  if (judgement.labels.length === 0) throw new Error("NDCG needs at least one label");
  const gain = (rank: number) => 1 / Math.log2(rank + 1);
  const dcg = labelRanks(judgement)
    .filter((r): r is number => r !== undefined && r <= k)
    .reduce((sum, rank) => sum + gain(rank), 0);
  let ideal = 0;
  for (let rank = 1; rank <= Math.min(k, judgement.labels.length); rank += 1) ideal += gain(rank);
  return dcg / ideal;
}

export const mean = (values: readonly number[]) =>
  values.length === 0 ? Number.NaN : values.reduce((a, b) => a + b, 0) / values.length;

/** Nearest-rank percentile (p in 0–100). */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? Number.NaN;
}
