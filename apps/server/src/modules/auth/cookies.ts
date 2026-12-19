import type { CookieOptions, Response } from "express";
import type { Env } from "../../config/env";

export const SESSION_COOKIE = "recall_session";

export type CookieEnv = Pick<Env, "COOKIE_SECURE" | "SESSION_TTL_DAYS">;

/**
 * SameSite=Lax is safe because production traffic is same-origin through the
 * Vercel /api rewrite (decision D4); the Origin check covers the rest of CSRF.
 */
function baseOptions(env: CookieEnv): CookieOptions {
  return { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: "lax", path: "/" };
}

export function setSessionCookie(res: Response, token: string, env: CookieEnv): void {
  res.cookie(SESSION_COOKIE, token, {
    ...baseOptions(env),
    maxAge: env.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function clearSessionCookie(res: Response, env: CookieEnv): void {
  res.clearCookie(SESSION_COOKIE, baseOptions(env));
}
