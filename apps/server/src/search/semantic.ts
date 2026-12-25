/**
 * Semantic retrieval with Atlas Vector Search (Task 4.4, AI_SEARCH §6, D26, D27).
 *
 * The query is embedded with the same provider and model as the chunks (and the filter on
 * `embeddingModel` guarantees vectors from another model are never compared). `$vectorSearch`
 * pre-filters to the user's live chunks and the search filters before ranking, so other users'
 * chunks are never candidates.
 *
 * When semantic search can't run, it says why instead of returning an empty list that would
 * look like "no matches" (D27): `SemanticUnavailableError` carries a user-safe reason. Embedding
 * failures surface as `EmbeddingError` (for example EMBEDDINGS_NOT_CONFIGURED).
 */
import { Types, type Connection } from "mongoose";
import type { EmbeddingProvider } from "../ai/embeddings";
import {
  isVectorSearchUnsupported,
  VECTOR_INDEX_NAME,
  vectorIndexState,
  type VectorIndexState,
} from "../db/vectorIndex";
import { ChunkModel } from "../modules/chunks/chunk.model";
import type { SearchFilters } from "./keyword";
import type { QueryVectorCache } from "./queryCache";

export interface SemanticHit {
  chunkId: string;
  documentId: string;
  /** Atlas vectorSearchScore for cosine similarity, from 0 to 1. Higher is closer. */
  score: number;
}

export interface SemanticResult {
  hits: SemanticHit[];
  /** True when the query vector came from the cache (no embedding call was made). */
  cachedQueryVector: boolean;
}

const REASONS: Record<Exclude<VectorIndexState, "ready">, string> = {
  unsupported: "Semantic search isn't available on this database (it needs Atlas Vector Search).",
  missing: "Semantic search isn't set up yet. Run pnpm db:indexes on the server.",
  outdated: "Semantic search is being updated. Run pnpm db:indexes on the server.",
  building: "Semantic search is still being prepared. Try again in a minute.",
};

export class SemanticUnavailableError extends Error {
  readonly reason: Exclude<VectorIndexState, "ready">;
  readonly userMessage: string;
  constructor(reason: Exclude<VectorIndexState, "ready">, options?: { cause?: unknown }) {
    super(REASONS[reason], options);
    this.name = "SemanticUnavailableError";
    this.reason = reason;
    this.userMessage = REASONS[reason];
  }
}

/** `$vectorSearch` filter syntax: `$eq` and `$in` only, so "all tags" becomes one `$eq` per tag. */
export function vectorFilter(userId: Types.ObjectId, model: string, filters: SearchFilters = {}) {
  const clauses: Record<string, unknown>[] = [
    { userId: { $eq: userId } },
    { live: { $eq: true } },
    { embeddingModel: { $eq: model } },
  ];
  if (filters.types && filters.types.length > 0)
    clauses.push({ type: { $in: [...filters.types] } });
  for (const tag of filters.tags ?? []) clauses.push({ tags: { $eq: tag } });
  if (filters.collectionId) {
    clauses.push({
      collectionIds: { $eq: new Types.ObjectId(filters.collectionId) },
    });
  }
  if (filters.documentId) {
    clauses.push({ documentId: { $eq: new Types.ObjectId(filters.documentId) } });
  }
  return { $and: clauses };
}

export interface SemanticSearchDeps {
  embeddings: EmbeddingProvider;
  cache: QueryVectorCache;
  connection: Connection;
  /** How long a "ready" index check is trusted, so search doesn't list indexes every query. */
  indexCheckTtlMs?: number;
  /**
   * Drop hits scoring below this (D33). Unset means keep all: the right value depends on the
   * embedding model, so it is calibrated with real embeddings before it's turned on.
   */
  minScore?: number | undefined;
  now?: () => number;
}

export function createSemanticSearch({
  embeddings,
  cache,
  connection,
  indexCheckTtlMs = 30_000,
  minScore,
  now = Date.now,
}: SemanticSearchDeps) {
  let readyUntil = 0;

  async function ensureIndexReady(): Promise<void> {
    if (now() < readyUntil) return;
    const state = await vectorIndexState(connection, embeddings.dimensions);
    if (state !== "ready") throw new SemanticUnavailableError(state);
    readyUntil = now() + indexCheckTtlMs;
  }

  return async function semanticSearch(
    userId: Types.ObjectId,
    query: string,
    { filters = {}, limit }: { filters?: SearchFilters; limit: number },
  ): Promise<SemanticResult> {
    if (query.trim() === "" || limit <= 0) return { hits: [], cachedQueryVector: false };
    await ensureIndexReady();

    let vector = cache.get(embeddings.model, query);
    const cachedQueryVector = vector !== undefined;
    if (!vector) {
      vector = await embeddings.embedQuery(query);
      cache.set(embeddings.model, query, vector);
    }

    let rows: { _id: Types.ObjectId; documentId: Types.ObjectId; score: number }[];
    try {
      rows = await ChunkModel.aggregate([
        {
          $vectorSearch: {
            index: VECTOR_INDEX_NAME,
            path: "embedding",
            queryVector: [...vector],
            // Approximate search examines this many neighbours; 10× the limit is Atlas's guidance.
            numCandidates: Math.min(10_000, Math.max(100, limit * 10)),
            limit,
            filter: vectorFilter(userId, embeddings.model, filters),
          },
        },
        { $project: { documentId: 1, score: { $meta: "vectorSearchScore" } } },
      ]);
    } catch (err) {
      if (isVectorSearchUnsupported(err)) {
        readyUntil = 0;
        throw new SemanticUnavailableError("unsupported", { cause: err });
      }
      throw err;
    }
    return {
      hits: rows
        .filter((r) => minScore === undefined || r.score >= minScore)
        .map((r) => ({
          chunkId: r._id.toString(),
          documentId: r.documentId.toString(),
          score: r.score,
        })),
      cachedQueryVector,
    };
  };
}

export type SemanticSearch = ReturnType<typeof createSemanticSearch>;
