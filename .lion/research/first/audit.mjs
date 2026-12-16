import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["r w && p w", "r w || p w"],
  ["r w && !p w", "r w && p w"],
  ["r w && !p w", "!p w"],
  ["(q.prune (hit r p))", "(q.prune p)"],
  ["(q.prune (miss r p)) (i+1) xs", "r (i+1) xs"],
  ["(q.prune (miss r p)) (i+1) xs", "(q.prune (miss r p)) i xs"],
  ["emit q none r []", "[]"],
  ["emit q (some (i,a))", "emit q none"],
  ["then (s,g) :: tail else tail", "then (s,g) :: (s,g) :: tail else tail"],
  ["if q.keep g then", "if !q.keep g then"],
  ["q.prune g w = g w", "q.prune g w = q.prune g w"],
  ["g w → q.keep g", "g w → q.keep g ∨ True"],
  ["g w → q.visit g", "g w → q.visit g ∨ True"],
  ["some (i + pre.length,a)", "some (i,a)"],
  ["(7,not),(7,yes)] = some (1,7)", "(7,not),(7,yes)] = some (0,7)"],
  ["(dead : q.visit r = false)", "(dead : q.visit r = true)"],
  ["if a == 9 then .error a", "if a == 7 then .error a"],
];

export function proof() {
  const file = ".lion/proofs/first/First.lean";
  const src = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", [file], { encoding: "utf8" }).trim().split("\n");
  const results = check();
  const expected = Array.from(
    src.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.First.${name}' does not depend on any axioms`
  );
  invariant.equal(expected.length, 15);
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
