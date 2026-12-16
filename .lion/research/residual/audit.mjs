import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["| .ask _ n => n", "| .ask _ _ => 1"],
  ["| .exit _ => 0", "| .exit _ => 1"],
  [
    "if i < width (m.out s) then m.edge s i else s",
    "if i ≤ width (m.out s) then m.edge s i else s",
  ],
  ["then m.edge s i else s", "then m.edge s 0 else s"],
  ["=> run (step m s i) w", "=> run (step m s 0) w"],
  ["i < width (m.out s) ∧ legal", "i ≤ width (m.out s) ∧ legal"],
  [
    "m.out s :: trace (step m s i) w",
    "m.out (step m s i) :: trace (step m s i) w",
  ],
  [
    "∀ w, m.out (run m s w) = m.out (run m t w)",
    "∀ w, m.out (run m s w) = m.out (run m s w)",
  ],
  ["w.length < n → m.out", "w.length ≤ n → m.out"],
  ["r s t → m.out s = m.out t ∧", "r s t → m.out s = m.out s ∧"],
  ["→ r (step m s i) (step m t i)", "→ r (step m s 0) (step m t 0)"],
  ["then count r xs else count r xs + 1", "then count r xs else count r xs"],
  [
    "Within m states.length x y ↔ Same m x y",
    "Within m (states.length - 1) x y ↔ Same m x y",
  ],
  [
    "edge c i := code (m.edge (pick c) i)",
    "edge c i := code (m.edge (pick c) 0)",
  ],
  [
    "∀ s t, code s = code t ↔ Same m s t",
    "∀ s t, code s = code t ↔ m.out s = m.out t",
  ],
  [
    "before, i => if i = 0 then paid else cap",
    "before, i => if i = 0 then failed else cap",
  ],
  ["after, _ => called", "after, _ => paid"],
  ["wait, 1 => pause", "wait, 1 => failed"],
  ["unary => .ask .poll 1", "unary => .ask .poll 2"],
  ["debits xs + 1", "debits xs + 2"],
];

export function proof() {
  const env = { ...process.env, LEAN_PATH: "" };
  const file = ".lion/proofs/residual/Residual.lean";
  const source = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
      .trim()
      .split("\n");
  const results = check();
  const expected = Array.from(
    source.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Residual.${name}' does not depend on any axioms`
  );
  invariant.equal(expected.length, 31);
  invariant.deepEqual(results, expected);
  for (const [from, to] of faults) {
    invariant.equal(source.split(from).length, 2, from);
    const bad = spawnSync("lean", ["-j1", "--stdin"], {
      env,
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
