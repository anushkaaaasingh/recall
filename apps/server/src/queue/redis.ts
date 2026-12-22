import { Redis } from "ioredis";
import type { Logger } from "pino";

/**
 * One connection per process role. `maxRetriesPerRequest: null` is required by
 * BullMQ workers (blocking commands must wait through reconnects).
 */
export function createRedis(url: string, logger: Logger, name: string): Redis {
  const redis = new Redis(url, { maxRetriesPerRequest: null, connectionName: name });
  redis.on("error", (err: Error) => {
    // ioredis retries on its own; log without the URL (it can contain a password).
    logger.warn({ connection: name, error: err.message }, "Redis connection error");
  });
  return redis;
}

/** True only when Redis answers PING within the timeout. */
export async function isRedisReady(redis: Redis, timeoutMs = 2_000): Promise<boolean> {
  if (redis.status !== "ready") return false;
  const timeout = new Promise<false>((resolve) => {
    setTimeout(() => {
      resolve(false);
    }, timeoutMs).unref();
  });
  const ping = redis
    .ping()
    .then(() => true)
    .catch(() => false);
  return Promise.race([ping, timeout]);
}
