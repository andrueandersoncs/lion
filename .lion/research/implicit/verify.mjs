import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { evalLionSync } from "@lionlang/core";
import { stdlib } from "@lionlang/core/modules";
import { omissions, witness } from "./controls.mjs";
import { analyze } from "./score.mjs";
import { system } from "./system.mjs";

function proof() {
  const file = ".lion/proofs/implicit/Inference.lean";
  const orig = readFileSync(file, "utf8");
  const lean = () => execFileSync("lean", [file], { encoding: "utf8" });
  const output = lean();
  const printed = Array.from(
    orig.matchAll(/^#print axioms (.+)$/gm),
    (m) => `'Lion.Inference.${m[1]}' does not depend on any axioms`
  );
  invariant.equal(printed.length, 12);
  invariant.deepEqual(output.trim().split("\n"), printed);
  const faults = [
    ["| .falsy => fun v => !(h.truth v)", "| .falsy => h.truth"],
    ["| .present => h.present", "| .present => h.truth"],
    [
      "eval h first fun v => if accepts h p v then k v else resume h p rest k",
      "resume h p rest k",
    ],
    [
      "eval h item fun v => if accepts h p v then k v else resume h p rest k",
      "eval h item fun _ => resume h p rest k",
    ],
    ["(fill a (0 :: atPath) x)", "(fill a atPath x)"],
    ["(fillRest a path (n+1) xs)", "(fillRest a path n xs)"],
    ["(over i).getD (predict raw i)", "predict raw i"],
    [
      "then none else some (actual i)",
      "then some (actual i) else some (actual i)",
    ],
    ["then none else some (actual i)", "then none else some (predict raw i)"],
    ["| none, _ => ([none], none)", "| none, k => k .zero"],
    ["if j = i then none else over j", "if j = i then over j else none"],
  ];
  for (const [before, after] of faults) {
    invariant.equal(orig.split(before).length, 2);
    const bad = spawnSync("lean", ["--stdin"], {
      encoding: "utf8",
      input: orig.replace(before, after),
    });
    invariant.equal(bad.status, 1);
    invariant.match(bad.stdout, /error:/);
  }
  invariant.equal(lean(), output);
  return {
    printed,
    rejected: faults.length,
    lines: orig.trimEnd().split("\n").length,
    bytes: Buffer.byteLength(orig),
  };
}

const data = analyze();
const { programs, shared, ...scores } = data;
const { reference, cost, core, tool, counts } = scores;
invariant.equal(reference.nodes, 580_803);
invariant.equal(reference.branches, 16_011);
invariant.equal(
  cost.branches + core.before.edges + tool.before.edges,
  reference.branches + scores.compiler.raw.branches
);
invariant.equal(
  counts.override + counts.implicit,
  core.before.groups + tool.before.groups
);
const evidence = system(data);
invariant.equal(evidence.report.checked.files, 469);
invariant.equal(evidence.complete.files, 497);
invariant.equal(evidence.report.published.files, 57);
invariant.equal(evidence.execution.mismatches, 0);
const surface = evalLionSync(
  ["object/call-method", ["lambda", ["a"], "a"], "toString"],
  { environment: stdlib }
);
invariant.equal(typeof surface, "string");
invariant.ok(surface.length > 10);
const controls = {
  witness: witness(),
  omissions: omissions(programs),
  reflection: surface.length,
};
console.log(JSON.stringify({ scores, evidence, controls, proof: proof() }));
