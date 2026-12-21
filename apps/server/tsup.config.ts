import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/api.ts", "src/worker.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  // The shared workspace package ships TypeScript source, so bundle it in.
  noExternal: ["@recall/shared"],
});
