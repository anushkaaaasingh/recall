/**
 * Shared setup for the evaluation scripts (Tasks 6.2 and 6.3): a separate database, the vector
 * index, the semantic search and a temporary storage folder, all for one throwaway user.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import mongoose, { Types } from "mongoose";
import type { Logger } from "pino";
import { z } from "zod";
import { createEmbeddingProvider } from "../../ai/embeddings";
import { loadWorkerEnv } from "../../config/env";
import { connectMongo } from "../../db/mongo";
import {
  CHUNKS_COLLECTION,
  ensureVectorIndex,
  VECTOR_INDEX_NAME,
  VectorSearchUnsupportedError,
} from "../../db/vectorIndex";
import { DEFAULT_EXTRACTION_LIMITS } from "../../ingestion/extractors";
import type { RetrievalEvalDeps } from "../../eval/retrieval";
import { createLogger } from "../../lib/logger";
import { ChunkModel } from "../../modules/chunks/chunk.model";
import { CorpusStatsModel } from "../../modules/chunks/corpusStats";
import { DocumentModel } from "../../modules/documents/document.model";
import { QueryVectorCache } from "../../search/queryCache";
import { createSemanticSearch } from "../../search/semantic";
import { LocalDiskStorage } from "../../storage/localDisk";

/** Fixed, so repeated runs replace the same throwaway library. */
export const EVAL_USER_ID = new Types.ObjectId("000000000000000000e0a1e0");

export type EvalSetup = {
  deps: RetrievalEvalDeps;
  logger: Logger;
  vectorReady: boolean;
};

/** Connects to EVAL_MONGODB_URI (refusing MONGODB_URI) and builds the evaluation's dependencies. */
export async function setUpEval(): Promise<EvalSetup> {
  const env = loadWorkerEnv();
  // The same rule the API applies to SEMANTIC_MIN_SCORE (the worker env doesn't carry it).
  const semanticMinScore = z.coerce
    .number()
    .min(0)
    .max(1)
    .optional()
    .parse(process.env.SEMANTIC_MIN_SCORE?.trim() || undefined);
  const evalUri = z
    .string()
    .min(1, "Set EVAL_MONGODB_URI to a database used only for evaluation.")
    .parse(process.env.EVAL_MONGODB_URI ?? "");
  if (evalUri === env.MONGODB_URI) {
    throw new Error(
      "EVAL_MONGODB_URI must differ from MONGODB_URI, so evaluation never touches real data.",
    );
  }
  const logger = createLogger({ ...env, LOG_LEVEL: "warn" }, undefined, "recall-eval");
  await connectMongo(evalUri, logger);
  await Promise.all([
    DocumentModel.createIndexes(),
    ChunkModel.syncIndexes(),
    CorpusStatsModel.createIndexes(),
  ]);
  const embeddings = createEmbeddingProvider(env, logger);
  let vectorReady = true;
  try {
    await ensureVectorIndex(mongoose.connection, env.EMBEDDING_DIMENSIONS);
  } catch (err) {
    if (!(err instanceof VectorSearchUnsupportedError)) throw err;
    vectorReady = false;
    console.log("Vector search isn't available on this database: only keyword search will run.");
  }

  // Atlas indexes new vectors asynchronously; wait until a broad query sees them all.
  const waitForVectorIndex = async (chunkCount: number) => {
    const queryVector = await embeddings.embedQuery("HTTP");
    const until = Date.now() + 120_000;
    for (;;) {
      const rows = await mongoose.connection
        .collection(CHUNKS_COLLECTION)
        .aggregate<{ n: number }>([
          {
            $vectorSearch: {
              index: VECTOR_INDEX_NAME,
              path: "embedding",
              queryVector,
              numCandidates: Math.min(10_000, chunkCount * 2),
              limit: chunkCount,
              filter: { userId: { $eq: EVAL_USER_ID } },
            },
          },
          { $count: "n" },
        ])
        .toArray();
      if ((rows[0]?.n ?? 0) >= chunkCount || Date.now() > until) return;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  };

  return {
    logger,
    vectorReady,
    deps: {
      semantic: createSemanticSearch({
        embeddings,
        cache: new QueryVectorCache(),
        connection: mongoose.connection,
        minScore: semanticMinScore,
      }),
      embeddings,
      storage: new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "recall-eval-"))),
      logger,
      userId: EVAL_USER_ID,
      semanticMinScore,
      chunkOptions: {
        targetChars: env.CHUNK_TARGET_CHARS,
        overlapChars: env.CHUNK_OVERLAP_CHARS,
        maxChars: env.CHUNK_MAX_CHARS,
      },
      limits: { ...DEFAULT_EXTRACTION_LIMITS, maxPages: env.PDF_MAX_PAGES },
      ...(vectorReady ? { waitForVectorIndex } : {}),
    },
  };
}

export { writeResult } from "./evalResults";
