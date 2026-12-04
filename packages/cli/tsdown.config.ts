import { defineConfig } from "tsdown";

export default defineConfig({
  entry: [
    "src/bin.ts",
    "src/client.ts",
    "src/vector-ann.ts",
    "src/vector-ann-kernel.ts",
  ],
  exports: false,
  dts: {
    entry: ["src/client.ts", "src/vector-ann.ts", "src/vector-ann-kernel.ts"],
  },
  deps: {
    alwaysBundle: [/^@lionlang\/core(?:\/|$)/],
  },
  copy: [{ from: "../repl/dist", to: "dist", rename: "repl" }],
});
