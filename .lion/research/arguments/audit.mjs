import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["| [x] => some x", "| x :: _ => some x"],
  ["| [x] => some x", "| [_] => none"],
  ["width ss + 1", "width ss + 2"],
  [
    "then erase ss xs else x :: erase ss xs",
    "then x :: erase ss xs else erase ss xs",
  ],
  ["| [], _ :: _ => none", "| [], _ :: _ => some []"],
  ["| [] => none\n      | a :: rest", "| [] => some []\n      | a :: rest"],
  [
    "(fill ref ss xs).map (List.cons (ref id))",
    "(fill ref ss xs).map (fun t => t ++ [ref id])",
  ],
  [
    "(fill ref ss rest).map (List.cons a)",
    "(fill ref ss rest).map (fun t => t ++ [a])",
  ],
  ["given.length = slots.length then", "given.length ≤ slots.length then"],
  ["then some given else", "then some given.reverse else"],
  ["x = ref id) ∧ Fits", "x = x) ∧ Fits"],
  ["r a = r b → a = b", "r a = r b → r a = r b"],
  ["(build original) (build out)", "(build original) (build out.reverse)"],
  ["| leaf (x : A) : Restored ref x x", "| leaf (x y : A) : Restored ref x y"],
  ["expand id [[2]] [1] = some [1]", "expand id [[2]] [1] = some [2]"],
  ["[9] = some [9,2]", "[9] = some [2,9]"],
];

export function proof() {
  const file = ".lion/proofs/arguments/Arguments.lean";
  const src = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", [file], { encoding: "utf8" }).trim().split("\n");
  const results = check();
  const expected = Array.from(
    src.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Arguments.${name}' does not depend on any axioms`
  );
  invariant.equal(expected.length, 14);
  invariant.deepEqual(results, expected);
  for (const [from, to] of faults) {
    invariant.equal(src.split(from).length, 2, from);
    const bad = spawnSync("lean", ["--stdin"], {
      encoding: "utf8",
      input: src.replace(from, to),
    });
    invariant.equal(bad.status, 1, from);
    invariant.match(bad.stdout, /error:/);
    invariant.doesNotMatch(
      bad.stdout,
      /unknown identifier|unexpected token|unknown constant|termination proof/i
    );
  }
  invariant.deepEqual(check(), results);
  return {
    proof: results,
    rejected: faults.length,
    bytes: Buffer.byteLength(src),
    lines: src.trimEnd().split("\n").length,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
