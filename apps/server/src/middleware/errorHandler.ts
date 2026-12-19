import type { ErrorRequestHandler, RequestHandler } from "express";
import { AppError, notFound } from "../lib/errors";
import { sendError } from "../lib/http";

/** body-parser errors carry a `type`; they describe client mistakes, not server faults. */
function fromBodyParser(err: unknown): AppError | undefined {
  if (typeof err !== "object" || err === null || !("type" in err)) return undefined;
  switch (err.type) {
    case "entity.too.large":
      return new AppError(413, "VALIDATION_ERROR", "The request body is too large.");
    case "entity.parse.failed":
      return new AppError(400, "VALIDATION_ERROR", "The request body is not valid JSON.");
    case "encoding.unsupported":
    case "charset.unsupported":
      return new AppError(415, "VALIDATION_ERROR", "The request encoding is not supported.");
    default:
      return undefined;
  }
}

export const notFoundHandler: RequestHandler = () => {
  throw notFound("No route matches this request.");
};

/**
 * Converts every error into the documented envelope. Unknown errors are logged
 * with the request id and returned as a generic 500 with no internal detail.
 */
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  const known = err instanceof AppError ? err : fromBodyParser(err);
  if (known) {
    sendError(res, known);
    return;
  }
  req.log.error({ err }, "Unhandled error");
  sendError(res, new AppError(500, "INTERNAL_ERROR", "Something went wrong. Please try again."));
};
