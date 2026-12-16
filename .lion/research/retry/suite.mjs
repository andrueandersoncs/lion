// GF.RETRY. Every check rebuilds the changed public package. Pass true to
// rerun type checking and the entire pinned suite in the same isolated tree.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  compare,
  contents,
  isolated,
  reference,
  revision,
} from "../parity/build.mjs";
import { receipt } from "../resume/checks.mjs";
import { compile, emit, run } from "../resume/system.mjs";
import { changes } from "./package.mjs";

const here = resolve(import.meta.dirname, "../../proofs/retry/suite.json");
export function suite(live = false, inspect = () => {}) {
  const temp = mkdtempSync(join(tmpdir(), "lion-retry-"));
  try {
    const files = changes();
    const root = join(temp, "package");
    const path = emit(root, files);
    const pin = isolated(reference);
    const actual = contents(path);
    const diff = [...pin.keys()].filter(
      (k) => !pin.get(k).equals(actual.get(k))
    );
    invariant.deepEqual(diff, ["src/logic/database.ts"]);
    invariant.deepEqual(diff, Object.keys(files));
    invariant.equal(pin.size, actual.size);
    const support = new Map(
      [
        "bun.lock",
        "package.json",
        "vitest.shared.ts",
        "packages/examples/unified-billing-and-contracts.json",
      ].map((f) => [f, readFileSync(join(root, f))])
    );
    const old = receipt();
    const inputs = {
      revision,
      bun: Bun.version,
      node: execFileSync("node", ["--version"], { encoding: "utf8" }).trim(),
      support: compare(support, support),
      pin: compare(pin, pin),
      changed: compare(actual, actual),
      diff,
    };
    invariant.deepEqual(inputs.support, old.inputs.support);
    invariant.deepEqual(inputs.pin, old.inputs.pin);
    compile(path);
    const tree = contents(path);
    const dist = new Map(
      [...tree].filter(
        ([key]) => key.startsWith("dist/") || key === "package.json"
      )
    );
    invariant.ok(dist.has("dist/index.mjs") && dist.has("dist/index.d.mts"));
    const built = { all: compare(tree, tree), published: compare(dist, dist) };
    invariant.deepEqual([built.all.files, built.published.files], [469, 57]);
    const result = live
      ? run(path, true)
      : JSON.parse(readFileSync(here, "utf8"));
    if (!live) {
      invariant.deepEqual(result.inputs, inputs);
      invariant.deepEqual(result.built, built);
    }
    invariant.deepEqual(result.suite, old.suite);
    invariant.equal(result.typed, true);
    inspect(root);
    return { inputs, built, typed: result.typed, suite: result.suite };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(suite(true)));
}
