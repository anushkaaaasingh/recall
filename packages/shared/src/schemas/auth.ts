import { z } from "zod";
import { emailSchema } from "./common";

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const NAME_MAX_LENGTH = 100;

/** New passwords are never trimmed: whitespace is part of the secret. */
const newPasswordSchema = z
  .string({ error: "Password is required." })
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${String(PASSWORD_MIN_LENGTH)} characters.`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${String(PASSWORD_MAX_LENGTH)} characters.`);

export const signupSchema = z.strictObject({
  name: z
    .string({ error: "Name is required." })
    .trim()
    .min(1, "Name is required.")
    .max(NAME_MAX_LENGTH, `Name must be at most ${String(NAME_MAX_LENGTH)} characters.`),
  email: emailSchema,
  password: newPasswordSchema,
});
export type SignupInput = z.infer<typeof signupSchema>;

/**
 * Login does not re-check the signup policy (min length), so a policy change
 * never locks out existing users and errors don't hint at the rules.
 * The max still bounds hashing cost.
 */
export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z
    .string({ error: "Password is required." })
    .min(1, "Password is required.")
    .max(PASSWORD_MAX_LENGTH, "Incorrect email or password."),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** The only user shape the API may return. Never contains credentials. */
export const publicUserSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  createdAt: z.iso.datetime(),
});
export type PublicUser = z.infer<typeof publicUserSchema>;
