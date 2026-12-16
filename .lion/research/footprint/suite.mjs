// Independent post-discovery control. Run the original suite on the one
// changed registration and reproduce all earlier dependency observations.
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
import { intervention } from "./reuse.mjs";

const here = resolve(import.meta.dirname, "../../proofs/footprint/suite.json");
export function testPackage(live = false) {
  const temp = mkdtempSync(join(tmpdir(), "lion-footprint-"));
  try {
    const files = intervention("marker");
    const path = emit(join(temp, "package"), files);
    const pin = isolated(reference),
      actual = contents(path);
    const diff = [...pin.keys()].filter(
      (k) => !pin.get(k).equals(actual.get(k))
    );
    invariant.deepEqual(diff, ["src/modules/index.ts"]);
    invariant.deepEqual(diff, Object.keys(files));
    invariant.equal(pin.size, actual.size);
    const support = new Map(
      [
        "bun.lock",
        "package.json",
        "vitest.shared.ts",
        "packages/examples/unified-billing-and-contracts.json",
      ].map((f) => [f, readFileSync(f)])
    );
    const old = receipt();
    invariant.deepEqual(compare(support, support), old.inputs.support);
    invariant.deepEqual(compare(pin, pin), old.inputs.pin);
    const inputs = {
      revision,
      bun: Bun.version,
      node: execFileSync("node", ["--version"], { encoding: "utf8" }).trim(),
      support: old.inputs.support,
      pin: old.inputs.pin,
      changed: compare(actual, actual),
      diff,
    };
    if (!live) {
      const saved = JSON.parse(readFileSync(here, "utf8"));
      invariant.deepEqual(saved.inputs, inputs);
      invariant.deepEqual(saved.suite, old.suite);
      invariant.equal(saved.typed, true);
      return saved;
    }
    compile(path);
    const runPackage = `import {createSession} from "./dist/index.mjs";
 import {dependencies} from ${JSON.stringify(resolve(import.meta.dirname, "../reopen/dependencies.mjs"))};
 const r=dependencies(createSession);
 console.log(JSON.stringify({counts:r.counts,unknown:r.unknown}));`;
    const observed = JSON.parse(
      execFileSync(process.execPath, ["-e", runPackage], {
        cwd: path,
        encoding: "utf8",
      })
    );
    const { typed, suite } = run(path, true);
    invariant.deepEqual(suite, old.suite);
    return { inputs, observed, typed, suite };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(testPackage(true)));
}
