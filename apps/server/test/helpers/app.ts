import { pino } from "pino";
import { createApp, type AppDeps } from "../../src/app";

export const TEST_ORIGIN = "http://localhost:5173";

export function buildTestApp(overrides: Partial<AppDeps> = {}) {
  return createApp({
    env: { CLIENT_ORIGIN: [TEST_ORIGIN], TRUST_PROXY: false },
    logger: pino({ level: "silent" }),
    checkReadiness: () => Promise.resolve(true),
    ...overrides,
  });
}
