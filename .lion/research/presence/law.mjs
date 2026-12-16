import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export function law() {
  const file = ".lion/proofs/presence/Guard.lean";
  const source = readFileSync(file, "utf8");
  const proof = () =>
    execFileSync("lean", [file], { encoding: "utf8" }).trim().split("\n");
  const theorems = proof();
  invariant.equal(theorems.length, 16);
  for (const line of theorems) {
    invariant.match(
      line,
      /^'Lion\.Guard\.[.\w]+' (does not depend on any axioms|depends on axioms: \[(propext|Classical\.choice|Quot\.sound)(, (propext|Classical\.choice|Quot\.sound))*\])$/
    );
  }
  const faults = [
    ["| .null => .null", "| .null => .undef"],
    [
      "source fun v => if test v.val",
      "source fun _ => source fun v => if test v.val",
    ],
    [
      "| .falsity | .zero | .otherFalsy _ => .falsy",
      "| .falsity => .undef\n  | .zero | .otherFalsy _ => .falsy",
    ],
    ["| v => use v", "| .zero => ret .undef\n    | v => use v"],
    ["| .undef | .null => ret .undef", "| .undef => ret .undef"],
    ["s ≠ .undef ∧ s ≠ .null", "s = .truthy"],
    ["| .failed e => .failed e", "| .failed _ => .unavailable"],
    ["| .unavailable => .unavailable", "| .unavailable => k ⟨.undef,trivial⟩"],
    ["(patch i).getD (predict r i)", "predict r i"],
  ];
  for (const [before, after] of faults) {
    invariant.equal(source.split(before).length, 2, before);
    const bad = spawnSync("lean", ["--stdin"], {
      input: source.replace(before, after),
      encoding: "utf8",
    });
    invariant.equal(bad.status, 1, before);
    invariant.match(bad.stdout, /error:/);
  }
  invariant.deepEqual(proof(), theorems);
  return { theorems, mutations: faults.length };
}
if (import.meta.main) {
  console.log(JSON.stringify(law()));
}
