import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
export function audit() {
  const file = ".lion/proofs/sharing/Share.lean";
  const src = readFileSync(file, "utf8");
  const lean = () =>
    execFileSync("lean", [file], { encoding: "utf8" }).trim().split("\n");
  const proof = lean();
  const list = Array.from(
    src.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Share.${name}' does not depend on any axioms`
  );
  invariant.equal(list.length, 17);
  invariant.deepEqual(proof, list);
  const faults = [
    [
      ".test r (expand arg a) (expand arg b)",
      ".test r (expand arg a) (expand arg a)",
    ],
    [
      ".select op (expand arg a) (expand arg b)",
      ".select .orElse (expand arg a) (expand arg b)",
    ],
    [
      ".branch (expand arg g) (expand arg a) (expand arg b)",
      ".branch (expand arg g) (expand arg b) (expand arg a)",
    ],
    ["m.bit (!(m.truth v))", "m.bit (m.truth v)"],
    [
      "| .coalesce => fun v => !(m.present v)",
      "| .coalesce => fun v => !(m.truth v)",
    ],
    [
      "if useRight m p v then eval read b t else (t,.value v)",
      "if useRight m p v then eval read b t else eval read b t",
    ],
    ["bind (eval read b t) (m.compare r x)", "m.compare r x x t"],
    [
      "bind (eval read b t) (m.compare r x)",
      "bind (eval read b s) (m.compare r x)",
    ],
    [
      "| (s,.raised e), _ => (s,.raised e)",
      "| (s,.raised _), _ => (s,.pending)",
    ],
    [
      "| .hole i, s => read i s",
      "| .hole i, s => bind (read i s) fun _ => read i",
    ],
    [
      "| .outer, s => (s+1,.value (.bit false))",
      "| .outer, s => (s+1,.value (.bit true))",
    ],
    [
      "((List.finRange n).map fun i => charge (arg i)).sum + 1",
      "((List.finRange n).map fun i => charge (arg i)).sum",
    ],
    ["((List.finRange n).map fun i => charge (arg i)).sum + 1", "1"],
    ["cost ps + charge p", "charge p"],
    [
      "source.length + definitions ≤ cost programs + definitions",
      "source.length + definitions ≤ cost programs",
    ],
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
