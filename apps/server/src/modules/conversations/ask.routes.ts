import {
  askRequestSchema,
  MESSAGES_PER_CONVERSATION_MAX,
  titleFromQuestion,
  type AskResponse,
} from "@recall/shared";
import { Router } from "express";
import type { Redis } from "ioredis";
import { trusted, Types } from "mongoose";
import { answerQuestion, NO_EVIDENCE_ANSWER, type AnsweredQuestion } from "../../ai/answer";
import { ChatError, type ChatProvider, type ChatTurn } from "../../ai/chat";
import { HISTORY_TURNS } from "../../ai/prompt";
import { AppError } from "../../lib/errors";
import { parseInput, sendSuccess } from "../../lib/http";
import { createRateLimiter } from "../../middleware/rateLimit";
import { getAuth, requireAuth } from "../../middleware/requireAuth";
import type { SemanticSearch } from "../../search/semantic";
import { SearchUnavailableError } from "../../search/service";
import { findOwnedDocument } from "../documents/document.service";
import {
  ConversationModel,
  MessageModel,
  toConversationSummary,
  toMessage,
  type ConversationRecord,
  type MessageRecord,
} from "./conversation.model";
import { findOwnedConversation } from "./conversation.routes";

export type AskDeps = {
  chat: ChatProvider;
  semantic: SemanticSearch;
  /** D41: questions per user per 24 hours. */
  dailyLimit?: number;
  /** Passage tokens per question (CHAT_CONTEXT_TOKENS). */
  contextTokens?: number;
};

export const DEFAULT_ASK_DAILY_LIMIT = 100;

/** Re-exported for existing importers; defined with the shared answer logic. */
export { NO_EVIDENCE_ANSWER };

const conversationFull = () =>
  new AppError(
    409,
    "CONFLICT",
    "This conversation has reached its message limit. Start a new conversation to keep asking.",
  );

function toAppError(err: ChatError): AppError {
  const code = err.status === 422 ? "ANSWER_REFUSED" : "SERVICE_UNAVAILABLE";
  return new AppError(err.status, code, err.userMessage, undefined, { reason: err.code });
}

/** The last turns, oldest first, for follow-up questions (D32). Never citable. */
async function recentTurns(userId: string, conversationId: Types.ObjectId): Promise<ChatTurn[]> {
  const recent = await MessageModel.find({ userId, conversationId })
    .sort({ createdAt: -1, _id: -1 })
    .limit(HISTORY_TURNS)
    .select("role content")
    .lean<Pick<MessageRecord, "role" | "content">[]>();
  return recent.reverse().map((m) => ({ role: m.role, content: m.content }));
}

export function askRouter(deps: AskDeps, redis?: Redis): Router {
  const router = Router();
  router.use(requireAuth);
  // Every question can make a paid model call (D36).
  const limiter = createRateLimiter({
    name: "ask",
    limit: 20,
    windowMinutes: 1,
    redis,
    perUser: true,
    message: "Too many questions. Please wait a minute and try again.",
  });
  // D41: a cost cap. The window starts with the first question and lasts 24 hours.
  const dailyLimit = deps.dailyLimit ?? DEFAULT_ASK_DAILY_LIMIT;
  const daily = createRateLimiter({
    name: "ask-daily",
    limit: dailyLimit,
    windowMinutes: 24 * 60,
    redis,
    perUser: true,
    message: `You've reached the limit of ${String(dailyLimit)} questions in 24 hours. Please try again tomorrow.`,
  });

  router.post("/", limiter, daily, async (req, res) => {
    const { userId } = getAuth(req);
    const input = parseInput(askRequestSchema, req.body);
    const started = Date.now();

    // Ownership first: other users' ids get the same 404 as missing ones.
    const existing = input.conversationId
      ? await findOwnedConversation(userId, input.conversationId)
      : undefined;
    if (existing && existing.messageCount + 2 > MESSAGES_PER_CONVERSATION_MAX) {
      throw conversationFull();
    }
    const documentId = input.documentId ?? existing?.documentId?.toString();
    if (documentId) await findOwnedDocument(userId, documentId);

    const history = existing ? await recentTurns(userId, existing._id) : [];

    let answered: AnsweredQuestion;
    try {
      answered = await answerQuestion(
        new Types.ObjectId(userId),
        { question: input.question, documentId, history },
        {
          chat: deps.chat,
          semantic: deps.semantic,
          logger: req.log,
          contextTokens: deps.contextTokens,
        },
      );
    } catch (err) {
      if (err instanceof SearchUnavailableError) {
        throw new AppError(503, "SERVICE_UNAVAILABLE", err.userMessage);
      }
      // Nothing has been saved yet, so a retry doesn't leave a duplicate question behind.
      if (err instanceof ChatError) {
        req.log.warn({ event: "ask.failed", reason: err.code }, "Answering failed");
        throw toAppError(err);
      }
      throw err;
    }
    const { context, result, resolved, content, insufficientEvidence } = answered;

    // Reserve two message slots atomically, so concurrent questions can't pass the cap.
    let conversation: ConversationRecord | null;
    if (existing) {
      conversation = await ConversationModel.findOneAndUpdate(
        {
          _id: existing._id,
          userId,
          messageCount: trusted({ $lte: MESSAGES_PER_CONVERSATION_MAX - 2 }),
        },
        {
          $inc: { messageCount: 2 },
          // The conversation stays scoped to one item only while every question is.
          ...(existing.documentId && existing.documentId.toString() !== documentId
            ? { $unset: { documentId: 1 } }
            : {}),
        },
        { returnDocument: "after" },
      ).lean<ConversationRecord>();
      if (!conversation) throw conversationFull();
    } else {
      const created = await ConversationModel.create({
        userId,
        title: titleFromQuestion(input.question),
        ...(documentId ? { documentId } : {}),
        messageCount: 2,
      });
      conversation = created.toObject<ConversationRecord>();
    }

    const [question] = await MessageModel.create([
      { userId, conversationId: conversation._id, role: "user", content: input.question },
    ]);
    const [answer] = await MessageModel.create([
      {
        userId,
        conversationId: conversation._id,
        role: "assistant",
        content,
        citations: resolved.citations,
        insufficientEvidence,
        ...(result ? { model: result.model, usage: result.usage } : {}),
      },
    ]);
    if (!question || !answer) throw new Error("Message insert returned nothing");

    // Counts and timings only: never the question, passages or answer (D36).
    req.log.info(
      {
        event: "ask",
        conversationId: conversation._id.toString(),
        scoped: Boolean(documentId),
        retrieved: context.retrieved,
        sources: context.sources.length,
        citations: resolved.citations.length,
        droppedCitations: resolved.dropped,
        insufficientEvidence,
        modelCalled: Boolean(result),
        ...(result ? { model: result.model, usage: result.usage } : {}),
        ...(context.degradedReason ? { degraded: context.degradedReason } : {}),
        timingsMs: { search: context.timingsMs.search, total: Date.now() - started },
      },
      "Question answered",
    );

    const body: AskResponse = {
      conversation: toConversationSummary(conversation),
      question: toMessage(question.toObject<MessageRecord>()),
      answer: toMessage(answer.toObject<MessageRecord>()),
    };
    sendSuccess(res, body, existing ? 200 : 201);
  });

  return router;
}
