import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["both x y w := x w && y w", "both x y w := x w || y w"],
  ["either x y w := x w || y w", "either x y w := x w && y w"],
  ["flip x w := !(x w)", "flip x w := x w"],
  ["| .neg a => o.flip (q a)", "| .neg a => o.flip (p a)"],
  ["| .pos a => p a", "| .pos a => q a"],
  ["| [] => o.bit true", "| [] => o.bit false"],
  ["| [], a => p a", "| [], a => o.bit false"],
  ["if c.head = a then o.either", "if c.head ≠ a then o.either"],
  ["| 0 => facts", "| 0 => q"],
  ["inner o cs facts b.hi n,", "inner o cs facts b.lo n,"],
  ["inner o cs facts b.lo n⟩", "inner o cs facts b.hi n⟩"],
  ["fun _ => o.bit true⟩", "fun _ => o.bit false⟩"],
  ["test o b.lo b.hi", "test o b.lo b.lo"],
  ["test o b.hi b.lo", "test o b.hi b.hi"],
  ["Same x.lo y.lo ∧ Same x.hi y.hi", "Same x.lo y.lo ∧ Same x.hi x.hi"],
  ["count as (fun a => !b.hi a)", "count as b.hi"],
  ["step scalar (meet z b.hi) b.lo cs) z", "step scalar b.hi b.lo cs) z"],
  [
    "step scalar (meet z b.hi) b.lo cs) z",
    "step scalar (meet z b.hi) b.hi cs) z",
  ],
  ["Sub f z ∧ Sub (step scalar", "Sub z z ∧ Sub (step scalar"],
  [
    "∀ z, Complement cs f b z → Sub b.hi z\n",
    "∀ z, Complement cs f b z → Sub z z\n",
  ],
  [
    "(run scalar absence empty 2 2).lo true = true",
    "(run scalar absence empty 2 2).lo true = false",
  ],
  ["⟨true,[.neg true]⟩", "⟨true,[.pos true]⟩"],
];

export function proof() {
  const file = ".lion/proofs/signed/Signed.lean";
  const source = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", ["-j1", file], { encoding: "utf8" })
      .trim()
      .split("\n");
  const results = check();
  const expected = Array.from(
    source.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Signed.${name}' does not depend on any axioms`
  );
  invariant.equal(expected.length, 35);
  invariant.deepEqual(results, expected);
  for (const [from, to] of faults) {
    invariant.equal(source.split(from).length, 2, from);
    const bad = spawnSync("lean", ["-j1", "--stdin"], {
      encoding: "utf8",
      input: source.replace(from, to),
    });
    invariant.equal(bad.status, 1, from);
    invariant.match(bad.stdout, /error:/);
    invariant.doesNotMatch(
      bad.stdout,
      /unknown identifier|unexpected token|unknown constant|termination proof/i,
      from
    );
  }
  invariant.deepEqual(check(), results);
  return {
    proof: results,
    rejected: faults.length,
    bytes: Buffer.byteLength(source),
    lines: source.trimEnd().split("\n").length,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
