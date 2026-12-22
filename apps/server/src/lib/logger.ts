import { pino, type DestinationStream, type Logger } from "pino";
import type { Env } from "../config/env";

/**
 * Paths that must never reach logs, wherever they appear in a logged object.
 * Request bodies and query strings are not logged at all (they may hold private content).
 */
export const REDACT_PATHS = [
  "password",
  "*.password",
  "passwordHash",
  "*.passwordHash",
  "token",
  "*.token",
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
];

export function createLogger(
  env: Pick<Env, "LOG_LEVEL" | "NODE_ENV">,
  destination?: DestinationStream,
  service = "recall-api",
): Logger {
  const options = {
    level: env.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    base: { service },
  };
  return destination ? pino(options, destination) : pino(options);
}
