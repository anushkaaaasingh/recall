import { DOCUMENT_TYPES } from "@recall/shared";
import { model, Schema, type InferSchemaType, type Types } from "mongoose";

/**
 * A searchable piece of a document's extracted text. Written only by the worker.
 *
 * Versioning (PHASE1_PLAN gap 4): every chunk carries the `ingestVersion` it was built from.
 * Only chunks whose version equals the document's `indexedVersion` are live; other versions are
 * either still being written or about to be deleted, and searches must ignore them. `live`
 * (D24) records that on the chunk itself, because `$vectorSearch` filters can't join to the
 * document. The worker sets it right after the swap.
 *
 * `type`, `tags` and `collectionIds` are copies from the document so searches can filter on the
 * chunk itself (PHASE1_PLAN gap 3). They are written with the chunk; Task 3.6 keeps them in sync
 * with later edits.
 */
const termSchema = new Schema(
  { t: { type: String, required: true }, f: { type: Number, required: true } },
  { _id: false },
);

const chunkSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    documentId: { type: Schema.Types.ObjectId, ref: "Document", required: true },
    ingestVersion: { type: Number, required: true, min: 0 },
    /** True only for the document's indexed version (D24). Every search filters on it. */
    live: { type: Boolean, required: true, default: false },
    chunkIndex: { type: Number, required: true, min: 0 },
    text: { type: String, required: true },
    /** Offsets into the document's cleaned text: text === cleaned.slice(startOffset, endOffset). */
    startOffset: { type: Number, required: true, min: 0 },
    endOffset: { type: Number, required: true, min: 0 },
    /** 1-based pages, PDFs only. */
    pageStart: { type: Number },
    pageEnd: { type: Number },
    embedding: { type: [Number], required: true },
    embeddingModel: { type: String, required: true },
    /** BM25 (D21): distinct terms with frequencies, and the token count of the chunk. */
    terms: { type: [termSchema], default: [] },
    length: { type: Number, required: true, min: 0 },
    type: { type: String, enum: DOCUMENT_TYPES, required: true },
    tags: { type: [String], default: [] },
    collectionIds: { type: [Schema.Types.ObjectId], ref: "Collection", default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// One chunk per position per version: re-runs can't duplicate, and versions never collide.
chunkSchema.index({ documentId: 1, ingestVersion: 1, chunkIndex: 1 }, { unique: true });
// Tenant-scoped lookups and deletes.
chunkSchema.index({ userId: 1, documentId: 1 });
// BM25 candidate and document-frequency lookups: this user's live chunks containing a term.
chunkSchema.index({ userId: 1, live: 1, "terms.t": 1 });

export type ChunkRecord = InferSchemaType<typeof chunkSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};

export const ChunkModel = model("Chunk", chunkSchema);
