import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/bin.ts", "src/client.ts"],
  exports: false,
  dts: {
    entry: ["src/client.ts"],
  },
  deps: {
    alwaysBundle: [/^@lionlang\/core(?:\/|$)/],
  },
  copy: [{ from: "../repl/.output", to: "dist", rename: "repl" }],
});
