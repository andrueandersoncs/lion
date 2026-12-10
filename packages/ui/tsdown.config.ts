import { defineConfig } from "tsdown";

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/barrel.ts",
    "src/bindings.ts",
    "src/dom.ts",
    "src/duckbox.ts",
    "src/duckbox-kernel.ts",
    "src/dynamic-document.ts",
    "src/dynamic-document-kernel.ts",
    "src/html.ts",
    "src/vdom.ts",
    "src/lower-ui.ts",
    "src/pagination-kernel.ts",
    "src/types.ts",
    "src/artifact.ts",
    "src/browser-runtime.ts",
    "src/verify.ts",
    "src/geometry-scene.ts",
    "src/hole-inspect.ts",
    "src/skills.ts",
    "src/ssr.ts",
    "src/compile.ts",
    "src/oracle.ts",
    "src/viewport-kernel.ts",
    "src/viewport-controller.ts",
    "src/share-codec.ts",
    "src/proof-inspect.ts",
    "src/search.ts",
    "src/session.ts",
    "src/worker-rpc.ts",
    "src/why-answers.ts",
  ],
  exports: {
    customExports(pkg) {
      pkg["./styles.css"] = "./src/styles.css";
      pkg["./static-viewer.js"] = "./dist/static-viewer.js";
      pkg["./live-shell.js"] = "./dist/live-shell.js";
      return pkg;
    },
  },
  dts: true,
});
