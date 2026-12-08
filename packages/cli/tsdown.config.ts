import { defineConfig } from "tsdown";

export default defineConfig([
  {
    copy: [{ from: "../repl/dist", to: "dist", rename: "repl" }],
    deps: {
      alwaysBundle: [/^@lionlang\/core(?:\/|$)/],
    },
    dts: {
      entry: ["src/client.ts", "src/vector-ann.ts", "src/vector-ann-kernel.ts"],
    },
    entry: [
      "src/bin.ts",
      "src/client.ts",
      "src/vector-ann.ts",
      "src/vector-ann-kernel.ts",
    ],
    exports: false,
  },
  {
    clean: false,
    deps: {
      neverBundle: [
        /^@lionlang\/core(?:\/|$)/,
        /^@lionlang\/rex(?:\/|$)/,
        /^@lionlang\/typesafe-ai(?:\/|$)/,
      ],
    },
    dts: true,
    entry: ["src/runtime.ts", "src/storage.ts"],
    exports: false,
  },
  {
    clean: false,
    dts: false,
    entry: { hook: "src/hook-bin.ts" },
    exports: false,
  },
]);
