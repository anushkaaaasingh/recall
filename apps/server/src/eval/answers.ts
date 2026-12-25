/**
 * The answer evaluation (PHASE6_PLAN Task 6.3, D39). Every labelled question goes through the
 * same `answerQuestion` the ask endpoint uses, against the evaluation library from Task 6.2.
 *
 * Citation scores are measured against the anchor labels, which mark one passage per fact. A
 * citation of another passage that also supports the claim counts as not relevant, so citation
 * precision here is a lower bound on how often citations really support the answer.
 */
import type { Types } from "mongoose";
import { answerQuestion, type AnswerDeps } from "../ai/answer";
import { ChatError, type ChatProvider } from "../ai/chat";
import { buildChatInput } from "../ai/prompt";
import { estimateTokens, retrieveContext } from "../ai/context";
import { costUsd } from "./pricing";
import type { EvalQuery } from "./dataset";
import { mean, percentile } from "./metrics";

export type AnswerScore = {
  id: string;
  answerable: boolean;
  /** The model was called (false when retrieval found nothing, D35). */
  modelCalled: boolean;
  /** A ChatError code when the call failed; the question is then left out of quality scores. */
  error?: string;
  insufficientEvidence: boolean;
  /** Any labelled passage was in the context the model saw. */
  labelInContext: boolean;
  cited: number;
  citedRelevant: number;
  /** Labels with at least one of their chunks cited. */
  labelsCited: number;
  labels: number;
  droppedCitations: number;
  model: string | null;
  usage: { inputTokens: number; outputTokens: number };
  costUsd: number | null;
  ms: number;
};

export type AnswerReport = {
  generatedAt: string;
  chat: { provider: string; model: string };
  questions: { answerable: number; unanswerable: number };
  errors: number;
  answerable: {
    /** Share answered rather than reported as insufficient evidence. */
    answeredRate: number;
    /** Of answered questions: cited passages that are labelled relevant (a lower bound). */
    citationPrecision: number;
    /** Of answered questions: labels whose passage was cited. */
    citationRecall: number;
    /** Share with a labelled passage in the context: the ceiling for citation recall. */
    labelInContextRate: number;
    /** Answered questions where none of the citations is a labelled passage. */
    answeredWithoutLabelledCitation: string[];
    /** Questions that were reported as insufficient evidence despite having an answer. */
    falseInsufficient: string[];
  };
  unanswerable: {
    /** Share correctly reported as insufficient evidence. */
    insufficientRate: number;
    /** Questions answered although the corpus has no answer. */
    answered: string[];
    /** Answered without calling the model at all (retrieval found nothing). */
    withoutModelCall: number;
  };
  usage: {
    inputTokens: number;
    outputTokens: number;
    /** Null when a model's price isn't known. */
    totalCostUsd: number | null;
    costPerQuestionUsd: number | null;
    /** Models that actually answered (a fallback model can appear here). */
    models: string[];
  };
  latencyMs: { p50: number; p95: number };
  perQuestion: AnswerScore[];
};

/** Scores one answer against the question's labels (chunk ids per label). */
export function scoreCitations(
  citedChunkIds: readonly string[],
  labels: readonly (readonly string[])[],
): { cited: number; citedRelevant: number; labelsCited: number } {
  const relevant = new Set(labels.flat());
  const cited = new Set(citedChunkIds);
  return {
    cited: cited.size,
    citedRelevant: [...cited].filter((id) => relevant.has(id)).length,
    labelsCited: labels.filter((ids) => ids.some((id) => cited.has(id))).length,
  };
}

/** Models that run on this computer cost nothing per call. */
export const isLocal = (chat: ChatProvider) => chat.name === "ollama" || chat.name === "test";

export type AnswerEvalDeps = AnswerDeps & { userId: Types.ObjectId };

/**
 * Builds every question's real prompt without calling the model, for the cost shown before a
 * paid run (D39). Input is estimated at about 4 characters per token; output is a range
 * between a short answer and the configured cap, because thinking length varies.
 */
export async function estimateAnswerCost(
  queries: readonly EvalQuery[],
  deps: AnswerEvalDeps,
  model: string,
  maxOutputTokens: number,
): Promise<{ calls: number; inputTokens: number; lowUsd: number | null; highUsd: number | null }> {
  let calls = 0;
  let inputTokens = 0;
  for (const q of queries) {
    const context = await retrieveContext(
      deps.userId,
      { question: q.question, ...(deps.contextTokens ? { budget: deps.contextTokens } : {}) },
      { semantic: deps.semantic, logger: deps.logger },
    );
    if (context.sources.length === 0) continue;
    calls += 1;
    const input = buildChatInput({ question: q.question, sources: context.sources });
    inputTokens += estimateTokens(input.system + input.messages.map((m) => m.content).join(""));
  }
  const low = costUsd(model, { inputTokens, outputTokens: calls * 1000 });
  const high = costUsd(model, { inputTokens, outputTokens: calls * maxOutputTokens });
  return { calls, inputTokens, lowUsd: low, highUsd: high };
}

export async function runAnswerEval(
  queries: readonly EvalQuery[],
  labels: ReadonlyMap<string, string[][]>,
  deps: AnswerEvalDeps,
  chat: ChatProvider,
  onProgress?: (done: number, total: number) => void,
): Promise<AnswerReport> {
  const perQuestion: AnswerScore[] = [];
  for (const [i, q] of queries.entries()) {
    const qLabels = labels.get(q.id) ?? [];
    const relevant = new Set(qLabels.flat());
    const started = performance.now();
    const base = {
      id: q.id,
      answerable: q.relevant.length > 0,
      labels: qLabels.length,
    };
    try {
      const answered = await answerQuestion(deps.userId, { question: q.question }, deps);
      const scored = scoreCitations(
        answered.resolved.citations.map((c) => c.chunkId),
        qLabels,
      );
      const usage = answered.result?.usage ?? { inputTokens: 0, outputTokens: 0 };
      perQuestion.push({
        ...base,
        ...scored,
        modelCalled: Boolean(answered.result),
        insufficientEvidence: answered.insufficientEvidence,
        labelInContext: answered.context.sources.some((s) => relevant.has(s.chunkId)),
        droppedCitations: answered.resolved.dropped,
        model: answered.result?.model ?? null,
        usage,
        costUsd: answered.result && !isLocal(chat) ? costUsd(answered.result.model, usage) : 0,
        ms: performance.now() - started,
      });
    } catch (err) {
      if (!(err instanceof ChatError)) throw err;
      perQuestion.push({
        ...base,
        error: err.code,
        modelCalled: true,
        insufficientEvidence: false,
        labelInContext: false,
        cited: 0,
        citedRelevant: 0,
        labelsCited: 0,
        droppedCitations: 0,
        model: null,
        usage: { inputTokens: 0, outputTokens: 0 },
        // A failed paid call may still be billed; the provider doesn't report usage for it.
        costUsd: isLocal(chat) ? 0 : null,
        ms: performance.now() - started,
      });
    }
    onProgress?.(i + 1, queries.length);
  }
  return summarise(perQuestion, chat);
}

export function summarise(perQuestion: AnswerScore[], chat: ChatProvider): AnswerReport {
  const ok = perQuestion.filter((s) => !s.error);
  const answerable = ok.filter((s) => s.answerable);
  const unanswerable = ok.filter((s) => !s.answerable);
  const answered = answerable.filter((s) => !s.insufficientEvidence);
  const citedTotal = answered.reduce((n, s) => n + s.cited, 0);
  const sum = (f: (s: AnswerScore) => number) => perQuestion.reduce((n, s) => n + f(s), 0);
  const costs = perQuestion.map((s) => s.costUsd);
  const totalCost = costs.some((c) => c === null)
    ? null
    : costs.reduce<number>((n, c) => n + (c ?? 0), 0);
  const called = perQuestion.filter((s) => s.modelCalled && !s.error);
  return {
    generatedAt: new Date().toISOString(),
    chat: { provider: chat.name, model: chat.model },
    questions: {
      answerable: perQuestion.filter((s) => s.answerable).length,
      unanswerable: perQuestion.filter((s) => !s.answerable).length,
    },
    errors: perQuestion.length - ok.length,
    answerable: {
      answeredRate: answerable.length ? answered.length / answerable.length : Number.NaN,
      citationPrecision: citedTotal
        ? answered.reduce((n, s) => n + s.citedRelevant, 0) / citedTotal
        : Number.NaN,
      citationRecall: mean(answered.map((s) => s.labelsCited / s.labels)),
      labelInContextRate: mean(answerable.map((s) => (s.labelInContext ? 1 : 0))),
      answeredWithoutLabelledCitation: answered
        .filter((s) => s.citedRelevant === 0)
        .map((s) => s.id),
      falseInsufficient: answerable.filter((s) => s.insufficientEvidence).map((s) => s.id),
    },
    unanswerable: {
      insufficientRate: unanswerable.length
        ? unanswerable.filter((s) => s.insufficientEvidence).length / unanswerable.length
        : Number.NaN,
      answered: unanswerable.filter((s) => !s.insufficientEvidence).map((s) => s.id),
      withoutModelCall: unanswerable.filter((s) => !s.modelCalled).length,
    },
    usage: {
      inputTokens: sum((s) => s.usage.inputTokens),
      outputTokens: sum((s) => s.usage.outputTokens),
      totalCostUsd: totalCost,
      costPerQuestionUsd:
        totalCost === null || called.length === 0 ? null : totalCost / called.length,
      models: [...new Set(perQuestion.map((s) => s.model).filter((m): m is string => m !== null))],
    },
    latencyMs: {
      p50: percentile(
        perQuestion.map((s) => s.ms),
        50,
      ),
      p95: percentile(
        perQuestion.map((s) => s.ms),
        95,
      ),
    },
    perQuestion,
  };
}

export function formatAnswerReport(r: AnswerReport): string {
  const pct = (n: number) => (Number.isNaN(n) ? "n/a" : `${(n * 100).toFixed(1)}%`);
  const usd = (n: number | null) => (n === null ? "unknown" : `$${n.toFixed(4)}`);
  const a = r.answerable;
  const u = r.unanswerable;
  return [
    `Answer model: ${r.chat.provider} (${r.chat.model}); answered by: ${r.usage.models.join(", ") || "none"}`,
    `Questions: ${String(r.questions.answerable)} answerable, ${String(r.questions.unanswerable)} unanswerable; errors: ${String(r.errors)}`,
    ...(r.chat.provider === "test"
      ? [
          "NOTE: dry run with the test chat provider, which cites every source it is given and",
          "understands nothing. These numbers check the harness, not answer quality.",
        ]
      : []),
    "",
    "Answerable questions",
    `  Answered (not "insufficient evidence"):  ${pct(a.answeredRate)}`,
    `  Labelled passage in the context:        ${pct(a.labelInContextRate)}`,
    `  Citation precision vs labels (≥):       ${pct(a.citationPrecision)}`,
    `  Citation recall vs labels:              ${pct(a.citationRecall)}`,
    `  Wrongly reported insufficient:          ${a.falseInsufficient.join(", ") || "none"}`,
    `  Answered with no labelled citation:     ${a.answeredWithoutLabelledCitation.join(", ") || "none"}`,
    "Unanswerable questions",
    `  Correctly reported insufficient:        ${pct(u.insufficientRate)}`,
    `  Answered anyway:                        ${u.answered.join(", ") || "none"}`,
    `  Settled without a model call:           ${String(u.withoutModelCall)}`,
    "Usage",
    `  Tokens: ${String(r.usage.inputTokens)} in, ${String(r.usage.outputTokens)} out (output includes thinking)`,
    `  Cost at list prices: ${usd(r.usage.totalCostUsd)} total, ${usd(r.usage.costPerQuestionUsd)} per model call`,
    `  Time per question: p50 ${(r.latencyMs.p50 / 1000).toFixed(1)} s, p95 ${(r.latencyMs.p95 / 1000).toFixed(1)} s`,
  ].join("\n");
}
