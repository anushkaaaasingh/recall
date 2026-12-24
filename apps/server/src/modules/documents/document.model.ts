import {
  DOCUMENT_STATUSES,
  DOCUMENT_TYPES,
  type DocumentDetail,
  type DocumentSummary,
} from "@recall/shared";
import { model, Schema, type InferSchemaType, type Types } from "mongoose";

const processingErrorSchema = new Schema(
  {
    // Stable machine code (e.g. "QUEUE_UNAVAILABLE") and a safe, user-readable message.
    // Never raw parser, network or provider errors.
    code: { type: String, required: true },
    message: { type: String, required: true },
  },
  { _id: false },
);

const documentSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: DOCUMENT_TYPES, required: true },
    status: { type: String, enum: DOCUMENT_STATUSES, required: true, default: "queued" },
    title: { type: String, required: true, trim: true },
    /**
     * True when the server chose the title (a PDF's file name, or a URL) because
     * the user gave none. Extraction (Week 3) may then replace it with the real
     * title; a title the user typed is never overwritten.
     */
    autoTitle: { type: Boolean, required: true, default: false },
    description: { type: String },

    // Source, by type. Only server code sets these.
    sourceUrl: { type: String }, // url
    storageKey: { type: String }, // pdf: private object-storage key, never exposed
    mimeType: { type: String },
    sizeBytes: { type: Number },
    /** Note body. Excluded from queries by default so lists stay small. */
    noteText: { type: String, select: false },

    tags: { type: [String], default: [] },
    collectionIds: { type: [Schema.Types.ObjectId], ref: "Collection", default: [] },

    /**
     * Incremented whenever content changes and processing restarts. Chunks carry
     * the version they were built from; searches use only the active version, and
     * older versions are deleted after a successful swap (see PHASE1_PLAN gap 4).
     */
    activeVersion: { type: Number, required: true, default: 0, min: 0 },
    /**
     * The version whose chunks are live (searchable). Set by the worker in the same
     * conditional update that marks the document ready; absent until first success.
     */
    indexedVersion: { type: Number, min: 0 },
    pageCount: { type: Number },
    chunkCount: { type: Number, min: 0 },
    /** Sum of the live chunks' token lengths, for maintaining BM25 corpus stats on change. */
    indexedLength: { type: Number, min: 0 },
    embeddingModel: { type: String },
    /** url: the page's canonical URL, if it declared one (may differ from sourceUrl). */
    canonicalUrl: { type: String },
    processingStage: { type: String },
    processingError: { type: processingErrorSchema, required: false },
    processedAt: { type: Date },
  },
  { timestamps: true },
);

// Every query is scoped by userId first (tenant isolation), so it leads every index.
documentSchema.index({ userId: 1, createdAt: -1 });
documentSchema.index({ userId: 1, updatedAt: -1 });
documentSchema.index({ userId: 1, type: 1, status: 1 });
documentSchema.index({ userId: 1, tags: 1 });
documentSchema.index({ userId: 1, collectionIds: 1 });
// Case-insensitive title sort uses this collation in queries too.
documentSchema.index({ userId: 1, title: 1 }, { collation: { locale: "en", strength: 2 } });
// D14: one saved copy of a URL per user. Enforced by the database, so it holds under races.
documentSchema.index(
  { userId: 1, sourceUrl: 1 },
  { unique: true, partialFilterExpression: { type: "url" } },
);

export type DocumentRecord = InferSchemaType<typeof documentSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const DocumentModel = model("Document", documentSchema);

/** Allow-list mapping: storageKey, userId and activeVersion never leave the server. */
export function toDocumentSummary(doc: DocumentRecord): DocumentSummary {
  return {
    id: doc._id.toString(),
    type: doc.type,
    status: doc.status,
    title: doc.title,
    ...(doc.description ? { description: doc.description } : {}),
    ...(doc.sourceUrl ? { sourceUrl: doc.sourceUrl } : {}),
    ...(doc.mimeType ? { mimeType: doc.mimeType } : {}),
    ...(doc.sizeBytes != null ? { sizeBytes: doc.sizeBytes } : {}),
    ...(doc.pageCount != null ? { pageCount: doc.pageCount } : {}),
    ...(doc.chunkCount != null ? { chunkCount: doc.chunkCount } : {}),
    ...(doc.canonicalUrl ? { canonicalUrl: doc.canonicalUrl } : {}),
    tags: [...doc.tags],
    collectionIds: doc.collectionIds.map((id) => id.toString()),
    ...(doc.processingStage ? { processingStage: doc.processingStage } : {}),
    ...(doc.processingError
      ? {
          processingError: { code: doc.processingError.code, message: doc.processingError.message },
        }
      : {}),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    ...(doc.processedAt ? { processedAt: doc.processedAt.toISOString() } : {}),
  };
}

export function toDocumentDetail(doc: DocumentRecord): DocumentDetail {
  return {
    ...toDocumentSummary(doc),
    ...(doc.type === "note" && doc.noteText != null ? { noteText: doc.noteText } : {}),
  };
}
