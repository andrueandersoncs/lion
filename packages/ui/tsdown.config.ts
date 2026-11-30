import { defineConfig } from "tsdown";

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/dom.ts",
    "src/types.ts",
    "src/artifact.ts",
    "src/browser-runtime.ts",
  ],
  exports: true,
  dts: true,
});
