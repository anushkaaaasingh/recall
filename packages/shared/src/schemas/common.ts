import { z } from "zod";

/** A MongoDB ObjectId as a 24-character hex string. */
export const objectIdSchema = z
  .string()
  .regex(/^[a-f0-9]{24}$/i, "Must be a valid id.")
  .transform((value) => value.toLowerCase());

/**
 * Email: trimmed and lower-cased before validation, so storage and lookups
 * always use one canonical form. 254 is the practical maximum length.
 */
export const emailSchema = z
  .string({ error: "Email is required." })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "Enter a valid email address." }).max(254, "Email is too long."));
