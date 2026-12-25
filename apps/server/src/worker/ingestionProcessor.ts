import type { ProcessingStage } from "@recall/shared";
import { UnrecoverableError, type Job } from "bullmq";
import { trusted } from "mongoose";
import type { Logger } from "pino";
import { EmbeddingError, type EmbeddingProvider } from "../ai/embeddings";
import { IngestionError } from "../ingestion/errors";
import {
  DEFAULT_EXTRACTION_LIMITS,
  extractNote,
  extractPdf,
  extractUrl,
  type ExtractedContent,
  type ExtractionLimits,
} from "../ingestion/extractors";
import type { FetchOptions } from "../ingestion/url/fetchUrl";
import {
  chunkText,
  DEFAULT_CHUNK_OPTIONS,
  termFrequencies,
  tokenize,
  type ChunkOptions,
} from "../ingestion/text";
import { readToBuffer } from "../lib/streams";
import { ChunkModel } from "../modules/chunks/chunk.model";
import { applyCorpusDelta } from "../modules/chunks/corpusStats";
import { DocumentModel, type DocumentRecord } from "../modules/documents/document.model";
import { ingestionJobSchema, type IngestionJobData } from "../queue/ingestion";
import type { StorageProvider } from "../storage/storage";

/** Uploads are capped far lower by MAX_UPLOAD_MB (max 100); this guards the worker's memory. */
const MAX_STORED_FILE_BYTES = 100 * 1024 * 1024;
const CHUNK_INSERT_BATCH = 500;

export const PROCESSING_FAILED = {
  code: "PROCESSING_FAILED",
  message: "Something went wrong while processing this item. Try again later.",
} as const;

export type IngestionResult =
  | { outcome: "ready"; chunkCount: number }
  | { outcome: "skipped"; reason: "not-found" | "stale-version" | "not-processable" };

export interface IngestionProcessorDeps {
  logger: Logger;
  storage: StorageProvider;
  embeddings: EmbeddingProvider;
  chunkOptions?: ChunkOptions;
  limits?: ExtractionLimits;
  /** Tests and the evaluation only: lets URL fetches reach a local server. */
  fetchOptions?: Partial<FetchOptions>;
}

type ProcessorJob = Pick<Job<IngestionJobData>, "id" | "data" | "attemptsMade"> & {
  opts: Pick<Job["opts"], "attempts">;
};

/** Thrown internally when a newer version or a delete overtook this job. Never a failure. */
class StaleJobError extends Error {
  constructor() {
    super("Document changed or was deleted while processing");
    this.name = "StaleJobError";
  }
}

/** Maps any error to a stable, user-safe reason and whether retrying could help. */
function describeFailure(err: unknown): { code: string; message: string; retryable: boolean } {
  if (err instanceof IngestionError)
    return { code: err.code, message: err.userMessage, retryable: !err.permanent };
  if (err instanceof EmbeddingError)
    return { code: err.code, message: err.userMessage, retryable: err.retryable };
  // Unknown errors (a bug, MongoDB or storage briefly down): retry, then fail generically.
  return { ...PROCESSING_FAILED, retryable: true };
}

/**
 * Turns a queued document into searchable chunks:
 * extract → chunk → embed → write chunks for this version → swap → delete other versions.
 *
 * Safety properties:
 * - Ownership is part of every query; a job can't read or write another user's data.
 * - Every document write is conditional on `activeVersion === version`, so a newer edit or a
 *   delete always wins; the overtaken job deletes the chunks it wrote and stops.
 * - Re-running a job (BullMQ retry, or a crashed worker's stalled job) first deletes chunks of
 *   its own version, so chunks are never duplicated.
 * - Searches only use chunks whose version equals the document's `indexedVersion`, which is set
 *   in the same update that marks it ready, so half-written versions are never visible.
 */
export function createIngestionProcessor(deps: IngestionProcessorDeps) {
  const { logger, storage, embeddings } = deps;
  const chunkOptions = deps.chunkOptions ?? DEFAULT_CHUNK_OPTIONS;
  const limits = deps.limits ?? DEFAULT_EXTRACTION_LIMITS;

  return async (job: ProcessorJob): Promise<IngestionResult> => {
    const parsed = ingestionJobSchema.safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError("Invalid ingestion job payload");
    const { documentId, userId, version } = parsed.data;
    const log = logger.child({ jobId: job.id, documentId, version });
    const current = { _id: documentId, userId, activeVersion: version };

    const doc = await DocumentModel.findOne({ _id: documentId, userId })
      .select("+noteText")
      .lean<DocumentRecord>();
    if (!doc) {
      log.warn("Document not found for its owner (deleted or mismatched); skipping");
      return { outcome: "skipped", reason: "not-found" };
    }
    if (doc.activeVersion !== version) {
      log.info({ activeVersion: doc.activeVersion }, "Stale job version; skipping");
      return { outcome: "skipped", reason: "stale-version" };
    }
    // "processing" is allowed so a retried or stalled job can resume its own version.
    if (doc.status !== "queued" && doc.status !== "processing") {
      return { outcome: "skipped", reason: "not-processable" };
    }

    const setStage = async (stage: ProcessingStage) => {
      const res = await DocumentModel.updateOne(current, {
        $set: { status: "processing", processingStage: stage },
        $unset: { processingError: "" },
      });
      if (res.matchedCount === 0) throw new StaleJobError();
      log.debug({ stage }, "Stage");
    };
    const deleteOwnChunks = () =>
      ChunkModel.deleteMany({ documentId, userId, ingestVersion: version });

    try {
      await setStage("extracting");
      const extracted = await extract(doc);

      await setStage("chunking");
      const pieces = chunkText(
        extracted.pageStarts
          ? { text: extracted.text, pageStarts: extracted.pageStarts }
          : { text: extracted.text },
        chunkOptions,
      );

      await setStage("embedding");
      const vectors = await embeddings.embedDocuments(pieces.map((p) => p.text));
      if (vectors.length !== pieces.length) throw new EmbeddingError("EMBEDDING_BAD_RESPONSE");

      await setStage("indexing");
      await deleteOwnChunks(); // leftovers from an earlier attempt of this same version
      const rows = pieces.map((piece, i) => {
        const { terms, length } = termFrequencies(tokenize(piece.text));
        return {
          userId,
          documentId,
          ingestVersion: version,
          chunkIndex: piece.index,
          text: piece.text,
          startOffset: piece.startOffset,
          endOffset: piece.endOffset,
          ...(piece.pageStart !== undefined
            ? { pageStart: piece.pageStart, pageEnd: piece.pageEnd }
            : {}),
          embedding: vectors[i],
          embeddingModel: embeddings.model,
          terms,
          length,
          type: doc.type,
          tags: doc.tags,
          collectionIds: doc.collectionIds,
        };
      });
      for (let i = 0; i < rows.length; i += CHUNK_INSERT_BATCH) {
        // Not `lean`: lean inserts skip casting, which would store the ids as strings.
        await ChunkModel.insertMany(rows.slice(i, i + CHUNK_INSERT_BATCH), { ordered: true });
      }

      // The swap: one conditional update makes this version live. "before" gives the previous
      // live version's size, so the BM25 corpus stats can be adjusted by the difference.
      const totalLength = rows.reduce((sum, row) => sum + row.length, 0);
      const previous = await DocumentModel.findOneAndUpdate(
        current,
        {
          $set: {
            status: "ready",
            indexedVersion: version,
            chunkCount: rows.length,
            indexedLength: totalLength,
            embeddingModel: embeddings.model,
            processedAt: new Date(),
            ...(extracted.pageCount !== undefined ? { pageCount: extracted.pageCount } : {}),
            ...(extracted.canonicalUrl ? { canonicalUrl: extracted.canonicalUrl } : {}),
          },
          $unset: { processingStage: "", processingError: "" },
        },
        { returnDocument: "before" },
      ).lean<DocumentRecord>();
      if (!previous) throw new StaleJobError();

      const hadLive = previous.indexedVersion != null;
      await applyCorpusDelta(userId, {
        chunkCount: rows.length - (hadLive ? (previous.chunkCount ?? 0) : 0),
        totalLength: totalLength - (hadLive ? (previous.indexedLength ?? 0) : 0),
      });
      // Hand over search visibility (D24): retire the old version first, so the two are never
      // live together (a document would show twice). If this step fails, the job is retried,
      // and the swap above simply succeeds again for the same version.
      await ChunkModel.updateMany(
        { documentId, userId, ingestVersion: trusted({ $ne: version }), live: true },
        { $set: { live: false } },
      );
      // Tags or collections may have been edited while this version was built.
      await ChunkModel.updateMany(
        { documentId, userId, ingestVersion: version },
        { $set: { live: true, tags: previous.tags, collectionIds: previous.collectionIds } },
      );

      // A title found in the source replaces one the server chose, never one the user typed.
      if (extracted.title) {
        await DocumentModel.updateOne(
          { ...current, autoTitle: true },
          { $set: { title: extracted.title } },
        );
      }
      // Older versions are no longer searchable; remove them. Safe to repeat if this fails.
      await ChunkModel.deleteMany({ documentId, userId, ingestVersion: trusted({ $ne: version }) });

      log.info({ chunkCount: rows.length, model: embeddings.model }, "Document ready");
      return { outcome: "ready", chunkCount: rows.length };
    } catch (err) {
      if (err instanceof StaleJobError) {
        await deleteOwnChunks();
        log.info("Document changed or was deleted during processing; discarded this version");
        return { outcome: "skipped", reason: "stale-version" };
      }

      const failure = describeFailure(err);
      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      // `err` may carry provider or parser details: it goes to logs only.
      log.warn(
        { err, code: failure.code, retryable: failure.retryable, attempt: job.attemptsMade + 1 },
        "Processing failed",
      );

      if (failure.retryable && !lastAttempt) {
        await setStage("extracting").catch(() => undefined); // still processing; next attempt restarts
        throw err; // BullMQ retries with backoff
      }

      await deleteOwnChunks();
      await DocumentModel.updateOne(current, {
        $set: {
          status: "failed",
          processingError: { code: failure.code, message: failure.message },
        },
        $unset: { processingStage: "" },
      });
      throw new UnrecoverableError(`${failure.code}: processing failed permanently`);
    }
  };

  async function extract(
    doc: DocumentRecord,
  ): Promise<ExtractedContent & { canonicalUrl?: string }> {
    switch (doc.type) {
      case "note":
        return extractNote(doc.noteText ?? "", limits);
      case "pdf": {
        if (!doc.storageKey)
          throw new IngestionError("PDF_UNREADABLE", { detail: "no stored file" });
        const bytes = await readToBuffer(
          await storage.getStream(doc.storageKey),
          MAX_STORED_FILE_BYTES,
        );
        return extractPdf(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), limits);
      }
      case "url": {
        if (!doc.sourceUrl) throw new IngestionError("URL_BLOCKED", { detail: "no URL" });
        return extractUrl(doc.sourceUrl, {
          limits,
          ...(deps.fetchOptions ? { fetch: deps.fetchOptions } : {}),
        });
      }
    }
  }
}
