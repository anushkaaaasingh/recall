import type { Request, RequestHandler } from "express";
import { AppError } from "../lib/errors";
import { SESSION_COOKIE } from "../modules/auth/cookies";
import { findActiveSession } from "../modules/auth/session.service";

export const unauthenticated = () =>
  new AppError(401, "UNAUTHENTICATED", "You need to sign in to continue.");

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const session = await findActiveSession((req.cookies as Record<string, unknown>)[SESSION_COOKIE]);
  if (!session) throw unauthenticated();
  req.auth = { userId: session.userId.toString(), sessionId: session._id.toString() };
  next();
};

/** For handlers mounted behind requireAuth: returns the auth context or fails closed. */
export function getAuth(req: Request): NonNullable<Request["auth"]> {
  if (!req.auth) throw unauthenticated();
  return req.auth;
}
