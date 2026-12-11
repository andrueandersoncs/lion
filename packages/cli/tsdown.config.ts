import { defineConfig } from "tsdown";

export default defineConfig([
  {
    copy: [{ from: "../repl/dist", to: "dist", rename: "repl" }],
    deps: {
      alwaysBundle: [
        /^@lionlang\/core(?:\/|$)/,
        /^@lionlang\/server(?:\/|$)/,
        /^@lionlang\/store(?:\/|$)/,
      ],
    },
    entry: ["src/bin.ts"],
    exports: false,
  },
  {
    clean: false,
    deps: {
      neverBundle: [
        /^@lionlang\/core(?:\/|$)/,
        /^@lionlang\/store(?:\/|$)/,
        /^@lionlang\/typesafe-ai(?:\/|$)/,
      ],
    },
    dts: true,
    entry: ["src/runtime.ts"],
    exports: false,
  },
]);
