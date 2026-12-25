/**
 * Runs one search request end to end (Task 4.5): retrieval for the chosen mode, fusion, the
 * per-document cap, then titles, pages and snippets from the stored chunks. Every database read
 * is scoped to `userId`, and results are built only from chunks that are still live.
 */
import type { SearchMode, SearchResponse, SearchResult } from "@recall/shared";
import type { Logger } from "pino";
import { trusted, Types } from "mongoose";
import { EmbeddingError } from "../ai/embeddings";
import { ChunkModel } from "../modules/chunks/chunk.model";
import { DocumentModel } from "../modules/documents/document.model";
import { queryTerms } from "./bm25";
import { keywordSearch, type KeywordHit, type SearchFilters } from "./keyword";
import { capPerDocument, DEFAULT_MAX_PER_DOCUMENT, fuseRrf } from "./rrf";
import { SemanticUnavailableError, type SemanticHit, type SemanticSearch } from "./semantic";
import { buildSnippet } from "./snippet";

/** Candidates taken from each list before fusion (D25). */
export const HYBRID_CANDIDATES = 50;

export interface SearchInput {
  query: string;
  mode: SearchMode;
  filters: SearchFilters;
  topK: number;
}

export interface SearchDeps {
  semantic: SemanticSearch;
  logger: Logger;
  now?: () => number;
}

/** Thrown when the requested mode can't run at all (semantic mode without semantic search). */
export class SearchUnavailableError extends Error {
  readonly userMessage: string;
  constructor(userMessage: string, options?: { cause?: unknown }) {
    super(userMessage, options);
    this.name = "SearchUnavailableError";
    this.userMessage = userMessage;
  }
}

/** Failures that mean "semantic search can't run now", as opposed to bugs. */
function semanticUnavailableMessage(err: unknown): string | null {
  if (err instanceof SemanticUnavailableError) return err.userMessage;
  if (err instanceof EmbeddingError) return err.userMessage;
  return null;
}

interface Ranked {
  chunkId: string;
  documentId: string;
  score: number;
  ranks: SearchResult["ranks"];
}

export async function runSearch(
  userId: Types.ObjectId,
  input: SearchInput,
  deps: SearchDeps,
): Promise<SearchResponse> {
  return (await runSearchWithText(userId, input, deps)).response;
}

/**
 * The same search, plus the full text of each result's chunk for server-side callers (the ask
 * flow builds its context from it). The text never goes into the HTTP search response.
 */
export async function runSearchWithText(
  userId: Types.ObjectId,
  input: SearchInput,
  { semantic, logger, now = () => performance.now() }: SearchDeps,
): Promise<{ response: SearchResponse; texts: Map<string, string> }> {
  const started = now();
  const timingsMs: SearchResponse["meta"]["timingsMs"] = { total: 0 };
  const degraded: SearchResponse["meta"]["degraded"] = [];
  let degradedReason: string | undefined;
  let candidatesCapped = false;
  // Ask for more than topK so the per-document cap still leaves topK results when it can.
  const perList =
    input.mode === "hybrid" ? HYBRID_CANDIDATES : input.topK * DEFAULT_MAX_PER_DOCUMENT;

  const timed = async <T>(key: "keyword" | "semantic", fn: () => Promise<T>): Promise<T> => {
    const t = now();
    try {
      return await fn();
    } finally {
      timingsMs[key] = round(now() - t);
    }
  };
  const runKeyword = () =>
    timed("keyword", () =>
      keywordSearch(userId, input.query, { filters: input.filters, limit: perList }),
    );
  const runSemantic = () =>
    timed("semantic", () =>
      semantic(userId, input.query, { filters: input.filters, limit: perList }),
    );

  let ranked: Ranked[];
  if (input.mode === "keyword") {
    const result = await runKeyword();
    candidatesCapped = result.capped;
    ranked = result.hits.map((h, i) => fromKeyword(h, i));
  } else if (input.mode === "semantic") {
    try {
      ranked = (await runSemantic()).hits.map((h, i) => fromSemantic(h, i));
    } catch (err) {
      const message = semanticUnavailableMessage(err);
      if (message) throw new SearchUnavailableError(message, { cause: err });
      throw err;
    }
  } else {
    const [keyword, semanticResult] = await Promise.allSettled([runKeyword(), runSemantic()]);
    if (keyword.status === "rejected") throw keyword.reason;
    candidatesCapped = keyword.value.capped;
    let semanticHits: SemanticHit[] = [];
    if (semanticResult.status === "fulfilled") {
      semanticHits = semanticResult.value.hits;
    } else {
      const message = semanticUnavailableMessage(semanticResult.reason);
      if (!message) throw semanticResult.reason;
      degraded.push("semantic");
      degradedReason = message;
    }
    ranked = fuseRrf(
      [
        { name: "keyword", items: keyword.value.hits.map((h) => ({ ...h, id: h.chunkId })) },
        { name: "semantic", items: semanticHits.map((h) => ({ ...h, id: h.chunkId })) },
      ],
      { limit: perList, maxPerDocument: Number.MAX_SAFE_INTEGER },
    ).map((r) => ({
      chunkId: r.item.id,
      documentId: r.item.documentId,
      score: r.score,
      ranks: {
        ...(r.ranks.keyword ? { keyword: r.ranks.keyword } : {}),
        ...(r.ranks.semantic ? { semantic: r.ranks.semantic } : {}),
      },
    }));
  }

  const { results, texts } = await hydrate(userId, input.query, ranked, input.topK);
  timingsMs.total = round(now() - started);
  logger.info(
    // Never the query text: it's the user's private content.
    {
      search: {
        mode: input.mode,
        topK: input.topK,
        results: results.length,
        degraded,
        candidatesCapped,
        timingsMs,
      },
    },
    "Search completed",
  );
  return {
    response: {
      results,
      meta: {
        mode: input.mode,
        degraded,
        ...(degradedReason ? { degradedReason } : {}),
        candidatesCapped,
        timingsMs,
      },
    },
    texts,
  };
}

function fromKeyword(h: KeywordHit, index: number): Ranked {
  return {
    chunkId: h.chunkId,
    documentId: h.documentId,
    score: h.score,
    ranks: { keyword: index + 1 },
  };
}

function fromSemantic(h: SemanticHit, index: number): Ranked {
  return {
    chunkId: h.chunkId,
    documentId: h.documentId,
    score: h.score,
    ranks: { semantic: index + 1 },
  };
}

/**
 * Loads the chunks and titles for the ranked ids, both filtered by `userId` again (defence in
 * depth), drops anything that stopped being live since retrieval, applies the per-document cap
 * and builds snippets. Order is the ranking's.
 */
async function hydrate(
  userId: Types.ObjectId,
  query: string,
  ranked: Ranked[],
  topK: number,
): Promise<{ results: SearchResult[]; texts: Map<string, string> }> {
  const texts = new Map<string, string>();
  if (ranked.length === 0) return { results: [], texts };
  const chunkIds = ranked.map((r) => new Types.ObjectId(r.chunkId));
  const chunks = await ChunkModel.find({ _id: trusted({ $in: chunkIds }), userId, live: true })
    .select("documentId chunkIndex text pageStart pageEnd")
    .lean();
  const chunkById = new Map(chunks.map((c) => [c._id.toString(), c]));
  const documentIds = [...new Set(chunks.map((c) => c.documentId.toString()))];
  const documents = await DocumentModel.find({
    _id: trusted({ $in: documentIds.map((id) => new Types.ObjectId(id)) }),
    userId,
  })
    .select("title type")
    .lean();
  const documentById = new Map(documents.map((d) => [d._id.toString(), d]));

  const available = ranked.filter(
    (r) => chunkById.has(r.chunkId) && documentById.has(r.documentId),
  );
  const kept = capPerDocument(available, (r) => r.documentId, { limit: topK });
  const terms = queryTerms(query);
  const results = kept.map((r) => {
    const chunk = chunkById.get(r.chunkId);
    const doc = documentById.get(r.documentId);
    if (!chunk || !doc) throw new Error("unreachable: filtered above");
    texts.set(r.chunkId, chunk.text);
    return {
      chunkId: r.chunkId,
      documentId: r.documentId,
      title: doc.title,
      type: doc.type,
      chunkIndex: chunk.chunkIndex,
      ...(chunk.pageStart != null ? { pageStart: chunk.pageStart } : {}),
      ...(chunk.pageEnd != null ? { pageEnd: chunk.pageEnd } : {}),
      // Highlight every query term present, so semantic-only hits show matches too.
      snippet: buildSnippet(chunk.text, terms),
      score: r.score,
      ranks: r.ranks,
    };
  });
  return { results, texts };
}

const round = (ms: number) => Math.round(ms * 10) / 10;
