import mongoose from "mongoose";
import type { Logger } from "pino";

// Reject query operators smuggled inside user-supplied values (e.g. { "$ne": null }).
mongoose.set("sanitizeFilter", true);
mongoose.set("strictQuery", true);

export async function connectMongo(uri: string, logger: Logger): Promise<typeof mongoose> {
  mongoose.connection.on("disconnected", () => {
    logger.warn("MongoDB disconnected");
  });
  mongoose.connection.on("reconnected", () => {
    logger.info("MongoDB reconnected");
  });
  const connection = await mongoose.connect(uri, { serverSelectionTimeoutMS: 5_000 });
  logger.info("MongoDB connected");
  return connection;
}

/** True only when connected and the server answers a ping within the timeout. */
export async function isMongoReady(timeoutMs = 2_000): Promise<boolean> {
  const db = mongoose.connection.db;
  if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected || !db) return false;
  const timeout = new Promise<false>((resolve) => {
    setTimeout(() => {
      resolve(false);
    }, timeoutMs).unref();
  });
  const ping = db
    .admin()
    .ping()
    .then(() => true)
    .catch(() => false);
  return Promise.race([ping, timeout]);
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}
