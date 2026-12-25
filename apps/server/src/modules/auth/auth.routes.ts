import { loginSchema, signupSchema } from "@recall/shared";
import { Router } from "express";
import type { Redis } from "ioredis";
import { mongo } from "mongoose";
import type { Env } from "../../config/env";
import { AppError } from "../../lib/errors";
import { parseInput, sendSuccess } from "../../lib/http";
import { createRateLimiter } from "../../middleware/rateLimit";
import { getAuth, requireAuth, unauthenticated } from "../../middleware/requireAuth";
import { clearSessionCookie, SESSION_COOKIE, setSessionCookie } from "./cookies";
import { hashPassword, needsRehash, verifyAgainstDummy, verifyPassword } from "./password";
import { createSession, deleteSession } from "./session.service";
import { toPublicUser, User } from "./user.model";

export type AuthEnv = Pick<
  Env,
  "SESSION_TTL_DAYS" | "COOKIE_SECURE" | "AUTH_RATE_LIMIT_MAX" | "AUTH_RATE_LIMIT_WINDOW_MINUTES"
> &
  Partial<Pick<Env, "SIGNUP_ALLOWLIST">>;

/** D40: with no allowlist anyone may sign up; otherwise the email or its @domain must be listed. */
export function isSignupAllowed(email: string, allowlist: readonly string[] | undefined): boolean {
  if (!allowlist) return true;
  const normalized = email.trim().toLowerCase();
  const domain = normalized.slice(normalized.lastIndexOf("@"));
  return allowlist.includes(normalized) || allowlist.includes(domain);
}

const INVALID_CREDENTIALS = () =>
  new AppError(401, "UNAUTHENTICATED", "Incorrect email or password.");

function isDuplicateKeyError(err: unknown): boolean {
  return err instanceof mongo.MongoServerError && err.code === 11000;
}

function cookieToken(cookies: unknown): unknown {
  return (cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE];
}

export function authRouter(env: AuthEnv, redis?: Redis): Router {
  const router = Router();
  const limiter = createRateLimiter({
    limit: env.AUTH_RATE_LIMIT_MAX,
    windowMinutes: env.AUTH_RATE_LIMIT_WINDOW_MINUTES,
    name: "auth",
    redis,
  });

  router.post("/signup", limiter, async (req, res) => {
    const input = parseInput(signupSchema, req.body);
    if (!isSignupAllowed(input.email, env.SIGNUP_ALLOWLIST)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Signup is invite-only right now. Ask the person running this Recall to add your email.",
      );
    }
    const passwordHash = await hashPassword(input.password);

    let user;
    try {
      user = await User.create({ name: input.name, email: input.email, passwordHash });
    } catch (err) {
      // Relies on the unique index, so concurrent signups can't both succeed.
      // Trade-off D12: this reveals that the email is registered.
      if (isDuplicateKeyError(err)) {
        throw new AppError(409, "CONFLICT", "An account with this email already exists.");
      }
      throw err;
    }

    await deleteSession(cookieToken(req.cookies));
    const session = await createSession(user._id, env.SESSION_TTL_DAYS);
    setSessionCookie(res, session.token, env);
    sendSuccess(res, { user: toPublicUser(user) }, 201);
  });

  router.post("/login", limiter, async (req, res) => {
    const input = parseInput(loginSchema, req.body);
    const user = await User.findOne({ email: input.email }).select("+passwordHash");

    if (!user) {
      await verifyAgainstDummy(input.password);
      throw INVALID_CREDENTIALS();
    }
    if (!(await verifyPassword(user.passwordHash, input.password))) {
      throw INVALID_CREDENTIALS();
    }
    if (needsRehash(user.passwordHash)) {
      user.passwordHash = await hashPassword(input.password);
      await user.save();
    }

    // Rotate: any session the browser already had is discarded (prevents fixation).
    await deleteSession(cookieToken(req.cookies));
    const session = await createSession(user._id, env.SESSION_TTL_DAYS);
    setSessionCookie(res, session.token, env);
    sendSuccess(res, { user: toPublicUser(user) });
  });

  /** Idempotent: always clears the cookie, and deletes the server session if there is one. */
  router.post("/logout", async (req, res) => {
    await deleteSession(cookieToken(req.cookies));
    clearSessionCookie(res, env);
    sendSuccess(res, null);
  });

  router.get("/me", requireAuth, async (req, res) => {
    const { userId } = getAuth(req);
    const user = await User.findById(userId).lean();
    if (!user) {
      // Session outlived its user (e.g. account deleted): end it.
      await deleteSession(cookieToken(req.cookies));
      clearSessionCookie(res, env);
      throw unauthenticated();
    }
    sendSuccess(res, { user: toPublicUser(user) });
  });

  return router;
}
