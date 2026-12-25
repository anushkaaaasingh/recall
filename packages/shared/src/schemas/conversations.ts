import { z } from "zod";
import { objectIdSchema } from "./common";
import { LIST_LIMIT_MAX } from "./documents";

/** Week 5: conversations with the assistant (docs/PHASE5_PLAN.md, D34). */
export const CONVERSATION_TITLE_MAX_LENGTH = 120;
export const QUESTION_MAX_LENGTH = 2000;
/** Keeps a conversation, and the history sent with each question, bounded. */
export const MESSAGES_PER_CONVERSATION_MAX = 200;
export const CITATION_EXCERPT_MAX_LENGTH = 400;

export const MESSAGE_ROLES = ["user", "assistant"] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

/**
 * A source the answer relied on. Always resolved by the server from a chunk that was in the
 * answer's context; title, pages and excerpt are a snapshot, so a deleted document still shows
 * what was cited (and the passage link then reports it as unavailable).
 */
export const citationSchema = z.strictObject({
  /** 1-based number used for the `[n]` markers in the answer text. */
  index: z.number().int().positive(),
  chunkId: z.string(),
  documentId: z.string(),
  title: z.string(),
  pageStart: z.number().int().positive().optional(),
  pageEnd: z.number().int().positive().optional(),
  excerpt: z.string(),
});
export type Citation = z.infer<typeof citationSchema>;

export const messageSchema = z.strictObject({
  id: z.string(),
  role: z.enum(MESSAGE_ROLES),
  content: z.string(),
  citations: z.array(citationSchema),
  /** Assistant messages only: the library didn't hold enough evidence for a grounded answer. */
  insufficientEvidence: z.boolean().optional(),
  createdAt: z.string(),
});
export type Message = z.infer<typeof messageSchema>;

export const conversationSummarySchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  /** Set when every question in the conversation is about one document. */
  documentId: z.string().optional(),
  messageCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const conversationDetailSchema = z.strictObject({
  conversation: conversationSummarySchema,
  messages: z.array(messageSchema),
});
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;

/** `POST /ai/ask` (Task 5.4). Without `conversationId`, a new conversation is started. */
export const askRequestSchema = z.strictObject({
  conversationId: objectIdSchema.optional(),
  question: z
    .string()
    .trim()
    .min(1, "Enter a question.")
    .max(
      QUESTION_MAX_LENGTH,
      `Questions can be at most ${String(QUESTION_MAX_LENGTH)} characters.`,
    ),
  /** Ask about one item instead of the whole library. */
  documentId: objectIdSchema.optional(),
});
export type AskRequest = z.infer<typeof askRequestSchema>;

export const askResponseSchema = z.strictObject({
  conversation: conversationSummarySchema,
  question: messageSchema,
  answer: messageSchema,
});
export type AskResponse = z.infer<typeof askResponseSchema>;

export const listConversationsQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(LIST_LIMIT_MAX).default(20),
  documentId: objectIdSchema.optional(),
});
export type ListConversationsQuery = z.infer<typeof listConversationsQuerySchema>;

export const conversationTitleSchema = z
  .string({ error: "Title is required." })
  .trim()
  .min(1, "Title is required.")
  .max(
    CONVERSATION_TITLE_MAX_LENGTH,
    `Title must be at most ${String(CONVERSATION_TITLE_MAX_LENGTH)} characters.`,
  );

export const updateConversationSchema = z.strictObject({ title: conversationTitleSchema });
export type UpdateConversationInput = z.infer<typeof updateConversationSchema>;

/** A conversation's default title: the first question, shortened on a word boundary. */
export function titleFromQuestion(question: string): string {
  const flat = question.replace(/\s+/g, " ").trim();
  if (flat.length <= 60) return flat;
  const cut = flat.slice(0, 60);
  const space = cut.lastIndexOf(" ");
  return `${(space > 30 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
