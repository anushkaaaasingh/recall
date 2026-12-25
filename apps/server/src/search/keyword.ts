/**
 * Keyword (BM25) retrieval from MongoDB (Task 4.3, D21, D24). The ranking itself is the pure
 * `rankBm25`; this module only fetches what it needs, always scoped to one user's live chunks.
 *
 * 1. Query terms come from the shared tokeniser.
 * 2. Document frequencies n(t) are counted over the user's whole live library, and N and
 *    avgdl come from CorpusStats, so IDF doesn't change when a filter is applied.
 * 3. Candidates are live chunks of the user that match the filters and contain at least one
 *    query term (index `{ userId, live, "terms.t" }`), with only the query terms projected.
 *    At most `maxCandidates` are scored; `capped` reports when more existed.
 */
import type { DocumentType } from "@recall/shared";
import { Types } from "mongoose";
import { ChunkModel } from "../modules/chunks/chunk.model";
import { getCorpusStats } from "../modules/chunks/corpusStats";
import { DEFAULT_BM25_PARAMS, queryTerms, rankBm25, type Bm25Params } from "./bm25";

export interface SearchFilters {
  /** Any of these types. */
  types?: readonly DocumentType[];
  /** All of these tags (normalised lower-case, as stored). */
  tags?: readonly string[];
  /** In this collection. */
  collectionId?: string;
  /** Only this document's chunks (server-side only: asking about one item, Task 5.3). */
  documentId?: string;
}

export interface KeywordHit {
  chunkId: string;
  documentId: string;
  score: number;
  matchedTerms: string[];
}

export interface KeywordResult {
  hits: KeywordHit[];
  /** Distinct query terms after tokenising (empty means the query had no searchable words). */
  terms: string[];
  /** True when more than `maxCandidates` chunks matched, so some were not scored. */
  capped: boolean;
  candidates: number;
}

export const DEFAULT_MAX_CANDIDATES = 5000;

/** The Mongo match shared by every search mode: this user's live chunks, plus filters. */
export function chunkFilter(userId: Types.ObjectId, filters: SearchFilters = {}) {
  const match: Record<string, unknown> = { userId, live: true };
  if (filters.types && filters.types.length > 0) match.type = { $in: [...filters.types] };
  if (filters.tags && filters.tags.length > 0) match.tags = { $all: [...filters.tags] };
  if (filters.collectionId) match.collectionIds = new Types.ObjectId(filters.collectionId);
  if (filters.documentId) match.documentId = new Types.ObjectId(filters.documentId);
  return match;
}

export async function keywordSearch(
  userId: Types.ObjectId,
  query: string,
  {
    filters = {},
    limit,
    maxCandidates = DEFAULT_MAX_CANDIDATES,
    params = DEFAULT_BM25_PARAMS,
  }: {
    filters?: SearchFilters;
    limit: number;
    maxCandidates?: number;
    params?: Bm25Params;
  },
): Promise<KeywordResult> {
  const terms = queryTerms(query);
  const empty: KeywordResult = { hits: [], terms, capped: false, candidates: 0 };
  if (terms.length === 0 || limit <= 0) return empty;

  const stats = await getCorpusStats(userId);
  if (stats.chunkCount <= 0) return empty;

  // Aggregation pipelines are not run through Mongoose's sanitizeFilter, and every value here
  // comes from validated input or the session, so operators can be used directly.
  const [docFreqRows, candidateRows] = await Promise.all([
    ChunkModel.aggregate<{ _id: string; n: number }>([
      { $match: { userId, live: true, "terms.t": { $in: terms } } },
      { $unwind: "$terms" },
      { $match: { "terms.t": { $in: terms } } },
      { $group: { _id: "$terms.t", n: { $sum: 1 } } },
    ]),
    ChunkModel.aggregate<{
      _id: Types.ObjectId;
      documentId: Types.ObjectId;
      length: number;
      terms: { t: string; f: number }[];
    }>([
      { $match: { ...chunkFilter(userId, filters), "terms.t": { $in: terms } } },
      { $limit: maxCandidates + 1 },
      {
        $project: {
          documentId: 1,
          length: 1,
          // Only the query's terms; the stored list is sorted, and $filter keeps that order.
          terms: { $filter: { input: "$terms", cond: { $in: ["$$this.t", terms] } } },
        },
      },
    ]),
  ]);

  const capped = candidateRows.length > maxCandidates;
  const rows = capped ? candidateRows.slice(0, maxCandidates) : candidateRows;
  const documentOf = new Map(rows.map((r) => [r._id.toString(), r.documentId.toString()]));
  const hits = rankBm25(
    terms,
    rows.map((r) => ({ id: r._id.toString(), terms: r.terms, length: r.length })),
    {
      chunkCount: stats.chunkCount,
      totalLength: stats.totalLength,
      docFreq: new Map(docFreqRows.map((r) => [r._id, r.n])),
    },
    limit,
    params,
  );
  return {
    hits: hits.map((h) => ({
      chunkId: h.id,
      documentId: documentOf.get(h.id) ?? "",
      score: h.score,
      matchedTerms: h.matchedTerms,
    })),
    terms,
    capped,
    candidates: rows.length,
  };
}
