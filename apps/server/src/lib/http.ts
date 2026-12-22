import type { ApiFailure, ApiSuccess } from "@recall/shared";
import type { Response } from "express";
import type { z } from "zod";
import { toFieldErrors } from "@recall/shared";
import { type AppError, validationError } from "./errors";

export function sendSuccess(res: Response, data: unknown, status = 200): void {
  const body: ApiSuccess<unknown> = { success: true, data };
  res.status(status).json(body);
}

export function sendError(res: Response, error: AppError): void {
  const body: ApiFailure = {
    success: false,
    error: {
      code: error.code,
      message: error.message,
      ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
      ...(error.details ? { details: error.details } : {}),
    },
  };
  res.status(error.status).json(body);
}

/** Parses untrusted input (body, query or params) or throws a 400 VALIDATION_ERROR. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw validationError(toFieldErrors(result.error));
  return result.data;
}
