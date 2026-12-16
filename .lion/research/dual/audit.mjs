import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["if x == u then y else x", "if x == u then x else y"],
  ["f b u = b", "f b u = u"],
  ["f b b = b", "f b b = u"],
  ["| none => u", "| none => !u"],
  ["| some _ => !u", "| some _ => u"],
  ["if b == u then first u xs else some a", "if b == u then none else some a"],
  ["let hit := b != u", "let hit := b == u"],
  ["if hit &&", "if true &&"],
  ["| .full => false) then", "| .full => true) then"],
  ["scan h m u xs t", "scan h m u xs s"],
  ["⟨tail.state, (a, .ok b) :: tail.log,", "⟨t, (a, .ok b) :: tail.log,"],
  ["(a, .ok b) :: tail.log", "tail.log"],
  [".ok (if hit then some a else later)", ".ok later"],
  ["[(a, .error e)], .error e", "[(a, .error e)], .ok none"],
  [
    "| .error e => .error e\n          | .ok later",
    "| .error _ => .ok (some a)\n          | .ok later",
  ],
  [
    "(4,.ok true), (5,.ok true)], .ok (some 4)",
    "(4,.ok true), (5,.ok true)], .ok (some 5)",
  ],
];

export function proof() {
  const file = ".lion/proofs/dual/Dual.lean";
  const src = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", [file], { encoding: "utf8" }).trim().split("\n");
  const results = check();
  const expected = Array.from(
    src.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Dual.${name}' does not depend on any axioms`
  );
  invariant.equal(expected.length, 12);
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
