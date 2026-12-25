/**
 * Retrieval and context building for grounded answers (Task 5.3, D32, D33). Passages come from
 * the same hybrid search as /search, so every read is scoped to the user and to live chunks.
 */
import type { DocumentType } from "@recall/shared";
import type { Types } from "mongoose";
import { runSearchWithText, type SearchDeps } from "../search/service";

/** Passages retrieved before the budget is applied (D32). */
export const CONTEXT_TOP_K = 8;
/** Estimated tokens of passage text sent with one question (D32). */
export const CONTEXT_TOKEN_BUDGET = 6000;

export type ContextSource = {
  /** Stable label the model cites: S1, S2, … in rank order. */
  id: string;
  chunkId: string;
  documentId: string;
  title: string;
  type: DocumentType;
  pageStart?: number;
  pageEnd?: number;
  text: string;
};

export type RetrievedContext = {
  sources: ContextSource[];
  /** Passages found before the budget cut. */
  retrieved: number;
  /** Set when meaning search couldn't run, so the context came from keywords only. */
  degradedReason?: string;
  timingsMs: { search: number };
};

/**
 * A conservative token estimate (about 4 characters per token for English). It only sizes the
 * budget; the provider reports the real usage.
 */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

/**
 * Keeps whole passages in rank order while they fit the budget, and never cuts one in the
 * middle. The first passage is always kept so a question with evidence is never sent without it
 * (chunks are at most 2,400 characters, well under the budget).
 */
export function fitToBudget<T extends { text: string }>(
  passages: readonly T[],
  budget: number,
): T[] {
  const kept: T[] = [];
  let used = 0;
  for (const passage of passages) {
    const cost = estimateTokens(passage.text);
    if (kept.length > 0 && used + cost > budget) break;
    kept.push(passage);
    used += cost;
  }
  return kept;
}

export async function retrieveContext(
  userId: Types.ObjectId,
  {
    question,
    documentId,
    budget = CONTEXT_TOKEN_BUDGET,
  }: { question: string; documentId?: string | undefined; budget?: number },
  deps: SearchDeps,
): Promise<RetrievedContext> {
  const { response, texts } = await runSearchWithText(
    userId,
    {
      query: question,
      mode: "hybrid",
      filters: documentId ? { documentId } : {},
      topK: CONTEXT_TOP_K,
    },
    deps,
  );
  const passages = response.results.flatMap((r) => {
    const text = texts.get(r.chunkId);
    return text === undefined ? [] : [{ result: r, text }];
  });
  const sources = fitToBudget(passages, budget).map(({ result, text }, index): ContextSource => ({
    id: `S${String(index + 1)}`,
    chunkId: result.chunkId,
    documentId: result.documentId,
    title: result.title,
    type: result.type,
    ...(result.pageStart !== undefined ? { pageStart: result.pageStart } : {}),
    ...(result.pageEnd !== undefined ? { pageEnd: result.pageEnd } : {}),
    text,
  }));
  return {
    sources,
    retrieved: passages.length,
    ...(response.meta.degradedReason ? { degradedReason: response.meta.degradedReason } : {}),
    timingsMs: { search: response.meta.timingsMs.total },
  };
}
