import { rateLimit } from "express-rate-limit";
import { AppError } from "../lib/errors";
import { sendError } from "../lib/http";

/**
 * Per-IP limiter. Uses the in-memory store, which is correct only for a single
 * API process; it moves to a Redis store when Redis arrives in Week 2.
 * Relies on `trust proxy` being set correctly so req.ip is the client's address.
 */
export function createRateLimiter(options: { limit: number; windowMinutes: number }) {
  return rateLimit({
    windowMs: options.windowMinutes * 60 * 1000,
    limit: options.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => {
      sendError(
        res,
        new AppError(429, "RATE_LIMITED", "Too many attempts. Please wait and try again."),
      );
    },
  });
}
