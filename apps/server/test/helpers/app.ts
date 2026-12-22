import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pino } from "pino";
import { createApp, type AppDeps } from "../../src/app";
import { LocalDiskStorage } from "../../src/storage/localDisk";

export const TEST_ORIGIN = "http://localhost:5173";

export const TEST_ENV: AppDeps["env"] = {
  CLIENT_ORIGIN: [TEST_ORIGIN],
  TRUST_PROXY: false,
  SESSION_TTL_DAYS: 7,
  COOKIE_SECURE: false,
  AUTH_RATE_LIMIT_MAX: 1000,
  AUTH_RATE_LIMIT_WINDOW_MINUTES: 15,
  MAX_UPLOAD_MB: 25,
};

/** Throwaway local storage for tests that don't inspect stored files. */
export function tempStorage() {
  const dir = mkdtempSync(path.join(tmpdir(), "recall-test-uploads-"));
  return { dir, storage: new LocalDiskStorage(dir) };
}

type Overrides = Omit<Partial<AppDeps>, "env"> & { env?: Partial<AppDeps["env"]> };

export function buildTestApp(overrides: Overrides = {}) {
  return createApp({
    env: { ...TEST_ENV, ...overrides.env },
    logger: pino({ level: "silent" }),
    checkReadiness: () => Promise.resolve(true),
    ...(overrides.logger ? { logger: overrides.logger } : {}),
    ...(overrides.checkReadiness ? { checkReadiness: overrides.checkReadiness } : {}),
    ...(overrides.redis ? { redis: overrides.redis } : {}),
    documents: overrides.documents ?? {
      storage: tempStorage().storage,
      // Tests that need the real queue pass their own; others don't enqueue anything.
      enqueue: () => Promise.resolve(),
      enqueueStorageCleanup: () => Promise.resolve(),
    },
  });
}
