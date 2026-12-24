/**
 * BM25 keyword ranking, implemented here rather than by a search engine (AI_SEARCH §5).
 *
 *   score(D, Q) = Σ over distinct t in Q of  IDF(t) · f(t,D)·(k1 + 1) / (f(t,D) + k1·(1 − b + b·|D|/avgdl))
 *   IDF(t)      = ln(1 + (N − n(t) + 0.5) / (n(t) + 0.5))
 *
 * - `f(t,D)`: the term's count in the chunk. `|D|`: the chunk's token count. `avgdl`: the
 *   average token count of the user's live chunks. `N`: their number. `n(t)`: how many of them
 *   contain the term. All come from data the worker stores (D21).
 * - IDF is Lucene's form (D23). It is never negative, so a term in most chunks adds a little
 *   instead of pushing scores below zero.
 * - Query terms are de-duplicated: repeating a word in the query doesn't count it twice.
 * - Queries and chunks use the same tokeniser (`ingestion/text/tokenize.ts`).
 *
 * Complexity: for q distinct query terms and c candidate chunks with up to m terms each,
 * scoring is O(c · q · log m) (binary search in each chunk's sorted term list), and selecting
 * the top k is O(c · log k) with `topK`.
 */
import { tokenize } from "../ingestion/text";
import { topK } from "./topK";

export interface Bm25Params {
  /** Term-frequency saturation. 0 ignores counts; larger lets repeats keep adding. */
  k1: number;
  /** Length normalisation, 0 (none) to 1 (full). */
  b: number;
}

export const DEFAULT_BM25_PARAMS: Readonly<Bm25Params> = Object.freeze({ k1: 1.2, b: 0.75 });

export interface Bm25Corpus {
  /** Live chunks in the user's library (N). */
  chunkCount: number;
  /** Sum of their token counts; avgdl = totalLength / chunkCount. */
  totalLength: number;
  /** n(t) for each query term. Missing terms count as 0. */
  docFreq: ReadonlyMap<string, number>;
}

export interface Bm25Candidate {
  id: string;
  /** Distinct terms with counts, sorted by term (as `termFrequencies` stores them). */
  terms: readonly { t: string; f: number }[];
  /** Token count of the chunk. */
  length: number;
}

export interface Bm25Hit {
  id: string;
  score: number;
  /** Query terms found in the chunk, in query order (used for highlighting). */
  matchedTerms: string[];
}

export function validateBm25Params(params: Bm25Params): void {
  if (!Number.isFinite(params.k1) || params.k1 < 0) throw new RangeError("k1 must be ≥ 0");
  if (!Number.isFinite(params.b) || params.b < 0 || params.b > 1) {
    throw new RangeError("b must be between 0 and 1");
  }
}

/** Distinct query terms in first-seen order. */
export function queryTerms(query: string): string[] {
  return [...new Set(tokenize(query))];
}

export function bm25Idf(chunkCount: number, docFreq: number): number {
  // Stats can drift slightly (see corpusStats.ts), so keep n(t) within [0, N].
  const n = Math.min(Math.max(docFreq, 0), chunkCount);
  return Math.log(1 + (chunkCount - n + 0.5) / (n + 0.5));
}

/** Binary search in a term list sorted by `t`. Returns 0 when the term is absent. */
export function termFrequency(terms: readonly { t: string; f: number }[], term: string): number {
  let lo = 0;
  let hi = terms.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const entry = terms[mid];
    if (entry === undefined) return 0;
    if (entry.t === term) return entry.f;
    if (entry.t < term) lo = mid + 1;
    else hi = mid - 1;
  }
  return 0;
}

export function scoreChunk(
  terms: readonly string[],
  chunk: Bm25Candidate,
  corpus: Bm25Corpus,
  params: Bm25Params = DEFAULT_BM25_PARAMS,
): Bm25Hit {
  const avgdl = corpus.chunkCount > 0 ? corpus.totalLength / corpus.chunkCount : 0;
  // With no length information, fall back to no length normalisation rather than dividing by 0.
  const lengthRatio = avgdl > 0 ? chunk.length / avgdl : 1;
  const norm = params.k1 * (1 - params.b + params.b * lengthRatio);
  let score = 0;
  const matchedTerms: string[] = [];
  for (const term of terms) {
    const f = termFrequency(chunk.terms, term);
    if (f === 0) continue;
    matchedTerms.push(term);
    const idf = bm25Idf(corpus.chunkCount, corpus.docFreq.get(term) ?? 0);
    score += (idf * (f * (params.k1 + 1))) / (f + norm);
  }
  return { id: chunk.id, score, matchedTerms };
}

/**
 * Scores candidates and returns the best `k`, highest score first. Ties are broken by id so
 * the order is stable across runs. Chunks matching no query term are left out.
 */
export function rankBm25(
  query: string | readonly string[],
  candidates: Iterable<Bm25Candidate>,
  corpus: Bm25Corpus,
  k: number,
  params: Bm25Params = DEFAULT_BM25_PARAMS,
): Bm25Hit[] {
  validateBm25Params(params);
  const terms = typeof query === "string" ? queryTerms(query) : [...new Set(query)];
  if (terms.length === 0 || corpus.chunkCount <= 0 || k <= 0) return [];

  function* scored(): Generator<Bm25Hit> {
    for (const chunk of candidates) {
      const hit = scoreChunk(terms, chunk, corpus, params);
      if (hit.matchedTerms.length > 0) yield hit;
    }
  }
  return topK(scored(), k, (a, b) => a.score > b.score || (a.score === b.score && a.id < b.id));
}
