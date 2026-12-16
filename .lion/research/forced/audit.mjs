import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["∃ w, see w = o", "∃ w, see w ≠ o"],
  ["∀ w, see w = o → allow w a", "∃ w, see w = o ∧ allow w a"],
  ["see w = o → allow w a", "see w = o → allow w (!a)"],
  ["∀ w, allow w (p (see w))", "∀ w, allow w (!p (see w))"],
  [
    "def Total := ∀ o, Live see o → ∃ a,",
    "def Total := ∀ o, Live see o → ∀ a,",
  ],
  ["∀ o, Live see o → q o = p o", "∀ o, (Live see o ∨ True) → q o = p o"],
  ["∃ o, Live see o ∧ p o ≠ q o", "∃ o, Live see o ∧ p o = q o"],
  ["∃ o, Live see o ∧ ¬∃ a,", "∃ o, Live see o ∧ ¬∀ a,"],
  ["Common see allow o b → b = a", "Common see allow o b → b = (!a)"],
  ["then false else true", "then true else false"],
  ["def Forces := ok base ∧", "def Forces := (¬ok base) ∧"],
  [
    "Choice.Agrees base held x → ∀ i",
    "Choice.Agrees base (fun i => ¬held i) x → ∀ i",
  ],
  ["Choice.edit base i (!base i)", "Choice.edit base i (base i)"],
  ["ok (Choice.edit base i (!base i))", "¬ok (Choice.edit base i (!base i))"],
  [
    "matchBit (w a : Bool) := w = a",
    "matchBit (w a : Bool) := w = a ∨ a = false",
  ],
  ["w = false ∨ a = false", "w = false ∨ a = true"],
];
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-forced-"));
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
    const file = ".lion/proofs/forced/Forced.lean";
    const source = readFileSync(file, "utf8");
    const check = () =>
      execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const results = check();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Forced.${name}' does not depend on any axioms`
    );
    invariant.equal(expected.length, 28);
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
