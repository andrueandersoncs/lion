import { defineConfig } from "tsdown";

export default defineConfig([
  {
    deps: {
      alwaysBundle: [
        /^@lionlang\/core(?:\/|$)/,
        /^@lionlang\/server(?:\/|$)/,
        /^@lionlang\/store(?:\/|$)/,
        /^@lionlang\/ui(?:\/|$)/,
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
        /^@lionlang\/server(?:\/|$)/,
        /^@lionlang\/store(?:\/|$)/,
        /^@lionlang\/typesafe-ai(?:\/|$)/,
      ],
    },
    dts: true,
    entry: ["src/runtime.ts"],
    exports: false,
  },
]);
