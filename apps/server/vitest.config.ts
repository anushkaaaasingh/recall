import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Starting an in-memory MongoDB can take a few seconds on a cold cache.
    hookTimeout: 60_000,
    testTimeout: 15_000,
  },
});
