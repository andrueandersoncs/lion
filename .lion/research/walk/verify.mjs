import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { check } from "../cycle/native.mjs";
import { workloads } from "./bench.mjs";
import { costs } from "./cost.mjs";
import { cross } from "./cross.mjs";
import { emit } from "./emit.mjs";
import { graphs } from "./graphs.mjs";
import { ordered as initial } from "./initial.mjs";
import { ordered } from "./progress.mjs";

const root = ".lion/proofs/walk/";
function audit() {
  const file = `${root}Order.lean`;
  const src = readFileSync(file, "utf8");
  const lean = () => execFileSync("lean", [file], { encoding: "utf8" });
  const output = lean();
  const proof = Array.from(
    src.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => {
      let suffix = "does not depend on any axioms";
      if (["scanCorrect", "bucket"].includes(name)) {
        suffix = "depends on axioms: [propext]";
      }
      if (
        ["reconstruct", "stackOrder", "agreement", "Controls.trace"].includes(
          name
        )
      ) {
        suffix = "depends on axioms: [propext, Quot.sound]";
      }
      return `'Lion.Walk.${name}' ${suffix}`;
    }
  );
  invariant.equal(proof.length, 16);
  invariant.deepEqual(output.trim().split("\n"), proof);
  const faults = [
    [
      "root x ≠ root y → finish (root y) < finish (root x)",
      "root x ≠ root y → finish (root x) < finish (root y)",
    ],
    ["E y x → live y → Flood", "E y x → True → Flood"],
    ["E y x → live y → Flood", "E x y → live y → Flood"],
    [
      "∀ x, live x → finish x ≤ finish s) (v : V)",
      "∀ x, live x → finish s ≤ finish x) (v : V)",
    ],
    ["fun v => live v && !(hit v)", "fun v => !(hit v)"],
    ["if hit v then s else rest.label v", "if hit v then v else rest.label v"],
    [
      "scan visit post.reverse (fun _ => true)",
      "scan visit post (fun _ => true)",
    ],
    [
      "(groups.roots.map (fun r => (rows r).reverse)).reverse",
      "groups.roots.map (fun r => (rows r).reverse)",
    ],
    [
      "(groups.roots.map (fun r => (rows r).reverse)).reverse",
      "(groups.roots.map (fun r => rows r)).reverse",
    ],
    ["then rows r ++ [x] else", "then x :: rows r else"],
    ["Pops root (row ++ stack)", "Pops root (stack ++ row)"],
    ["Pops root (x :: stack)", "Pops root (stack ++ [x])"],
  ];
  for (const [before, after] of faults) {
    invariant.equal(src.split(before).length, 2, before);
    const bad = spawnSync("lean", ["--stdin"], {
      encoding: "utf8",
      input: src.replace(before, after),
    });
    invariant.equal(bad.status, 1);
    invariant.match(bad.stdout, /error:/);
  }
  invariant.equal(lean(), output);
  return {
    proof,
    rejected: faults.length,
    lines: src.trimEnd().split("\n").length,
    bytes: Buffer.byteLength(src),
  };
}
function receipts() {
  const samples = workloads();
  const series = [];
  for (const name of ["initial", "reuse"]) {
    const items = JSON.parse(readFileSync(`${root + name}.json`, "utf8"));
    invariant.equal(items.length, samples.length);
    for (const [i, { n, scenario, s, o }] of samples.entries()) {
      const row = items[i];
      invariant.deepEqual([row.n, row.scenario], [n, scenario]);
      const ref = JSON.stringify(check(s, o));
      invariant.equal(ref, JSON.stringify(ordered(s, o)));
      invariant.equal(ref, JSON.stringify(initial(s, o)));
      invariant.equal(
        row.digest,
        createHash("sha256").update(ref).digest("hex")
      );
      for (const times of [row.old, row.next]) {
        invariant.equal(times.length, 3);
        invariant.ok(times.every((x) => Number.isFinite(x) && x > 0));
        invariant.deepEqual(
          times,
          times.toSorted((a, b) => a - b)
        );
      }
    }
    series.push(items);
  }
  return series;
}
const checkGraphs = graphs();
invariant.ok(checkGraphs.all);
const reports = cross();
invariant.equal(reports.positive + reports.negative, 4374);
const cost = costs();
invariant.equal(cost.candidate.js.nodes, 1557);
invariant.equal(cost.production.js.nodes, 2441);
console.log(
  JSON.stringify({
    checkGraphs,
    reports,
    cost,
    visits: emit(),
    law: audit(),
    archive: receipts(),
  })
);
