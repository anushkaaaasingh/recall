import type { Logger } from "pino";
import { mongo, trusted, Types } from "mongoose";
import { AppError, validationError } from "../../lib/errors";
import type { EnqueueIngestion } from "../../queue/ingestion";
import { CollectionModel } from "../collections/collection.model";
import { DocumentModel, type DocumentRecord } from "./document.model";

export const QUEUE_UNAVAILABLE = {
  code: "QUEUE_UNAVAILABLE",
  message: "We couldn't queue this item for processing. Please try again later.",
} as const;

export function isDuplicateKeyError(err: unknown): boolean {
  return err instanceof mongo.MongoServerError && err.code === 11000;
}

/**
 * Every collection id must belong to the same user. A foreign id is reported
 * exactly like a missing one, so the response never reveals other users' data.
 */
export async function assertOwnedCollections(
  userId: string,
  collectionIds: readonly string[] | undefined,
): Promise<Types.ObjectId[]> {
  if (!collectionIds || collectionIds.length === 0) return [];
  // `trusted`: our own operator on validated ids, exempt from sanitizeFilter.
  const owned = await CollectionModel.countDocuments({
    _id: trusted({ $in: collectionIds }),
    userId,
  });
  if (owned !== collectionIds.length) {
    throw validationError({ collectionIds: ["One or more collections don't exist."] });
  }
  return collectionIds.map((id) => new Types.ObjectId(id));
}

/**
 * Queues processing for a freshly created document. If the queue can't take
 * the job, the document is marked failed with QUEUE_UNAVAILABLE instead of
 * sitting in "queued" forever, and the caller still gets the saved document.
 */
export async function enqueueOrMarkFailed(
  doc: DocumentRecord,
  enqueue: EnqueueIngestion,
  logger: Logger,
): Promise<DocumentRecord> {
  try {
    await enqueue({
      documentId: doc._id.toString(),
      userId: doc.userId.toString(),
      version: doc.activeVersion,
    });
    return doc;
  } catch (err) {
    logger.error({ err, documentId: doc._id.toString() }, "Could not enqueue ingestion job");
    const failed = await DocumentModel.findOneAndUpdate(
      // Conditional, so a worker that somehow already started isn't overwritten.
      { _id: doc._id, userId: doc.userId, activeVersion: doc.activeVersion, status: "queued" },
      { $set: { status: "failed", processingError: QUEUE_UNAVAILABLE } },
      { returnDocument: "after" },
    )
      .select("+noteText")
      .lean<DocumentRecord>();
    return failed ?? doc;
  }
}

/** Finds the user's existing copy of a URL, for the D14 duplicate response. */
export async function duplicateUrlError(userId: string, sourceUrl: string): Promise<AppError> {
  const existing = await DocumentModel.findOne({ userId, type: "url", sourceUrl })
    .select("_id")
    .lean();
  return new AppError(
    409,
    "CONFLICT",
    "You've already saved this URL.",
    undefined,
    existing ? { existingDocumentId: existing._id.toString() } : undefined,
  );
}

/** "Quarterly report.PDF" → "Quarterly report". Falls back when nothing usable is left. */
export function titleFromFilename(filename: string, maxLength: number): string {
  const title = filename
    .replace(/\.pdf$/i, "")
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
  return title === "" ? "Untitled PDF" : title;
}

/** Week 3 adds the Chunk model; until then this is the collection it will use. */
export const CHUNKS_COLLECTION = "chunks";

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Looks up a document by id for its owner. Malformed, missing and foreign ids all give 404. */
export async function findOwnedDocument(
  userId: string,
  id: string,
  { withNoteText = false } = {},
): Promise<DocumentRecord> {
  if (!Types.ObjectId.isValid(id) || !/^[a-f0-9]{24}$/i.test(id)) throw documentNotFound();
  const query = DocumentModel.findOne({ _id: id, userId });
  if (withNoteText) query.select("+noteText");
  const doc = await query.lean<DocumentRecord>();
  if (!doc) throw documentNotFound();
  return doc;
}

export const documentNotFound = () => new AppError(404, "NOT_FOUND", "Document not found.");
