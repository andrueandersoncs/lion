import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { measure, sum } from "../parity/cost.mjs";
import { inventory } from "./inventory.mjs";

const file = ".lion/proofs/requests/Scoped.lean";
const base = ".lion/research/requests/";
function certify() {
  const lean = () => execFileSync("lean", [file], { encoding: "utf8" });
  const output = lean();
  const proof = output.trim().split("\n");
  invariant.equal(proof.length, 23);
  for (const line of proof) {
    invariant.match(
      line,
      /^'Lion\.Scoped\.[.\w]+' does not depend on any axioms$/
    );
  }
  const source = readFileSync(file, "utf8");
  const faults = [
    ["fun _ => .now a", "fun _ => .later fun _ => [a]"],
    [
      "fun o => .later fun d => force p o (edit d)",
      "fun o => .later fun d => force p o d",
    ],
    [
      "fun o => .later fun d => force p o (edit d)",
      "fun _ => .later fun d => run p (edit d)",
    ],
    ["| .later _ => .later (run p)", "| .later q => .later q"],
    [
      ".later fun d => (q d).flatMap fun a => run (k a) d",
      ".later fun d => (q d).flatMap fun a => run (k a) o",
    ],
    [
      ".later fun d => (q d).flatMap fun a => run (k a) d",
      ".later fun d => (q d).reverse.flatMap fun a => run (k a) d",
    ],
    ["if a ∈ seen then fresh seen xs", "if a ∈ seen then a :: fresh seen xs"],
    ["a :: fresh (a :: seen) xs", "a :: fresh seen xs"],
    ["(a, start p o d, d)", "(a, d, d)"],
  ];
  for (const [from, to] of faults) {
    invariant.equal(source.split(from).length, 2, from);
    const bad = spawnSync("lean", ["--stdin"], {
      encoding: "utf8",
      input: source.replace(from, to),
    });
    invariant.equal(bad.status, 1, from);
    invariant.match(bad.stdout, /error:/);
  }
  invariant.equal(lean(), output);
  return { proof, mutations: faults.length };
}
const installed = inventory();
invariant.equal(installed.historical.rows, 1668);
invariant.deepEqual(installed.errors, []);
invariant.equal(installed.controls.length, 5);
invariant.equal(installed.overlap, 81);
invariant.equal(installed.counts.namedCallOverlap, 95);
const cross = JSON.parse(
  execFileSync(process.execPath, [`${base}cross.mjs`], { encoding: "utf8" })
);
invariant.deepEqual(cross, {
  total: 8192,
  one: 0,
  nested: 0,
  missing: 32,
  early: 7008,
  late: 4096,
  scope: 2800,
  stage: 4096,
  changedRows: 0,
  leaks: 0,
  distinct: 0,
  sha256: "6f3d8dd8602b86f34a3be14b223d8e9170ac25b523151d329a6f57621967660f",
});
const written = sum(
  ...["kernel", "lion", "questions"].map((n) =>
    measure(`${n}.mjs`, readFileSync(`${base + n}.mjs`, "utf8"))
  )
);
console.log(JSON.stringify({ installed, cross, written, law: certify() }));
