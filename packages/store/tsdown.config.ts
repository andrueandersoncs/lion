import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/storage.ts", "src/browser.ts"],
  dts: true,
});
