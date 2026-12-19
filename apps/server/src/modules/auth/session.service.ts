import { createHash, randomBytes } from "node:crypto";
import { trusted, type Types } from "mongoose";
import { Session } from "./session.model";

const TOKEN_BYTES = 32;
/** base64url of 32 bytes is exactly 43 characters. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function isWellFormedToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

export async function createSession(
  userId: Types.ObjectId | string,
  ttlDays: number,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
  await Session.create({ tokenHash: hashToken(token), userId, expiresAt });
  return { token, expiresAt };
}

/** Returns the live session for a cookie token, or null. Never throws on bad input. */
export async function findActiveSession(token: unknown) {
  if (!isWellFormedToken(token)) return null;
  // `trusted` marks this operator as ours, so the global sanitizeFilter leaves it alone.
  return Session.findOne({
    tokenHash: hashToken(token),
    expiresAt: trusted({ $gt: new Date() }),
  }).lean();
}

export async function deleteSession(token: unknown): Promise<void> {
  if (!isWellFormedToken(token)) return;
  await Session.deleteOne({ tokenHash: hashToken(token) });
}
