import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["f x ++ collect f xs", "collect f xs ++ f x"],
  ["| [] => [[]]", "| [] => []"],
  ["fun ys => (label r,y) :: ys", "fun ys => ys ++ [(label r,y)]"],
  [") (pool z)", ") ((pool z).take 1)"],
  ["ps.map (fun p => (label", "ps.reverse.map (fun p => (label"],
  ["project d z (k r)", "project d b (k r)"],
  ["| none => false", "| none => true"],
  ["decide (n ≤ d)", "decide (n < d)"],
  ["decide (n ≤ d)", "decide (n = d)"],
  [".answer a => [.answer a]", ".answer a => []"],
  ["if p.1 = b ∧", "if p.1 ≠ b ∧"],
  ["within d (price g rank b p.2)", "within d (rank b)"],
  ["= true then emit", "= true ∧ price g rank b p.2 = rank b then emit"],
  ["else []) tab.rows", "else []) (tab.rows.take 1)"],
  ["(plans d) (d+1)", "(plans d) d"],
  ["some d => plans g tab scores d b", "some d => plans g tab scores (d+1) b"],
  ["¬Wins g d b ∧ project", "¬Wins g (d+1) b ∧ project"],
  ["| [] => 1", "| [] => 0"],
  ["counts p.2 * ways", "counts p.2 + ways"],
  ["| start, true => busy", "| start, true => ready"],
  ["true => wait | false => .ret ()", "true => wait | false => wait"],
];

export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-forest-"));
  try {
    const env = { ...process.env, LEAN_PATH: dir };
    for (const [folder, name] of [
      ["unified", "Core"],
      ["signed", "Signed"],
      ["strategy", "Strategy"],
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
    const file = ".lion/proofs/forest/Forest.lean";
    const source = readFileSync(file, "utf8");
    const check = () =>
      execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const results = check();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Forest.${name}' does not depend on any axioms`
    );
    invariant.equal(expected.length, 20);
    invariant.deepEqual(results, expected);
    const compile = (input) =>
      spawnSync("lean", ["-j1", "--stdin"], { env, encoding: "utf8", input });
    for (const [from, to] of faults) {
      invariant.equal(source.split(from).length, 2, from);
      // First require that the altered definition itself elaborates.
      const changed = source.replace(from, to);
      const end = changed.indexOf("\n\n", source.indexOf(from) + to.length);
      invariant.ok(end > 0, from);
      const def = compile(changed.slice(0, end));
      invariant.equal(def.status, 0, `${from}\n${def.stdout}`);
      const bad = compile(changed);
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
