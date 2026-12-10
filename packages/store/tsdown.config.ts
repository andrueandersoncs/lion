import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/storage.ts"],
  dts: true,
});
