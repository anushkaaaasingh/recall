/**
 * Reciprocal Rank Fusion (AI_SEARCH §7, D25):
 *
 *   RRF(d) = Σ over lists r containing d of  1 / (k + rank_r(d))
 *
 * Ranks start at 1. Only positions matter, so BM25 scores and cosine similarities never have
 * to be put on one scale. Results are identified by chunk id: the same passage found by both
 * keyword and semantic search is one result with both contributions.
 *
 * Complexity: O(L) to accumulate over L total list entries, then O(u log u) to sort the u
 * unique results (u ≤ L, at most 100 with two lists of 50).
 */

export interface RankedChunk {
  /** Chunk id: the identity results are de-duplicated by. */
  id: string;
  documentId: string;
}

export interface RankedList<T extends RankedChunk> {
  /** For example "keyword" or "semantic"; reported back in `ranks`. */
  name: string;
  /** Best first. */
  items: readonly T[];
}

export interface FusedResult<T extends RankedChunk> {
  item: T;
  score: number;
  /** 1-based rank in each list that contained this chunk. */
  ranks: Record<string, number>;
}

export interface FuseOptions {
  /** Dampens the advantage of top ranks. 60 is the value from the original RRF paper. */
  k?: number;
  /** Maximum results returned. */
  limit: number;
  /** Maximum passages from one document, so one long PDF can't fill the page. */
  maxPerDocument?: number;
}

export const DEFAULT_RRF_K = 60;
export const DEFAULT_MAX_PER_DOCUMENT = 3;

export function fuseRrf<T extends RankedChunk>(
  lists: readonly RankedList<T>[],
  { k = DEFAULT_RRF_K, limit, maxPerDocument = DEFAULT_MAX_PER_DOCUMENT }: FuseOptions,
): FusedResult<T>[] {
  if (!Number.isFinite(k) || k <= 0) throw new RangeError("k must be a positive number");
  validateLimits(limit, maxPerDocument);

  const fused = new Map<string, FusedResult<T> & { bestRank: number }>();
  for (const list of lists) {
    let rank = 0;
    const seen = new Set<string>();
    for (const item of list.items) {
      // A list should not contain a chunk twice; if it does, only its best position counts.
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      rank += 1;
      const contribution = 1 / (k + rank);
      const existing = fused.get(item.id);
      if (existing) {
        existing.score += contribution;
        existing.ranks[list.name] = rank;
        existing.bestRank = Math.min(existing.bestRank, rank);
      } else {
        fused.set(item.id, {
          item,
          score: contribution,
          ranks: { [list.name]: rank },
          bestRank: rank,
        });
      }
    }
  }

  const ordered = [...fused.values()].sort(
    (a, b) =>
      b.score - a.score ||
      a.bestRank - b.bestRank ||
      (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0),
  );
  return capPerDocument(
    ordered.map(({ item, score, ranks }) => ({ item, score, ranks })),
    (r) => r.item.documentId,
    { limit, maxPerDocument },
  );
}

/**
 * Keeps the order, drops results beyond `maxPerDocument` for any one document, and stops at
 * `limit`. Used for single-mode results too, so every mode follows the same rule.
 */
export function capPerDocument<R>(
  results: Iterable<R>,
  documentOf: (result: R) => string,
  { limit, maxPerDocument = DEFAULT_MAX_PER_DOCUMENT }: { limit: number; maxPerDocument?: number },
): R[] {
  validateLimits(limit, maxPerDocument);
  const perDocument = new Map<string, number>();
  const kept: R[] = [];
  for (const result of results) {
    if (kept.length >= limit) break;
    const doc = documentOf(result);
    const count = perDocument.get(doc) ?? 0;
    if (count >= maxPerDocument) continue;
    perDocument.set(doc, count + 1);
    kept.push(result);
  }
  return kept;
}

function validateLimits(limit: number, maxPerDocument: number): void {
  if (!Number.isInteger(limit) || limit < 0)
    throw new RangeError("limit must be a non-negative integer");
  if (!Number.isInteger(maxPerDocument) || maxPerDocument < 1) {
    throw new RangeError("maxPerDocument must be a positive integer");
  }
}
