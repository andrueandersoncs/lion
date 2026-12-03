import path from "node:path";
import { defineConfig } from "vitest/config";
import { sharedVitestTestConfig } from "../../vitest.shared.ts";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  test: {
    ...sharedVitestTestConfig(),
    include: ["src/**/*.test.ts"],
    maxConcurrency: 4,
    sequence: {
      concurrent: true,
    },
  },
});
