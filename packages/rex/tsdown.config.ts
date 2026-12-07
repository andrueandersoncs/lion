import { defineConfig } from "tsdown";

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/cli-contract-kernel.ts",
    "src/host-http.ts",
    "src/host-security.ts",
    "src/loopback-http-kernel.ts",
    "src/osc-kernel.ts",
    "src/osc.ts",
    "src/lua-kernel.ts",
    "src/protocol-kernel.ts",
    "src/client.ts",
    "src/events.ts",
    "src/federation-kernel.ts",
    "src/federation-registry.ts",
    "src/conductor.ts",
    "src/conductor-forms.ts",
    "src/shell-adapter.ts",
    "src/supervision-kernel.ts",
    "src/bridge.ts",
    "src/canvas-controller.ts",
    "src/canvas-element.ts",
    "src/pty-stream-kernel.ts",
    "src/pty-stream-transport.ts",
    "src/vt-kernel.ts",
  ],
  exports: {
    customExports(pkg) {
      pkg["./canvas"] = "./dist/canvas-element.mjs";
      pkg["./conductor.json"] = "./src/conductor.json";
      return pkg;
    },
  },
  dts: true,
});
