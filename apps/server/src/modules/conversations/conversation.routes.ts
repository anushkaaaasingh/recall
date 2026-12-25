import {
  listConversationsQuerySchema,
  MESSAGES_PER_CONVERSATION_MAX,
  updateConversationSchema,
  type ConversationDetail,
  type ConversationSummary,
  type Paginated,
} from "@recall/shared";
import { Router } from "express";
import type { QueryFilter } from "mongoose";
import { AppError } from "../../lib/errors";
import { parseInput, sendSuccess } from "../../lib/http";
import { getAuth, requireAuth } from "../../middleware/requireAuth";
import {
  ConversationModel,
  MessageModel,
  toConversationSummary,
  toMessage,
  type ConversationRecord,
  type MessageRecord,
} from "./conversation.model";

const conversationNotFound = () => new AppError(404, "NOT_FOUND", "Conversation not found.");

/** Malformed, missing and other users' ids all give the same 404. */
export async function findOwnedConversation(
  userId: string,
  id: string,
): Promise<ConversationRecord> {
  if (!/^[a-f0-9]{24}$/i.test(id)) throw conversationNotFound();
  const conversation = await ConversationModel.findOne({
    _id: id,
    userId,
  }).lean<ConversationRecord>();
  if (!conversation) throw conversationNotFound();
  return conversation;
}

/** Messages in order, oldest first. Always filtered by the owner as well as the conversation. */
export function conversationMessages(userId: string, conversationId: string) {
  return MessageModel.find({ userId, conversationId })
    .sort({ createdAt: 1, _id: 1 })
    .limit(MESSAGES_PER_CONVERSATION_MAX)
    .lean<MessageRecord[]>();
}

export function conversationsRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get("/", async (req, res) => {
    const { userId } = getAuth(req);
    const query = parseInput(listConversationsQuerySchema, req.query);
    const filter: QueryFilter<ConversationRecord> = { userId };
    if (query.documentId) filter.documentId = query.documentId;
    const [items, total] = await Promise.all([
      ConversationModel.find(filter)
        .sort({ updatedAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean<ConversationRecord[]>(),
      ConversationModel.countDocuments(filter),
    ]);
    const body: Paginated<ConversationSummary> = {
      items: items.map(toConversationSummary),
      page: query.page,
      limit: query.limit,
      total,
    };
    sendSuccess(res, body);
  });

  router.get("/:id", async (req, res) => {
    const { userId } = getAuth(req);
    const conversation = await findOwnedConversation(userId, req.params.id);
    const messages = await conversationMessages(userId, conversation._id.toString());
    const body: ConversationDetail = {
      conversation: toConversationSummary(conversation),
      messages: messages.map(toMessage),
    };
    sendSuccess(res, body);
  });

  router.patch("/:id", async (req, res) => {
    const { userId } = getAuth(req);
    const existing = await findOwnedConversation(userId, req.params.id);
    const input = parseInput(updateConversationSchema, req.body);
    const updated = await ConversationModel.findOneAndUpdate(
      { _id: existing._id, userId },
      { $set: { title: input.title } },
      { returnDocument: "after" },
    ).lean<ConversationRecord>();
    if (!updated) throw conversationNotFound();
    sendSuccess(res, { conversation: toConversationSummary(updated) });
  });

  router.delete("/:id", async (req, res) => {
    const { userId } = getAuth(req);
    const conversation = await findOwnedConversation(userId, req.params.id);
    // Messages first: if this fails midway, the conversation still exists and the delete can be
    // retried; the reverse order could leave messages no one can reach.
    await MessageModel.deleteMany({ userId, conversationId: conversation._id });
    await ConversationModel.deleteOne({ _id: conversation._id, userId });
    res.status(204).end();
  });

  return router;
}
