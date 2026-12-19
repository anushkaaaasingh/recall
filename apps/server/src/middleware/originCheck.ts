import type { RequestHandler } from "express";
import { AppError } from "../lib/errors";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function originOf(value: string | undefined): string | undefined {
  if (!value || !URL.canParse(value)) return undefined;
  return new URL(value).origin;
}

/**
 * CSRF defence for cookie-authenticated requests: every state-changing request
 * must come from an allowed origin. Browsers always send Origin on cross-origin
 * POSTs and on same-origin non-GET fetches; Referer is a fallback. Requests with
 * neither are rejected, because a cookie-bearing request without them can't be
 * attributed to our app.
 */
export function originCheck(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    const origin = originOf(req.get("origin")) ?? originOf(req.get("referer"));
    if (!origin || !allowed.has(origin)) {
      throw new AppError(403, "FORBIDDEN", "This request was blocked for your security.");
    }
    next();
  };
}
