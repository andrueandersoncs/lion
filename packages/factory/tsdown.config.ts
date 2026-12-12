import { defineConfig } from "tsdown";

export default defineConfig({
  copy: [
    { from: "src/lion", to: "dist", rename: "lion" },
    { from: "../repl/dist", to: "dist", rename: "inspect" },
  ],
  entry: ["src/index.ts", "src/cli.ts"],
  dts: true,
});
