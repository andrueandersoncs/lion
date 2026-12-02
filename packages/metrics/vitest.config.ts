import path from "node:path";
import { defineConfig } from "vitest/config";
import { sharedVitestTestConfig } from "../../vitest.shared.ts";

export default defineConfig({
  resolve: {
    alias: {
      // The tests load @lionlang/core from its source, which imports with "@/".
      "@": path.resolve(import.meta.dirname, "../core/src"),
    },
  },
  test: {
    ...sharedVitestTestConfig(),
    include: ["src/**/*.test.ts"],
  },
});
