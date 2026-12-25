import type { Server } from "node:http";
import { createApp } from "./app";
import { EnvValidationError, loadEnv } from "./config/env";
import { connectMongo, disconnectMongo, isMongoReady } from "./db/mongo";
import mongoose from "mongoose";
import { createChatProvider } from "./ai/chat";
import { createEmbeddingProvider } from "./ai/embeddings";
import { createLogger } from "./lib/logger";
import { QueryVectorCache } from "./search/queryCache";
import { createSemanticSearch } from "./search/semantic";
import { createIngestionEnqueuer, createIngestionQueue } from "./queue/ingestion";
import { createRedis, isRedisReady } from "./queue/redis";
import { createStorageCleanupEnqueuer, createStorageCleanupQueue } from "./queue/storageCleanup";
import { createStorage } from "./storage";
import { Session } from "./modules/auth/session.model";
import { CollectionModel } from "./modules/collections/collection.model";
import { ConversationModel, MessageModel } from "./modules/conversations/conversation.model";
import { DocumentModel } from "./modules/documents/document.model";
import { User } from "./modules/auth/user.model";

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger(env);

  await connectMongo(env.MONGODB_URI, logger);
  // Unique and TTL indexes enforce correctness (duplicate emails and URLs, collection
  // names, session expiry),
  // so wait for them before accepting traffic.
  await Promise.all([
    User.init(),
    Session.init(),
    DocumentModel.init(),
    CollectionModel.init(),
    ConversationModel.init(),
    MessageModel.init(),
  ]);
  // A missing embedding key doesn't stop the API: keyword search still works, and semantic
  // search reports that it isn't set up (D27).
  const semantic = createSemanticSearch({
    embeddings: createEmbeddingProvider(env, logger),
    cache: new QueryVectorCache(),
    connection: mongoose.connection,
    minScore: env.SEMANTIC_MIN_SCORE,
  });
  const redis = createRedis(env.REDIS_URL, logger, "recall-api");
  const ingestionQueue = createIngestionQueue(redis);
  const cleanupQueue = createStorageCleanupQueue(redis);
  const storage = createStorage(env);
  const app = createApp({
    env,
    logger,
    redis,
    documents: {
      storage,
      enqueue: createIngestionEnqueuer(ingestionQueue),
      enqueueStorageCleanup: createStorageCleanupEnqueuer(cleanupQueue),
    },
    search: { semantic },
    // Without ANTHROPIC_API_KEY the API still starts; questions get CHAT_NOT_CONFIGURED (503).
    chat: createChatProvider(env, logger),
    checkReadiness: async () => {
      const [mongoReady, redisReady] = await Promise.all([isMongoReady(), isRedisReady(redis)]);
      return mongoReady && redisReady;
    },
  });

  const server: Server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, "API listening");
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Shutting down");
    const force = setTimeout(() => {
      logger.error("Graceful shutdown timed out; forcing exit");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();
    server.close(() => {
      Promise.all([ingestionQueue.close(), cleanupQueue.close()])
        .then(() => Promise.all([disconnectMongo(), redis.quit()]))
        .then(() => {
          logger.info("Shutdown complete");
          process.exit(0);
        })
        .catch((err: unknown) => {
          logger.error({ err }, "Error while disconnecting from MongoDB or Redis");
          process.exit(1);
        });
    });
  };
  process.on("SIGTERM", () => {
    shutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    shutdown("SIGINT");
  });
  process.on("unhandledRejection", (reason) => {
    logger.fatal({ err: reason }, "Unhandled promise rejection");
    shutdown("unhandledRejection");
  });
}

main().catch((err: unknown) => {
  // The logger may not exist yet (e.g. invalid env), so write plainly to stderr.
  if (err instanceof EnvValidationError) console.error(err.message);
  else console.error("Failed to start API:", err);
  process.exit(1);
});
