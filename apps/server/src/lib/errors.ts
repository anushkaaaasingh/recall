import type { ErrorCode, FieldErrors } from "@recall/shared";

/** An error that is safe to show to API clients. Anything else becomes INTERNAL_ERROR. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly fieldErrors?: FieldErrors,
    readonly details?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (message = "The requested resource was not found.") =>
  new AppError(404, "NOT_FOUND", message);

export const validationError = (fieldErrors?: FieldErrors, message = "The request is invalid.") =>
  new AppError(400, "VALIDATION_ERROR", message, fieldErrors);
