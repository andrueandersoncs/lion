import { defineConfig } from "tsdown";

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/effect.ts",
    "src/dsl.ts",
    "src/logic/index.ts",
    "src/evaluation/index.ts",
    "src/analysis/index.ts",
    "src/modules/index.ts",
    "src/numbers/index.ts",
    "src/schemas/index.ts",
    "src/errors/index.ts",
  ],
  exports: true,
  dts: true,
});
