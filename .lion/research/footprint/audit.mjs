import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["r x y → f x = f y", "¬r x y → f x = f y"],
  ["same x y → Path e x y", "¬same x y → Path e x y"],
  ["decide (Path e a x)", "decide (Path e a x) || true"],
  ["r x v ∧ r v y", "r x v ∨ r v y"],
  ["r x y ∨ (r x v", "r x x ∨ (r x v"],
  ["v :: vs => close (via r v) vs", "_ :: vs => close r vs"],
  ["x = y ∨ e x y", "x ≠ y ∨ e x y"],
  ["e x y ∨ e y x", "e x y ∨ e x y"],
  ["∀ i, keep i → r x i = r y i", "∀ i, ¬keep i → r x i = r y i"],
  ["∀ i, keep i → r x i = r y i", "∀ i, keep i → r x i ≠ r y i"],
  ["r x i ≠ r y i ∧ ∀ j, j ≠ i", "r x i = r y i ∧ ∀ j, j ≠ i"],
  ["r x i ≠ r y i ∧ ∀ j, j ≠ i", "r x i ≠ r y i ∧ ∀ j, j = i"],
  ["allow x y ∧ ∃ i, ¬keep i", "allow x y ∧ ∃ i, keep i"],
  ["allow x y ∧ ∃ i, ¬keep i", "(allow x y ∧ allow y x) ∧ ∃ i, ¬keep i"],
  ["allow x y ∧ ∃ i, ¬keep i", "¬allow x y ∧ ∃ i, ¬keep i"],
  ["g x ≠ g y → ∃ i, keep i", "g x = g y → ∃ i, keep i"],
  ["g x ≠ g y → ∃ i, keep i", "g x ≠ g y → ∃ i, ¬keep i"],
  ["Changes r i x y ∧ g x ≠ g y", "Changes r i x y ∧ g x = g y"],
  ["Changes r i x y ∧ g x ≠ g y", "Changes r i x y ∨ g x ≠ g y"],
  ["∃ z, r z i = v", "∃ z, r z i ≠ v"],
  [
    "def tied (w : Bool) (_ : Bool) := w",
    "def tied (w : Bool) (i : Bool) := w && i",
  ],
  ["invisible (_ : Bool) := False", "invisible (_ : Bool) := True"],
  ["only (i j : Bool) := j = i", "only (i j : Bool) := j ≠ i"],
  ["(answer w,w)", "(answer w,true)"],
];
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-footprint-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const result = compile(input);
    invariant.equal(result.status, 0, result.stdout.slice(-600));
    return result.stdout;
  };
  try {
    const file = ".lion/proofs/footprint/Footprint.lean";
    const code = readFileSync(file, "utf8");
    const results = execFileSync("lean", ["-j1", file], {
      env,
      encoding: "utf8",
    });
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Footprint.${id}' does not depend on any axioms`
    );
    invariant.equal(new Set(proof).size, 22);
    invariant.deepEqual(results.trim().split("\n"), proof);
    let rejected = 0;
    const signatures = new Map();
    for (const [from, to] of faults) {
      invariant.equal(code.split(from).length, 2, from);
      const end = code.indexOf("\n\n", code.indexOf(from) + from.length);
      invariant.ok(end > 0, from);
      const prefix = code.slice(0, end);
      const def = Array.from(
        code.slice(0, code.indexOf(from) + from.length).matchAll(/^def (\w+)/gm)
      ).at(-1)[1];
      const typed = `${prefix}\n#check @${def}\n`;
      if (!signatures.has(typed)) {
        signatures.set(typed, pass(typed));
      }
      invariant.equal(
        pass(typed.replace(from, to)),
        signatures.get(typed),
        from
      );
      const fail = compile(code.replace(from, to));
      invariant.equal(fail.status, 1, from);
      invariant.match(
        fail.stdout,
        /error: .*type mismatch|error: .*failed|error: .*unsolved goals|error: .*could not unify/i,
        `${from} ${fail.stdout.slice(0, 180)}`
      );
      invariant.doesNotMatch(
        fail.stdout,
        /unknown identifier|unexpected token|unknown constant|termination proof|maximum recursion depth|timeout/i,
        from
      );
      rejected++;
    }
    invariant.equal(pass(code), results);
    invariant.equal(rejected, 24);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
