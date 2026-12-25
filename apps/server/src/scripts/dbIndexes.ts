/**
 * pnpm db:indexes: creates every MongoDB index the app needs, including the Atlas Vector
 * Search index on chunks, and waits until they are usable. It also backfills each chunk's
 * `live` flag (D24). Idempotent; run it after
 * deploying a new version or changing EMBEDDING_DIMENSIONS.
 */
import mongoose from "mongoose";
import { loadWorkerEnv, EnvValidationError } from "../config/env";
import { connectMongo, disconnectMongo } from "../db/mongo";
import { ensureVectorIndex, VectorSearchUnsupportedError } from "../db/vectorIndex";
import { createLogger } from "../lib/logger";
import { Session } from "../modules/auth/session.model";
import { User } from "../modules/auth/user.model";
import { ChunkModel } from "../modules/chunks/chunk.model";
import { CorpusStatsModel } from "../modules/chunks/corpusStats";
import { repairLiveFlags } from "../modules/chunks/liveFlags";
import { CollectionModel } from "../modules/collections/collection.model";
import { ConversationModel, MessageModel } from "../modules/conversations/conversation.model";
import { DocumentModel } from "../modules/documents/document.model";

async function main(): Promise<void> {
  const env = loadWorkerEnv();
  const logger = createLogger(env, undefined, "recall-db-indexes");
  await connectMongo(env.MONGODB_URI, logger);
  try {
    for (const m of [
      User,
      Session,
      DocumentModel,
      CollectionModel,
      CorpusStatsModel,
      ConversationModel,
      MessageModel,
    ]) {
      await m.createIndexes();
      logger.info({ model: m.modelName }, "Indexes ready");
    }
    // Chunk indexes changed in Task 4.3 ({ userId, "terms.t" } became { userId, live, "terms.t" }),
    // so sync them: create what's missing and drop indexes the schema no longer defines.
    const dropped = await ChunkModel.syncIndexes();
    logger.info({ model: ChunkModel.modelName, dropped }, "Indexes ready");
    const live = await repairLiveFlags();
    logger.info(live, "Chunk live flags checked");
    const outcome = await ensureVectorIndex(mongoose.connection, env.EMBEDDING_DIMENSIONS);
    logger.info({ outcome, dimensions: env.EMBEDDING_DIMENSIONS }, "Vector search index ready");
  } finally {
    await disconnectMongo();
  }
}

main().catch((err: unknown) => {
  if (err instanceof EnvValidationError || err instanceof VectorSearchUnsupportedError) {
    console.error(err.message);
  } else {
    console.error("Failed to create indexes:", err);
  }
  process.exit(1);
});
