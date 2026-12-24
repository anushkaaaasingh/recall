import { Worker } from "bullmq";
import { createEmbeddingProvider } from "./ai/embeddings";
import { DEFAULT_EXTRACTION_LIMITS } from "./ingestion/extractors";
import { EnvValidationError, loadWorkerEnv } from "./config/env";
import { connectMongo, disconnectMongo } from "./db/mongo";
import { createLogger } from "./lib/logger";
import { INGESTION_QUEUE, type IngestionJobData } from "./queue/ingestion";
import { createRedis } from "./queue/redis";
import {
  createStorageCleanupProcessor,
  STORAGE_CLEANUP_QUEUE,
  type StorageCleanupJobData,
} from "./queue/storageCleanup";
import { createStorage } from "./storage";
import { createIngestionProcessor, type IngestionResult } from "./worker/ingestionProcessor";

const SHUTDOWN_TIMEOUT_MS = 30_000;

async function main(): Promise<void> {
  const env = loadWorkerEnv();
  const logger = createLogger(env, undefined, "recall-worker");

  await connectMongo(env.MONGODB_URI, logger);
  const connection = createRedis(env.REDIS_URL, logger, "recall-worker");

  const storage = createStorage(env);
  const embeddings = createEmbeddingProvider(env, logger);
  const worker = new Worker<IngestionJobData, IngestionResult>(
    INGESTION_QUEUE,
    createIngestionProcessor({
      logger,
      storage,
      embeddings,
      chunkOptions: {
        targetChars: env.CHUNK_TARGET_CHARS,
        overlapChars: env.CHUNK_OVERLAP_CHARS,
        maxChars: env.CHUNK_MAX_CHARS,
      },
      limits: { ...DEFAULT_EXTRACTION_LIMITS, maxPages: env.PDF_MAX_PAGES },
    }),
    { connection, concurrency: env.WORKER_CONCURRENCY },
  );
  const cleanupWorker = new Worker<StorageCleanupJobData>(
    STORAGE_CLEANUP_QUEUE,
    createStorageCleanupProcessor(storage, logger),
    { connection, concurrency: 2 },
  );
  cleanupWorker.on("failed", (job, err) => {
    logger.error(
      {
        jobId: job?.id,
        documentId: job?.data.documentId,
        attemptsMade: job?.attemptsMade,
        error: err.message,
      },
      "Storage cleanup job failed",
    );
  });
  cleanupWorker.on("error", (err) => {
    logger.error({ error: err.message }, "Storage cleanup worker error");
  });

  worker.on("failed", (job, err) => {
    logger.error(
      {
        jobId: job?.id,
        documentId: job?.data.documentId,
        attemptsMade: job?.attemptsMade,
        error: err.message,
      },
      "Ingestion job failed",
    );
  });
  worker.on("error", (err) => {
    logger.error({ error: err.message }, "Worker error");
  });
  await Promise.all([worker.waitUntilReady(), cleanupWorker.waitUntilReady()]);
  logger.info(
    {
      queue: INGESTION_QUEUE,
      concurrency: env.WORKER_CONCURRENCY,
      embeddings: {
        provider: embeddings.name,
        model: embeddings.model,
        dimensions: embeddings.dimensions,
      },
    },
    "Worker started",
  );

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Shutting down worker");
    const force = setTimeout(() => {
      logger.error("Graceful shutdown timed out; forcing exit");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();
    // close() waits for in-flight jobs to finish before resolving.
    Promise.all([worker.close(), cleanupWorker.close()])
      .then(() => connection.quit())
      .then(() => disconnectMongo())
      .then(() => {
        logger.info("Worker stopped");
        process.exit(0);
      })
      .catch((err: unknown) => {
        logger.error({ err }, "Error during worker shutdown");
        process.exit(1);
      });
  };
  process.on("SIGTERM", () => {
    shutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    shutdown("SIGINT");
  });
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError) console.error(err.message);
  else console.error("Failed to start worker:", err);
  process.exit(1);
});
