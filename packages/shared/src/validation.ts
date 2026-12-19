import type { z } from "zod";
import type { FieldErrors } from "./types/api";

/**
 * Flattens Zod issues into `{ path: messages[] }`. Root-level issues use the key "_".
 * Messages come from our schemas, never from user input, so they are safe to show.
 */
export function toFieldErrors(error: z.ZodError): FieldErrors {
  const result: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.map(String).join(".") : "_";
    (result[key] ??= []).push(issue.message);
  }
  return result;
}
