import { pino } from "pino";
import { createApp, type AppDeps } from "../../src/app";

export const TEST_ORIGIN = "http://localhost:5173";

export const TEST_ENV: AppDeps["env"] = {
  CLIENT_ORIGIN: [TEST_ORIGIN],
  TRUST_PROXY: false,
  SESSION_TTL_DAYS: 7,
  COOKIE_SECURE: false,
  AUTH_RATE_LIMIT_MAX: 1000,
  AUTH_RATE_LIMIT_WINDOW_MINUTES: 15,
};

type Overrides = Omit<Partial<AppDeps>, "env"> & { env?: Partial<AppDeps["env"]> };

export function buildTestApp(overrides: Overrides = {}) {
  return createApp({
    env: { ...TEST_ENV, ...overrides.env },
    logger: pino({ level: "silent" }),
    checkReadiness: () => Promise.resolve(true),
    ...(overrides.logger ? { logger: overrides.logger } : {}),
    ...(overrides.checkReadiness ? { checkReadiness: overrides.checkReadiness } : {}),
    ...(overrides.redis ? { redis: overrides.redis } : {}),
  });
}
