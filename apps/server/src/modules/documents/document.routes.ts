import {
  canRetryProcessing,
  createNoteSchema,
  createUrlDocumentSchema,
  listDocumentsQuerySchema,
  TITLE_MAX_LENGTH,
  updateDocumentSchema,
  uploadPdfFieldsSchema,
  type CreateDocumentResponse,
  type DocumentSummary,
  type Paginated,
} from "@recall/shared";
import { pipeline } from "node:stream/promises";
import { Router, type Request } from "express";
import type { Redis } from "ioredis";
import { trusted, type QueryFilter, type UpdateQuery } from "mongoose";
import type { Env } from "../../config/env";
import { AppError, validationError } from "../../lib/errors";
import { parseInput, sendSuccess } from "../../lib/http";
import { createRateLimiter } from "../../middleware/rateLimit";
import { getAuth, requireAuth } from "../../middleware/requireAuth";
import type { EnqueueIngestion } from "../../queue/ingestion";
import type { EnqueueStorageCleanup } from "../../queue/storageCleanup";
import { StorageNotFoundError, type StorageProvider } from "../../storage";
import { ChunkModel } from "../chunks/chunk.model";
import { applyCorpusDelta } from "../chunks/corpusStats";
import {
  DocumentModel,
  toDocumentDetail,
  toDocumentSummary,
  type DocumentRecord,
} from "./document.model";
import {
  assertOwnedCollections,
  duplicateUrlError,
  enqueueOrMarkFailed,
  escapeRegex,
  documentNotFound,
  findOwnedDocument,
  isDuplicateKeyError,
  titleFromFilename,
} from "./document.service";
import {
  fileTooLarge,
  MULTIPART_OVERHEAD_BYTES,
  PDF_CONTENT_TYPE,
  receivePdfUpload,
} from "./upload";

export type DocumentsEnv = Pick<Env, "MAX_UPLOAD_MB">;
export type DocumentsDeps = {
  storage: StorageProvider;
  enqueue: EnqueueIngestion;
  enqueueStorageCleanup: EnqueueStorageCleanup;
};

function created(res: Parameters<typeof sendSuccess>[0], doc: DocumentRecord): void {
  const body: CreateDocumentResponse = { document: toDocumentDetail(doc) };
  sendSuccess(res, body, 201);
}

function declaredLength(req: Request): number | undefined {
  const header = req.get("content-length");
  if (header === undefined || !/^\d+$/.test(header)) return undefined;
  return Number(header);
}

export function documentsRouter(env: DocumentsEnv, deps: DocumentsDeps, redis?: Redis): Router {
  const router = Router();
  const maxBytes = env.MAX_UPLOAD_MB * 1024 * 1024;

  // Authenticate before reading any body, so anonymous uploads never reach storage.
  router.use(requireAuth);

  router.post("/notes", async (req, res) => {
    const { userId } = getAuth(req);
    const input = parseInput(createNoteSchema, req.body);
    const collectionIds = await assertOwnedCollections(userId, input.collectionIds);
    const doc = await DocumentModel.create({
      userId,
      type: "note",
      title: input.title,
      noteText: input.text,
      tags: input.tags ?? [],
      collectionIds,
    });
    created(res, await enqueueOrMarkFailed(doc.toObject(), deps.enqueue, req.log));
  });

  router.post("/url", async (req, res) => {
    const { userId } = getAuth(req);
    const input = parseInput(createUrlDocumentSchema, req.body);
    const collectionIds = await assertOwnedCollections(userId, input.collectionIds);
    let doc;
    try {
      doc = await DocumentModel.create({
        userId,
        type: "url",
        sourceUrl: input.url,
        // Saved, not fetched: the Week 3 worker fetches it with SSRF protections.
        title: input.title ?? input.url.slice(0, TITLE_MAX_LENGTH),
        autoTitle: input.title === undefined,
        tags: input.tags ?? [],
        collectionIds,
      });
    } catch (err) {
      // D14: the unique index decides, so two concurrent saves can't both win.
      if (isDuplicateKeyError(err)) throw await duplicateUrlError(userId, input.url);
      throw err;
    }
    created(res, await enqueueOrMarkFailed(doc.toObject(), deps.enqueue, req.log));
  });

  router.post("/upload", async (req, res) => {
    const { userId } = getAuth(req);
    if (!req.is("multipart/form-data")) {
      throw validationError(undefined, "Send the PDF as multipart/form-data.");
    }
    const length = declaredLength(req);
    if (length !== undefined && length > maxBytes + MULTIPART_OVERHEAD_BYTES) {
      // Clearly too big: answer without reading it, and close the connection
      // so the client stops sending.
      res.set("Connection", "close");
      req.resume();
      throw fileTooLarge(maxBytes);
    }

    const upload = await receivePdfUpload(req, { storage: deps.storage, userId, maxBytes });
    let doc;
    try {
      const fields = parseInput(uploadPdfFieldsSchema, upload.fields);
      const collectionIds = await assertOwnedCollections(userId, fields.collectionIds);
      doc = await DocumentModel.create({
        userId,
        type: "pdf",
        title: fields.title ?? titleFromFilename(upload.filename, TITLE_MAX_LENGTH),
        autoTitle: fields.title === undefined,
        storageKey: upload.key,
        mimeType: PDF_CONTENT_TYPE,
        sizeBytes: upload.sizeBytes,
        tags: fields.tags ?? [],
        collectionIds,
      });
    } catch (err) {
      // No document points at the file, so remove it rather than leave an orphan.
      await deps.storage.delete(upload.key).catch((cleanupErr: unknown) => {
        req.log.error({ err: cleanupErr }, "Could not delete stored upload after a failure");
      });
      throw err;
    }
    created(res, await enqueueOrMarkFailed(doc.toObject(), deps.enqueue, req.log));
  });

  router.get("/", async (req, res) => {
    const { userId } = getAuth(req);
    const query = parseInput(listDocumentsQuerySchema, req.query);

    const filter: QueryFilter<DocumentRecord> = { userId };
    if (query.type) filter.type = query.type;
    if (query.status) filter.status = query.status;
    if (query.tag) filter.tags = query.tag;
    if (query.collectionId) filter.collectionIds = query.collectionId;
    if (query.q) {
      // Metadata only (title, description). Content search is /search, from Week 4.
      const pattern = trusted({ $regex: escapeRegex(query.q), $options: "i" });
      filter.$or = [{ title: pattern }, { description: pattern }];
    }

    const direction = query.sortOrder === "asc" ? 1 : -1;
    const [items, total] = await Promise.all([
      DocumentModel.find(filter)
        // _id breaks ties so pages never repeat or skip items.
        .sort({ [query.sortBy]: direction, _id: direction })
        .collation({ locale: "en", strength: 2 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean<DocumentRecord[]>(),
      DocumentModel.countDocuments(filter),
    ]);
    const body: Paginated<DocumentSummary> = {
      items: items.map(toDocumentSummary),
      page: query.page,
      limit: query.limit,
      total,
    };
    sendSuccess(res, body);
  });

  router.get("/:id", async (req, res) => {
    const { userId } = getAuth(req);
    const doc = await findOwnedDocument(userId, req.params.id, { withNoteText: true });
    sendSuccess(res, { document: toDocumentDetail(doc) });
  });

  router.patch("/:id", async (req, res) => {
    const { userId } = getAuth(req);
    const existing = await findOwnedDocument(userId, req.params.id, { withNoteText: true });
    const input = parseInput(updateDocumentSchema, req.body);

    if (input.noteText !== undefined && existing.type !== "note") {
      throw validationError({ noteText: ["Only notes have editable text."] });
    }

    const $set: Record<string, unknown> = {};
    const $unset: Record<string, ""> = {};
    if (input.title !== undefined) {
      $set.title = input.title;
      $set.autoTitle = false;
    }
    if (input.description === null) $unset.description = "";
    else if (input.description !== undefined) $set.description = input.description;
    if (input.tags !== undefined) $set.tags = input.tags;
    if (input.collectionIds !== undefined) {
      $set.collectionIds = await assertOwnedCollections(userId, input.collectionIds);
    }

    // New note text means new content: start a new version and process it again.
    const textChanged = input.noteText !== undefined && input.noteText !== existing.noteText;
    const update: UpdateQuery<DocumentRecord> = {};
    if (textChanged) {
      $set.noteText = input.noteText;
      $set.status = "queued";
      $unset.processingStage = "";
      $unset.processingError = "";
      $unset.processedAt = "";
      update.$inc = { activeVersion: 1 };
    }
    if (Object.keys($set).length > 0) update.$set = $set;
    if (Object.keys($unset).length > 0) update.$unset = $unset;

    const updated = await DocumentModel.findOneAndUpdate({ _id: existing._id, userId }, update, {
      returnDocument: "after",
      runValidators: true,
    })
      .select("+noteText")
      .lean<DocumentRecord>();
    if (!updated) throw documentNotFound(); // deleted concurrently

    // Chunks carry copies of tags and collections for search filters (gap 3).
    if (input.tags !== undefined || input.collectionIds !== undefined) {
      await ChunkModel.updateMany(
        { documentId: updated._id, userId },
        { $set: { tags: updated.tags, collectionIds: updated.collectionIds } },
      );
    }

    const result = textChanged
      ? await enqueueOrMarkFailed(updated, deps.enqueue, req.log)
      : updated;
    sendSuccess(res, { document: toDocumentDetail(result) });
  });

  // The original PDF, for reading formulas, tables and figures that text extraction loses.
  // Owner only (anything else is the same 404). Always sent as application/pdf with nosniff
  // (uploads were signature-checked as PDFs), so a browser shows it in its PDF viewer and never
  // as a page in Recall's origin. The app-wide CSP is dropped here: a sandbox or
  // object-src rule can stop the built-in PDF viewer from showing the file.
  router.get("/:id/file", async (req, res) => {
    const { userId } = getAuth(req);
    const doc = await findOwnedDocument(userId, req.params.id);
    const missing = () => new AppError(404, "NOT_FOUND", "This item has no original file.");
    if (doc.type !== "pdf" || !doc.storageKey) throw missing();
    // Defence in depth: the key must sit under this user's own prefix.
    if (!doc.storageKey.startsWith(`users/${userId}/`)) throw missing();
    let stream;
    try {
      stream = await deps.storage.getStream(doc.storageKey);
    } catch (err) {
      if (err instanceof StorageNotFoundError) throw missing();
      throw err;
    }
    const safeName =
      doc.title
        .replace(/[^\w .()-]+/g, "_")
        .slice(0, 100)
        .trim() || "document";
    res.status(200);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${safeName}.pdf"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.removeHeader("Content-Security-Policy");
    res.setHeader("Cache-Control", "private, no-store");
    if (doc.sizeBytes != null) res.setHeader("Content-Length", String(doc.sizeBytes));
    await pipeline(stream, res);
  });

  // The passage a search result points to (Task 4.5). Live chunks of the user's own document
  // only; anything else is the same 404, so ids of other users' chunks reveal nothing.
  router.get("/:id/chunks/:chunkId", async (req, res) => {
    const { userId } = getAuth(req);
    const doc = await findOwnedDocument(userId, req.params.id);
    const chunkId = req.params.chunkId;
    const missing = () => new AppError(404, "NOT_FOUND", "Passage not found.");
    if (!/^[a-f0-9]{24}$/i.test(chunkId)) throw missing();
    const chunk = await ChunkModel.findOne({
      _id: chunkId,
      documentId: doc._id,
      userId: doc.userId,
      live: true,
    })
      .select("documentId chunkIndex text pageStart pageEnd")
      .lean();
    if (!chunk) throw missing();
    sendSuccess(res, {
      chunk: {
        id: chunk._id.toString(),
        documentId: chunk.documentId.toString(),
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
        ...(chunk.pageStart != null ? { pageStart: chunk.pageStart } : {}),
        ...(chunk.pageEnd != null ? { pageEnd: chunk.pageEnd } : {}),
      },
    });
  });

  // Retry for failed items (Task 3.5). Each retry re-runs extraction and paid embedding calls,
  // so it is limited per user, not per IP.
  const reprocessLimiter = createRateLimiter({
    name: "reprocess",
    limit: 30,
    windowMinutes: 60,
    redis,
    perUser: true,
    message: "Too many retries. Please wait a while and try again.",
  });
  router.post("/:id/reprocess", reprocessLimiter, async (req, res) => {
    const { userId } = getAuth(req);
    const id = typeof req.params.id === "string" ? req.params.id : "";
    const existing = await findOwnedDocument(userId, id);
    if (existing.status !== "failed") {
      throw new AppError(409, "CONFLICT", "Only items that failed to process can be retried.");
    }
    if (!canRetryProcessing(existing)) {
      throw new AppError(
        409,
        "CONFLICT",
        "Retrying won't help with this item. Fix the problem described and add it again.",
      );
    }
    // Conditional on the state we checked, so two quick clicks start one new version.
    const updated = await DocumentModel.findOneAndUpdate(
      { _id: existing._id, userId, status: "failed", activeVersion: existing.activeVersion },
      {
        $set: { status: "queued" },
        $unset: { processingStage: "", processingError: "" },
        $inc: { activeVersion: 1 },
      },
      { returnDocument: "after" },
    )
      .select("+noteText")
      .lean<DocumentRecord>();
    if (!updated) {
      throw new AppError(409, "CONFLICT", "Only items that failed to process can be retried.");
    }
    sendSuccess(res, {
      document: toDocumentDetail(await enqueueOrMarkFailed(updated, deps.enqueue, req.log)),
    });
  });

  router.delete("/:id", async (req, res) => {
    const { userId } = getAuth(req);
    const existing = await findOwnedDocument(userId, req.params.id);

    const deleted = await DocumentModel.findOneAndDelete({
      _id: existing._id,
      userId,
    }).lean<DocumentRecord>();
    if (!deleted) throw documentNotFound(); // deleted concurrently

    // Derived data. Collection membership lives on the document, so it is already gone.
    await ChunkModel.deleteMany({ documentId: deleted._id, userId: deleted.userId });
    if (deleted.indexedVersion != null) {
      await applyCorpusDelta(deleted.userId, {
        chunkCount: -(deleted.chunkCount ?? 0),
        totalLength: -(deleted.indexedLength ?? 0),
      });
    }

    if (deleted.storageKey) {
      const cleanup = {
        userId,
        documentId: deleted._id.toString(),
        storageKey: deleted.storageKey,
      };
      try {
        await deps.enqueueStorageCleanup(cleanup);
      } catch (err) {
        // Queue unavailable: try once inline so the file isn't silently orphaned.
        req.log.warn(
          { err, documentId: cleanup.documentId },
          "Cleanup enqueue failed; deleting inline",
        );
        await deps.storage.delete(cleanup.storageKey).catch((deleteErr: unknown) => {
          req.log.error(
            { err: deleteErr, documentId: cleanup.documentId, storageKey: cleanup.storageKey },
            "Could not delete stored file; it is orphaned",
          );
        });
      }
    }
    res.status(204).end();
  });

  return router;
}
