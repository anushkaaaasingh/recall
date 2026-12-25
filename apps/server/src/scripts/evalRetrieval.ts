/**
 * pnpm eval:retrieval — measures search quality on the evaluation set (PHASE6_PLAN Task 6.2).
 *
 * It indexes eval/corpus/ into a separate database for a throwaway user, runs the 40 labelled
 * questions in every mode, prints the metrics and writes the full report to eval/results/.
 *
 * Needs EVAL_MONGODB_URI, a database used only for evaluation (its evaluation user's data is
 * replaced on every run). Use Atlas or Atlas Local for semantic and hybrid results; on plain
 * MongoDB only keyword search runs. Cost with Voyage: the corpus is about 250,000 characters
 * (roughly 65,000 tokens) plus 40 short queries, a fraction of a cent at list prices.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import mongoose, { Types } from "mongoose";
import { z } from "zod";
import { createEmbeddingProvider, EmbeddingError } from "../ai/embeddings";
import { EnvValidationError, loadWorkerEnv } from "../config/env";
import { connectMongo, disconnectMongo } from "../db/mongo";
import {
  CHUNKS_COLLECTION,
  ensureVectorIndex,
  VECTOR_INDEX_NAME,
  VectorSearchUnsupportedError,
} from "../db/vectorIndex";
import { DEFAULT_EXTRACTION_LIMITS } from "../ingestion/extractors";
import { EVAL_DIR } from "../eval/dataset";
import { formatReport, runRetrievalEval } from "../eval/retrieval";
import { createLogger } from "../lib/logger";
import { ChunkModel } from "../modules/chunks/chunk.model";
import { CorpusStatsModel } from "../modules/chunks/corpusStats";
import { DocumentModel } from "../modules/documents/document.model";
import { QueryVectorCache } from "../search/queryCache";
import { createSemanticSearch } from "../search/semantic";
import { LocalDiskStorage } from "../storage/localDisk";

/** Fixed, so repeated runs replace the same throwaway library. */
const EVAL_USER_ID = new Types.ObjectId("000000000000000000e0a1e0");

async function main(): Promise<void> {
  const env = loadWorkerEnv();
  // The same rule the API applies to SEMANTIC_MIN_SCORE (the worker env doesn't carry it).
  const semanticMinScore = z.coerce
    .number()
    .min(0)
    .max(1)
    .optional()
    .parse(process.env.SEMANTIC_MIN_SCORE?.trim() || undefined);
  const chunkOptions = {
    targetChars: env.CHUNK_TARGET_CHARS,
    overlapChars: env.CHUNK_OVERLAP_CHARS,
    maxChars: env.CHUNK_MAX_CHARS,
  };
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
  try {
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
    const semantic = createSemanticSearch({
      embeddings,
      cache: new QueryVectorCache(),
      connection: mongoose.connection,
      minScore: semanticMinScore,
    });
    const storage = new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "recall-eval-")));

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

    console.log("Indexing the corpus and running 40 questions in 3 modes…");
    const report = await runRetrievalEval({
      semantic,
      embeddings,
      storage,
      logger,
      userId: EVAL_USER_ID,
      semanticMinScore,
      chunkOptions,
      limits: { ...DEFAULT_EXTRACTION_LIMITS, maxPages: env.PDF_MAX_PAGES },
      ...(vectorReady ? { waitForVectorIndex } : {}),
    });
    console.log("");
    console.log(formatReport(report));

    const outDir = path.join(EVAL_DIR, "results");
    mkdirSync(outDir, { recursive: true });
    const file = path.join(
      outDir,
      `retrieval-${report.generatedAt.slice(0, 10)}-${report.embedding.model.replace(/[^a-z0-9.-]/gi, "_")}.json`,
    );
    writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
    console.log("");
    console.log(`Full report: ${path.relative(process.cwd(), file)}`);
  } finally {
    await disconnectMongo();
  }
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError || err instanceof EmbeddingError)
    console.error(err.message);
  else if (err instanceof z.ZodError) console.error(err.issues[0]?.message);
  else console.error("Evaluation failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
