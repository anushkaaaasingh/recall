import { z } from "zod";
import { ERROR_CODES, type ErrorCode } from "../errors";

/** Field-level validation messages keyed by dotted path, e.g. `{ "email": ["…"] }`. */
export type FieldErrors = Record<string, string[]>;

export type ApiErrorBody = {
  code: ErrorCode;
  message: string;
  fieldErrors?: FieldErrors;
  /** Machine-readable extras for specific errors, e.g. `existingDocumentId` on a duplicate URL. */
  details?: Record<string, string>;
};

export type ApiSuccess<T> = { success: true; data: T };
export type ApiFailure = { success: false; error: ApiErrorBody };
export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

/** Used by the web client to parse error responses defensively. */
export const apiFailureSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
    details: z.record(z.string(), z.string()).optional(),
  }),
});
