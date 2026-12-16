import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const receipt = () =>
  JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, "../../proofs/resume/tests.json"),
      "utf8"
    )
  );

export function validate(inputs, result) {
  invariant.deepEqual(result.inputs, inputs);
  invariant.equal(result.typed, true);
  invariant.deepEqual(result.suite, {
    tests: 1144,
    files: 170,
    names: "8f0d999949da004277c9d661a20a2a1ac2413bcf468b58009022ec9001a24a9e",
  });
  invariant.equal(inputs.package.files, 413);
  invariant.equal(
    inputs.common.files + inputs.diff.length,
    inputs.package.files
  );
  invariant.notEqual(inputs.pin.sha256, inputs.package.sha256);
  return result.suite;
}
