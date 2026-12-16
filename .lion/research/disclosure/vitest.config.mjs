import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { sharedVitestTestConfig } from "../../../vitest.shared.ts";

export default defineConfig({
  resolve: { alias: { "@": resolve("packages/core/src") } },
  test: {
    ...sharedVitestTestConfig(),
    include: [".lion/research/disclosure/*.test.mjs"],
  },
});
