import { rateLimit } from "express-rate-limit";
import type { Redis } from "ioredis";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import { AppError } from "../lib/errors";
import { sendError } from "../lib/http";
import { getAuth } from "./requireAuth";

export type RateLimiterOptions = {
  limit: number;
  windowMinutes: number;
  /** Key namespace, unique per limiter (e.g. "auth"). */
  name: string;
  /**
   * Shared counter store. Without it the in-memory store is used, which is only
   * correct for a single process (tests and local runs without Redis).
   */
  redis?: Redis | undefined;
  /** Counts per signed-in user instead of per IP. Use only after requireAuth. */
  perUser?: boolean;
  message?: string;
};

/** Per-IP limiter. Relies on `trust proxy` being set so req.ip is the client's address. */
export function createRateLimiter({
  limit,
  windowMinutes,
  name,
  redis,
  perUser = false,
  message = "Too many attempts. Please wait and try again.",
}: RateLimiterOptions) {
  return rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: "draft-8",
    ...(perUser ? { keyGenerator: (req) => `user:${getAuth(req).userId}` } : {}),
    legacyHeaders: false,
    ...(redis
      ? {
          store: new RedisStore({
            prefix: `recall:rl:${name}:`,
            sendCommand: (command: string, ...args: string[]) =>
              redis.call(command, ...args) as Promise<RedisReply>,
          }),
        }
      : {}),
    handler: (_req, res) => {
      sendError(res, new AppError(429, "RATE_LIMITED", message));
    },
  });
}
