import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["⟨b :: t.full, t.rest⟩", "⟨t.full, t.rest⟩"],
  ["⟨b :: t.full, t.rest⟩", "⟨b :: t.full, []⟩"],
  ["if k ≤ b.length then offer", "if k < b.length then offer"],
  ["| [], s => next buf s", "| [], s => next [] s"],
  ["(push k sink next [] xs)", "(push k sink next b xs)"],
  ["push k sink next b xs s", "push k sink next [a] xs s"],
  ["| b :: bs, s => offer sink b s", "| b :: bs, s => offer sink [] s"],
  [".send rows t (next t)", ".send rows t (next s)"],
  [".send rows t (.done t (.error e))", ".send rows t (next t)"],
  [
    "| [], buf, s => offer sink buf s",
    "| [], buf, s => if buf.isEmpty then .done s (.ok ()) else offer sink buf s",
  ],
  [
    ".group g t (.done t (.error e))\n    |",
    ".group g t (offer sink buf t (fun u => .done u (.error e)))\n    |",
  ],
  [
    "route (drive src sink route gs) buf xs t",
    "route (drive src sink route gs) buf xs s",
  ],
  [
    "route (drive src sink route gs) buf xs t",
    "route (drive src sink route gs) [] xs t",
  ],
  [
    "route (drive src sink route gs) buf xs t",
    "route (drive src sink route gs) buf xs.reverse t",
  ],
  ["(.send [] 3 (.done 3 (.ok ())))", "(.done 2 (.ok ()))"],
  ["(.send [1,2,3] 3", "(.send [1,2,4] 3"],
];

export function proof() {
  const file = ".lion/proofs/flow/Flow.lean";
  const src = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", [file], { encoding: "utf8" }).trim().split("\n");
  const results = check();
  const expected = Array.from(
    src.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Flow.${name}' does not depend on any axioms`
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
