import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { measure, sum } from "../parity/cost.mjs";
import { cross } from "./cross.mjs";
import { comparison } from "./project.mjs";

const scratch = mkdtempSync(join(tmpdir(), "lion-cycle-"));
const file = ".lion/proofs/cycle/Total.lean",
  core = ".lion/proofs/unified";
const env = { ...process.env, LEAN_PATH: scratch };
const faults = [
  ["(∃ t, g.move s t ∧ good t) ∧", "(∃ _ : S, True ∧ True) ∧"],
  [
    "m = Mode.must → ∀ t, g.move s t → good t",
    "m = Mode.must → ∀ t, g.move s t → True",
  ],
  ["| some a => q a\n  | none =>\n", "| some _ => True\n  | none =>\n"],
  [
    "Link g k enter (.inl s) (.inr (enter a))",
    "Link g k enter (.inl s) (.inl s)",
  ],
  ["| after {u v} (move : k.move u v)", "| after {u v} (move : k.move v u)"],
  ["| .inr t => k.result t", "| .inr _ => none"],
  ["I.step c w r v ∧ t = next r", "I.step c v r w ∧ t = next r"],
  ["| 0, _ => False", "| 0, _ => True"],
  ["move s _ := s = false", "move s t := s = false ∧ t = true"],
  ["| .pick, .count _ => True", "| .pick, .count n => n = 0"],
  ["| .count (n+1), .count k => k = n", "| .count (n+1), .count k => k = n+1"],
];
function check() {
  execFileSync(
    "lean",
    ["-R", core, "-o", join(scratch, "Core.olean"), join(core, "Core.lean")],
    { env }
  );
  const src = readFileSync(file, "utf8");
  const lean = () => execFileSync("lean", [file], { encoding: "utf8", env });
  const output = lean();
  const proof = Array.from(
    src.matchAll(/^#print axioms (.+)$/gm),
    (m) => `'Lion.Cycle.${m[1]}' does not depend on any axioms`
  );
  invariant.equal(proof.length, 21);
  invariant.deepEqual(output.trim().split("\n"), proof);
  for (const [before, after] of faults) {
    invariant.equal(src.split(before).length, 2, before);
    const bad = spawnSync("lean", ["--stdin"], {
      env,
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
    bytes: Buffer.byteLength(src),
    lines: src.trimEnd().split("\n").length,
  };
}
try {
  const results = cross(),
    publicStudy = comparison();
  invariant.equal(results.yes, 1521);
  invariant.equal(results.no, 2853);
  invariant.equal(results.blocked, 135);
  invariant.equal(results.mismatch, 2070);
  invariant.equal(Object.keys(publicStudy.rows).length, 15);
  const cost = sum(
    ...["questions", "evidence"].map((n) =>
      measure(
        `${n}.mjs`,
        readFileSync(join(import.meta.dirname, `${n}.mjs`), "utf8")
      )
    )
  );
  console.log(JSON.stringify({ results, publicStudy, cost, law: check() }));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
