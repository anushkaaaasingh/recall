/** Error codes returned by the API. See docs/API_SPEC.md §9. */
export const ERROR_CODES = [
  "VALIDATION_ERROR",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "FILE_TOO_LARGE",
  "UNSUPPORTED_FILE_TYPE",
  "PROCESSING_FAILED",
  "RATE_LIMITED",
  // A dependency the request needs is down or not set up (for example semantic search, D27).
  "SERVICE_UNAVAILABLE",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}
