import {
  createNoteSchema,
  createUrlDocumentSchema,
  TITLE_MAX_LENGTH,
  uploadPdfFieldsSchema,
  type CreateDocumentResponse,
} from "@recall/shared";
import { Router, type Request } from "express";
import type { Env } from "../../config/env";
import { validationError } from "../../lib/errors";
import { parseInput, sendSuccess } from "../../lib/http";
import { getAuth, requireAuth } from "../../middleware/requireAuth";
import type { EnqueueIngestion } from "../../queue/ingestion";
import type { StorageProvider } from "../../storage";
import { DocumentModel, toDocumentDetail, type DocumentRecord } from "./document.model";
import {
  assertOwnedCollections,
  duplicateUrlError,
  enqueueOrMarkFailed,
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
export type DocumentsDeps = { storage: StorageProvider; enqueue: EnqueueIngestion };

function created(res: Parameters<typeof sendSuccess>[0], doc: DocumentRecord): void {
  const body: CreateDocumentResponse = { document: toDocumentDetail(doc) };
  sendSuccess(res, body, 201);
}

function declaredLength(req: Request): number | undefined {
  const header = req.get("content-length");
  if (header === undefined || !/^\d+$/.test(header)) return undefined;
  return Number(header);
}

export function documentsRouter(env: DocumentsEnv, deps: DocumentsDeps): Router {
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

  return router;
}
