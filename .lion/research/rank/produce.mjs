import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["| [] => top", "| [] => 0"],
  ["min (f y) (low f top ys)", "max (f y) (low f top ys)"],
  ["| [] => 0\n  | y :: ys => max", "| [] => 1\n  | y :: ys => max"],
  ["max (f y) (high f ys)", "min (f y) (high f ys)"],
  ["high (cost t) c + 1", "high (cost t) c + 2"],
  ["high (cost t) c + 1", "high (opposite t) c + 1"],
  ["(n + 1) (r a)", "(n + 2) (r a)"],
  ["  high (low (opposite t) (n+1))", "  high (low (cost t) (n+1))"],
  ["  high (low (opposite t) (n+1))", "  high (low (opposite t) n)"],
  ["yes r n t,no r n t", "no r n t,yes r n t"],
  ["if no r n t a = t.N a", "if no r n t a = t.P a"],
  ["then t.height a else k+1", "then k+1 else t.height a"],
  ["then t.height a else k+1", "then t.height a else k"],
  [
    "0 => ⟨fun _ => 0, fun _ => 0, fun _ => 0⟩",
    "0 => ⟨fun _ => 0, fun _ => 1, fun _ => 0⟩",
  ],
  [
    "0 => ⟨fun _ => 0, fun _ => 0, fun _ => 0⟩",
    "0 => ⟨fun _ => 0, fun _ => 0, fun _ => 1⟩",
  ],
  ["| k+1 => next r n k (seq r n k)", "| k+1 => next r n (k+1) (seq r n k)"],
  ["(t.P a + t.N a) + weight t as", "t.P a + weight t as"],
];
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-rank-"));
  try {
    const env = { ...process.env, LEAN_PATH: dir };
    for (const [folder, name] of [["rank", "Local"]]) {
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
    const file = ".lion/proofs/rank/Produce.lean";
    const source = readFileSync(file, "utf8");
    const check = () =>
      execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const results = check();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Rank.Produce.${name}' does not depend on any axioms`
    );
    invariant.equal(expected.length, 20);
    invariant.deepEqual(results, expected);
    const compile = (input) =>
      spawnSync("lean", ["-j1", "--stdin"], { env, encoding: "utf8", input });
    for (const [from, to] of faults) {
      invariant.equal(source.split(from).length, 2, from);
      const changed = source.replace(from, to);
      // Check the declaration in isolation, including its inferred parameters.
      const end = source.indexOf("\n\n", source.indexOf(from) + from.length);
      invariant.ok(end > 0, from);
      const prefix = source.slice(0, end);
      const name = Array.from(prefix.matchAll(/^def (\w+)/gm)).at(-1)[1];
      const inspect = `${prefix}\n#check @${name}\n`;
      const original = compile(inspect);
      invariant.equal(original.status, 0, from);
      const def = compile(inspect.replace(from, to));
      invariant.equal(def.status, 0, `${from}\n${def.stdout}`);
      invariant.equal(def.stdout, original.stdout, from);
      const bad = compile(changed);
      invariant.equal(bad.status, 1, from);
      invariant.match(
        bad.stdout,
        /error: .*type mismatch|error: tactic 'rfl' failed|error: .*failed|error: .*alternative|error: dependent elimination|error: .*no cases|error: .*unsolved goals/i
      );
      invariant.doesNotMatch(
        bad.stdout,
        /unknown identifier|unexpected token|unknown constant|termination proof|maximum recursion depth|timeout/i,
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
