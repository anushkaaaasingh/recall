/**
 * Answering one question from the user's library (Task 5.4): retrieve, call the model only when
 * there is evidence, and validate its citations. Shared by POST /api/ai/ask and the answer
 * evaluation (Task 6.3), so both measure and run the same logic. Nothing here is persisted.
 */
import { normalizeAnswerText } from "@recall/shared";
import type { Types } from "mongoose";
import type { Logger } from "pino";
import type { SemanticSearch } from "../search/semantic";
import type { ChatProvider, ChatResult, ChatTurn } from "./chat";
import { resolveCitations, type ResolvedAnswer } from "./citations";
import { retrieveContext, type RetrievedContext } from "./context";
import { buildChatInput } from "./prompt";

/** Shown when retrieval finds nothing, so no model is called (D35). */
export const NO_EVIDENCE_ANSWER =
  "I couldn't find anything in your library about this, so I can't answer it from your sources. " +
  "Try different words, or add material on this topic first.";

export type AnswerDeps = {
  chat: ChatProvider;
  semantic: SemanticSearch;
  logger: Logger;
  /** Passage tokens per question (CHAT_CONTEXT_TOKENS); smaller is faster on local models. */
  contextTokens?: number | undefined;
};

export type AnsweredQuestion = {
  context: RetrievedContext;
  /** The model's raw result; undefined when there was no evidence and no model was called. */
  result: ChatResult | undefined;
  resolved: ResolvedAnswer;
  /** The text to show, never empty. */
  content: string;
  insufficientEvidence: boolean;
};

/**
 * Throws `SearchUnavailableError` when retrieval can't run and `ChatError` when the model call
 * fails; callers map those to their own responses.
 */
export async function answerQuestion(
  userId: Types.ObjectId,
  input: { question: string; documentId?: string | undefined; history?: readonly ChatTurn[] },
  deps: AnswerDeps,
): Promise<AnsweredQuestion> {
  const context = await retrieveContext(
    userId,
    {
      question: input.question,
      documentId: input.documentId,
      ...(deps.contextTokens ? { budget: deps.contextTokens } : {}),
    },
    { semantic: deps.semantic, logger: deps.logger },
  );
  // No evidence: say so without calling the model (D35).
  const result =
    context.sources.length > 0
      ? await deps.chat.generateAnswer(
          buildChatInput({
            question: input.question,
            sources: context.sources,
            history: input.history ?? [],
          }),
        )
      : undefined;
  const resolved = result
    ? resolveCitations(normalizeAnswerText(result.answer), result.citationIds, context.sources)
    : { content: NO_EVIDENCE_ANSWER, citations: [], dropped: 0 };
  // The model saying "insufficient" wins; so does an answer that cites nothing it was given.
  const insufficientEvidence =
    !result || result.insufficientEvidence || resolved.citations.length === 0;
  return {
    context,
    result,
    resolved,
    content: resolved.content || NO_EVIDENCE_ANSWER,
    insufficientEvidence,
  };
}
