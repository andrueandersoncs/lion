import { defineConfig } from "tsdown";

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/client.ts",
    "src/http-utils.ts",
    "src/mcp-core.ts",
  ],
  dts: true,
});
