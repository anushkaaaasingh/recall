import argon2 from "argon2";

/**
 * argon2id with the OWASP Password Storage Cheat Sheet baseline
 * (m=19 MiB, t=2, p=1). Raise these if login latency allows.
 */
const HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, HASH_OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    // A malformed stored hash must fail closed, never throw a 500 with details.
    return false;
  }
}

export function needsRehash(hash: string): boolean {
  return argon2.needsRehash(hash, HASH_OPTIONS);
}

let dummyHash: Promise<string> | undefined;

/**
 * Burns the same CPU as a real verification when the email is unknown, so
 * response timing doesn't reveal which emails have accounts.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword("recall-dummy-password-for-timing");
  await verifyPassword(await dummyHash, password);
  return false;
}
