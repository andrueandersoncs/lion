import { defineConfig } from "tsdown";

export default defineConfig([
  {
    copy: [{ from: "../repl/dist", to: "dist", rename: "repl" }],
    deps: {
      alwaysBundle: [/^@lionlang\/core(?:\/|$)/],
    },
    entry: ["src/bin.ts"],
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
    entry: ["src/runtime.ts"],
    exports: false,
  },
]);
