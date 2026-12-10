import { defineConfig } from "tsdown";

export default defineConfig([
  {
    copy: [{ from: "../repl/dist", to: "dist", rename: "repl" }],
    deps: {
      alwaysBundle: [/^@lionlang\/core(?:\/|$)/],
    },
    dts: {
      entry: ["src/client.ts"],
    },
    entry: ["src/bin.ts", "src/client.ts"],
    exports: false,
  },
  {
    clean: false,
    deps: {
      neverBundle: [
        /^@lionlang\/core(?:\/|$)/,
        /^@lionlang\/typesafe-ai(?:\/|$)/,
      ],
    },
    dts: true,
    entry: ["src/runtime.ts", "src/storage.ts"],
    exports: false,
  },
]);
