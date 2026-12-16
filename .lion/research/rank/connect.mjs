import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["| .pos a => .pos a", "| .pos a => .neg a"],
  ["| .neg a => .neg a", "| .neg a => .pos a"],
  ["fun a => p a = true", "fun a => p a = false"],
  ["| [], _ => []", "| [], _ => [[]]"],
  ["if c.head = a", "if c.head ≠ a"],
  [
    "c.body.map translate :: rules cs a",
    "c.body.reverse.map translate :: rules cs a",
  ],
  [
    "c.body.map translate :: rules cs a",
    "(c.body.take 1).map translate :: rules cs a",
  ],
  [
    "c.body.map translate :: rules cs a",
    "rules cs a ++ [c.body.map translate]",
  ],
  ["c.body.map translate :: rules cs a", "[c.body.map translate]"],
  ["if scores.P b ≤ n", "if scores.P b < n"],
  ["if scores.P b ≤ n", "if scores.P b ≤ n+1"],
  ["then some (scores.P b - 1)", "then some (scores.P b)"],
  ["then some (scores.P b - 1)", "then some (scores.P b - 2)"],
  ["(scores.P b - 1) else none", "(scores.P b - 1) else some 0"],
];
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-rank-"));
  try {
    const env = { ...process.env, LEAN_PATH: dir };
    for (const [folder, name] of [
      ["unified", "Core"],
      ["signed", "Signed"],
      ["strategy", "Strategy"],
      ["rank", "Local"],
      ["rank", "Bridge"],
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
    const file = ".lion/proofs/rank/Connect.lean";
    const source = readFileSync(file, "utf8");
    const check = () =>
      execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const results = check();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Rank.Connect.${name}' does not depend on any axioms`
    );
    invariant.equal(expected.length, 18);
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
        /error: .*type mismatch|error: tactic 'rfl' failed/i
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
