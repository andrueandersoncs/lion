// Cause a single erroneous rule for denial in the actual source distribution.
// Even if two judges agree, there is a concrete numerical witness against them.
import invariant from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evalLionSync } from "@lionlang/core";
import { isFalseConstant } from "../../../packages/core/src/logic/certificate-kernel.ts";
import { isFalseConstantConstraint } from "../../../packages/core/src/logic/dpll-t-kernel.ts";
import { assemble, emit } from "./system.mjs";

const claim = { sum: {}, constant: 0, relation: ">=" };
const check = [
  "proof/valid?",
  [
    "quote",
    {
      kind: "linear",
      constraints: [claim],
      steps: [{ from: [[0, 1]], tightened: false }],
    },
  ],
];
const expression = `import {isFalseConstantConstraint as wire} from "./packages/core/src/logic/dpll-t-kernel.ts";
import {isFalseConstant as line} from "./packages/core/src/logic/certificate-kernel.ts";
import {evalLionSync} from "./packages/core/src/index.ts";
console.log(JSON.stringify([wire(${JSON.stringify(claim)}),line(">=",0n),evalLionSync(${JSON.stringify(check)})]))`;
function read(file) {
  return readFileSync(file, "utf8");
}
function inspect(dir, data) {
  const { files, pack } = data;
  const key = "law-signs.mjs";
  const law = files[key].replace("7 ^ m", "m === 6 ? 3 : 7 ^ m");
  invariant.notEqual(law, files[key]);
  const { target } = emit(dir, { ...data, files: { ...files, [key]: law } });
  const affected = Object.keys(pack.input)
    .filter((file) => read(join(target, file)) !== read(file))
    .sort();
  invariant.deepEqual(affected, [
    "packages/core/src/logic/smt.ts",
    "specs/certificate-kernel.lion.json",
    "specs/dpll-t-kernel.lion.json",
  ]);
  const run = (...args) =>
    spawnSync(process.execPath, ["--no-install", ...args], {
      cwd: target,
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
    });
  const attempt = run("cold.mjs");
  invariant.equal(attempt.status, 1, attempt.stderr.slice(-300));
  invariant.match(
    attempt.stderr,
    /certificate-kernel\.lion\.json .*isFalseConstant soundness.*failed \(proved=false, proof\/valid\?=false\)/
  );
  const comparison = run("-e", expression);
  invariant.equal(comparison.status, 0, comparison.stderr.slice(-300));
  const before = [
    isFalseConstantConstraint(claim),
    isFalseConstant(">=", 0n),
    evalLionSync(check),
  ];
  const after = JSON.parse(comparison.stdout);
  invariant.deepEqual(before, [false, false, false]);
  invariant.deepEqual(after, [true, true, true]);
  return { affected, before, after, stopped: true };
}
export function fault(data = assemble()) {
  const dir = mkdtempSync(join(tmpdir(), "sign-reject-"));
  try {
    return inspect(dir, data);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(fault()));
}
