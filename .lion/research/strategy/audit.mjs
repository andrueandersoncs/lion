import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["∀ w, g.holds b w → g.goal w a", "∃ w, g.holds b w ∧ g.goal w a"],
  ["∀ w, g.holds b w → ∃ r v,", "∃ w, g.holds b w ∧ ∃ r v,"],
  ["∀ pair ∈ g.groups b c, ok pair.2", "∃ pair ∈ g.groups b c, ok pair.2"],
  ["| 0, .call _ _ => False", "| 0, .call _ _ => True"],
  ["| 0, _ => False", "| 0, _ => True"],
  ["if r = row.1 then t else k r", "if r = row.1 then k r else t"],
  ["| .answer _ => []", "| .answer _ => [.pos b]"],
  [".map fun p => .pos p.2", ".map fun p => .neg p.2"],
  [".map fun p => .pos p.2", ".map fun _ => .pos b"],
  [
    "def empty : Signed.Val B := fun _ => false",
    "def empty : Signed.Val B := fun _ => true",
  ],
  ["if a ≤ b then b else a", "if a ≤ b then a else b"],
  ["larger (a+1) b", "larger a b"],
  ["| _, _ => none", "| _, _ => some 0"],
  ["| .answer _ => some 0", "| .answer _ => some 1"],
  ["e, rank b = some e ∧ e ≤ d", "e, rank b = some e ∧ e ≥ d"],
  ["x = some d ∧ d < k", "x = some d ∧ d ≤ k"],
  ["| some d => some d", "| some _ => some k"],
  ["if seen (k+1) then some k else none", "if seen k then some k else none"],
  ["step _ w _ v := w = true ∧ w = v", "step _ w _ v := w = w ∧ w = v"],
  ["[((),false),((),true)] = some 4", "[((),false),((),true)] = some 1"],
];

export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-strategy-"));
  try {
    const env = { ...process.env, LEAN_PATH: dir };
    for (const [folder, name] of [
      ["unified", "Core"],
      ["signed", "Signed"],
    ]) {
      execFileSync(
        "lean",
        [
          "-j1",
          "-o",
          join(dir, `${name}.olean`),
          `.lion/proofs/${folder}/${name}.lean`,
        ],
        { env }
      );
    }
    const file = ".lion/proofs/strategy/Strategy.lean";
    const source = readFileSync(file, "utf8");
    const check = () =>
      execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const results = check();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Strategy.${name}' does not depend on any axioms`
    );
    invariant.equal(expected.length, 25);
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
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
