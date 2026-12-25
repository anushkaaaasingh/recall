import type { Citation, ConversationSummary, Message } from "@recall/shared";
import { model, Schema, type InferSchemaType, type Types } from "mongoose";

const conversationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true, trim: true },
    /** Set when the conversation is scoped to one document. */
    documentId: { type: Schema.Types.ObjectId, ref: "Document" },
    /** Kept in step with the messages collection, so lists don't need a count per row. */
    messageCount: { type: Number, required: true, default: 0, min: 0 },
  },
  { timestamps: true },
);
conversationSchema.index({ userId: 1, updatedAt: -1, _id: -1 });
conversationSchema.index({ userId: 1, documentId: 1, updatedAt: -1 });

const citationSchema = new Schema(
  {
    index: { type: Number, required: true },
    chunkId: { type: Schema.Types.ObjectId, required: true },
    documentId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, required: true },
    pageStart: { type: Number },
    pageEnd: { type: Number },
    excerpt: { type: String, required: true },
  },
  { _id: false },
);

const messageSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: "Conversation", required: true },
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, required: true },
    citations: { type: [citationSchema], default: [] },
    insufficientEvidence: { type: Boolean },
    /** Assistant messages: which model answered and its token usage, for cost reporting (D36). */
    model: { type: String },
    usage: {
      type: new Schema(
        { inputTokens: { type: Number }, outputTokens: { type: Number } },
        { _id: false },
      ),
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
messageSchema.index({ userId: 1, conversationId: 1, createdAt: 1, _id: 1 });

export type ConversationRecord = InferSchemaType<typeof conversationSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};
export type MessageRecord = InferSchemaType<typeof messageSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};

export const ConversationModel = model("Conversation", conversationSchema);
export const MessageModel = model("Message", messageSchema);

export function toConversationSummary(conversation: ConversationRecord): ConversationSummary {
  return {
    id: conversation._id.toString(),
    title: conversation.title,
    ...(conversation.documentId ? { documentId: conversation.documentId.toString() } : {}),
    messageCount: conversation.messageCount,
    createdAt: conversation.createdAt.toISOString(),
    updatedAt: conversation.updatedAt.toISOString(),
  };
}

function toCitation(citation: MessageRecord["citations"][number]): Citation {
  return {
    index: citation.index,
    chunkId: citation.chunkId.toString(),
    documentId: citation.documentId.toString(),
    title: citation.title,
    ...(citation.pageStart != null ? { pageStart: citation.pageStart } : {}),
    ...(citation.pageEnd != null ? { pageEnd: citation.pageEnd } : {}),
    excerpt: citation.excerpt,
  };
}

export function toMessage(message: MessageRecord): Message {
  return {
    id: message._id.toString(),
    role: message.role,
    content: message.content,
    citations: message.citations.map(toCitation),
    ...(message.insufficientEvidence != null
      ? { insufficientEvidence: message.insufficientEvidence }
      : {}),
    createdAt: message.createdAt.toISOString(),
  };
}
