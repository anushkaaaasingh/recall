import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";

/**
 * Integration tests use a real Redis: `docker compose up -d redis` locally,
 * a service container in CI. Override with TEST_REDIS_URL.
 */
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6379";

export async function connectTestRedis(): Promise<Redis> {
  const redis = new Redis(TEST_REDIS_URL, {
    maxRetriesPerRequest: null,
    lazyConnect: true,
    retryStrategy: () => null,
  });
  try {
    await redis.connect();
    await redis.ping();
  } catch {
    redis.disconnect();
    throw new Error(
      `Redis is not reachable at ${TEST_REDIS_URL}. Start it with "docker compose up -d redis" or set TEST_REDIS_URL.`,
    );
  }
  return redis;
}

/** A BullMQ key prefix unique to one test file run, so parallel runs never collide. */
export function uniquePrefix(): string {
  return `recall-test-${randomUUID()}`;
}

export async function deleteKeys(redis: Redis, prefix: string): Promise<void> {
  const keys = await redis.keys(`${prefix}*`);
  if (keys.length > 0) await redis.del(...keys);
}
