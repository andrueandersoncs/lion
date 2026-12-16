import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
export function audit() {
  const file = ".lion/proofs/authority/Authority.lean";
  const src = readFileSync(file, "utf8");
  const lean = () =>
    execFileSync("lean", [file], { encoding: "utf8" }).trim().split("\n");
  const proof = lean();
  const list = Array.from(
    src.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Authority.${name}' does not depend on any axioms`
  );
  invariant.equal(list.length, 22);
  invariant.deepEqual(proof, list);
  const faults = [
    ["L x ∧ Require L obs R (obs x)", "(L x ∨ True) ∧ Require L obs R (obs x)"],
    ["∀ y, L y → obs y = o → R y", "∀ y, L y → obs y = o → L y"],
    ["∀ y, L y → obs y = o → R y", "∀ y, L y → True → R y"],
    ["obs y = obs x → test y", "obs y = obs x → test x"],
    ["∀ x, L x → Q (child x) → R x", "∀ x, L x → R x → Q (child x)"],
    ["L x ∧ child x = y", "L x ∧ child x = child x"],
    [
      "let available := rows.filter check",
      "let available := rows.filter (fun x => !check x)",
    ],
    ["p x ∧ Every p xs", "p x ∧ True"],
    ["xs ≠ [] ∧ Every p xs", "True ∧ Every p xs"],
    ["(basis x,statement x)", "(statement x,statement x)"],
    ["(basis x,statement x)", "(basis x,basis x)"],
    ["⟨x.evidence,x.claim,x.evidence⟩", "⟨x.world,x.claim,x.evidence⟩"],
    ["x.evidence = x.claim", "x.evidence = true ∧ x.claim = true"],
  ];
  for (const [a, b] of faults) {
    invariant.equal(src.split(a).length, 2);
    const bad = spawnSync("lean", ["--stdin"], {
      encoding: "utf8",
      input: src.replace(a, b),
    });
    invariant.equal(bad.status, 1);
    invariant.match(bad.stdout, /error:/);
    invariant.doesNotMatch(
      bad.stdout,
      /unknown identifier|unexpected token|unknown constant/i
    );
  }
  invariant.deepEqual(lean(), proof);
  return {
    proof,
    rejected: faults.length,
    bytes: Buffer.byteLength(src),
    lines: src.trimEnd().split("\n").length,
  };
}
