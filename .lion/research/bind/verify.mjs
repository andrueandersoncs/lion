import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { census } from "./census.mjs";
import { control } from "./control.mjs";
import { palette } from "./palette.mjs";
import { audit } from "./rename.mjs";

const file = ".lion/proofs/bind/Bind.lean";
const src = readFileSync(file, "utf8");
const lean = () => execFileSync("lean", [file], { encoding: "utf8" });
const output = lean();
const proof = Array.from(
  src.matchAll(/^#print axioms (.+)$/gm),
  (m) => `'Lion.Bind.${m[1]}' does not depend on any axioms`
);
invariant.equal(proof.length, 9);
invariant.deepEqual(output.trim().split("\n"), proof);
const faults = [
  [
    "if missing x then some (exit x) else none",
    "if missing x then none else some (exit x)",
  ],
  ["| some out => out", "| some _ => otherwise ()"],
  ["| .failed e s => .failed e s", "| .failed _ s => .stopped s"],
  [
    "demand i x := reach i (.returned x.1 x.2) && test i x",
    "demand i x := test i x",
  ],
  [
    "demand i x := reach i (.returned x.1 x.2) && test i x",
    "demand i x := reach i (.returned x.1 x.2)",
  ],
  [
    "if tag i = key ∧ family.demand i x = true",
    "if tag i = tag i ∧ family.demand i x = true",
  ],
  ["if tag i = key ∧ family.demand i x = true", "if tag i = key ∧ true = true"],
  ["then family.required i x", "then fallback"],
  ["fun x => .returned true (bit :: x.2)", "fun x => .returned true x.2"],
];
for (const [before, after] of faults) {
  invariant.equal(src.split(before).length, 2);
  const bad = spawnSync("lean", ["--stdin"], {
    encoding: "utf8",
    input: src.replace(before, after),
  });
  invariant.equal(bad.status, 1);
  invariant.match(bad.stdout, /error:/);
}
invariant.equal(lean(), output);
const data = census();
const count = palette(data.all);
invariant.equal(count.types, 9);
invariant.equal(count.defaultHits, 124);
const run = control();
const renaming = await audit();
invariant.equal(renaming.core.groups + renaming.tool.groups, 3905);
invariant.equal(renaming.core.hits + renaming.tool.hits, 3125);
console.log(
  JSON.stringify({ proof, rejected: faults.length, data, count, run, renaming })
);
