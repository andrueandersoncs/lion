import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["∀ x, old x → more x", "∀ x, more x → old x"],
  ["∀ x, old x → more x", "∀ x, ¬old x → more x"],
  ["k ≤ cost h", "cost h ≤ k"],
  ["k ≤ cost h", "k < cost h"],
  ["Recovers ok b h → k", "Recovers ok b (fun i => ¬h i) → k"],
  ["cost → ¬Recovers more b h", "cost → Recovers more b h"],
  ["Cheapest old b h cost", "Cheapest old b (fun i => ¬h i) cost"],
  ["old x ∨ x = r", "old x ∨ x ≠ r"],
  ["old x ∨ x = r", "old r ∨ x = r"],
  ["held j ∨ j = i", "held j ∨ j ≠ i"],
  ["held j ∨ j = i", "held i ∨ j = i"],
  [
    "def only (x : Bool → Bool) := x = pair false",
    "def only (x : Bool → Bool) := x = pair true",
  ],
  [
    "def flip := edit (pair false) false true",
    "def flip := edit (pair false) true true",
  ],
  ["def left (i : Bool) := i = false", "def left (i : Bool) := i = true"],
];
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-rival-"));
  try {
    const env = { ...process.env, LEAN_PATH: dir };
    execFileSync(
      "lean",
      [
        "-j1",
        "-o",
        join(dir, "Choice.olean"),
        ".lion/proofs/parity/Choice.lean",
      ],
      { env }
    );
    const file = ".lion/proofs/rival/Rival.lean";
    const source = readFileSync(file, "utf8");
    const check = () =>
      execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const results = check();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Rival.${name}' does not depend on any axioms`
    );
    invariant.equal(expected.length, 19);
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
