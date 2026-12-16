import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["∀ v, count v xs ≤ count v ys", "∀ v, count v ys ≤ count v xs"],
  ["∀ v, count v xs ≤ count v ys", "∀ v, count v xs < count v ys"],
  [
    "xs.filter (fun x => decide (x ≠ t))",
    "xs.filter (fun x => decide (x = t))",
  ],
  [
    "xs.filter (fun x => decide (x ≠ t))",
    "xs.tail.filter (fun x => decide (x ≠ t))",
  ],
  ["count t new = 0 ∧ ∀ v", "count t old = 0 ∧ ∀ v"],
  ["count t new = 0 ∧ ∀ v", "count t new = 1 ∧ ∀ v"],
  [
    "∀ v, v ≠ t → count v new = count v old",
    "∀ v, v ≠ t → count v new ≥ count v old",
  ],
  [
    "∀ v, v ≠ t → count v new = count v old",
    "∀ v, v ∈ old → v ≠ t → count v new = count v old",
  ],
  ["v ∈ old → v ≠ t → R", "v ∈ new → v ≠ t → R"],
  ["v ∈ old → v ≠ t → R", "v ∈ old → v = t → R"],
  ["R (count v old) (count v new)", "R (count v new) (count v old)"],
  [
    ":= new.length = (retained t old).length",
    ":= new.length ≥ (retained t old).length",
  ],
  ["| 0 => none", "| 0 => some 0"],
  ["| n + 1 => some (n + 1)", "| n + 1 => some n"],
  ["before : List Nat := [0,1,1,2]", "before : List Nat := [0,1,2]"],
  ["substitute : List Nat := [1,2,3]", "substitute : List Nat := [1,1,2]"],
  ["extra : List Nat := [1,1,2,3]", "extra : List Nat := [1,1,2]"],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-grouping-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const x = compile(input);
    invariant.equal(x.status, 0, x.stdout.slice(-700));
    return x.stdout;
  };
  try {
    execFileSync(
      "lean",
      ["-j1", "-o", join(dir, "Focus.olean"), ".lion/proofs/focus/Focus.lean"],
      { env, encoding: "utf8" }
    );
    const filename = ".lion/proofs/grouping/Grouping.lean";
    const code = readFileSync(filename, "utf8");
    const lines = code.trimEnd().split("\n").length;
    const bytes = Buffer.byteLength(code);
    const results = execFileSync("lean", ["-j1", filename], {
      env,
      encoding: "utf8",
    });
    let rejected = 0;
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Grouping.${id}' does not depend on any axioms`
    );
    invariant.deepEqual(results.trim().split("\n"), proof);

    for (const [from, to] of faults) {
      invariant.equal(code.split(from).length, 2, from);
      const end = code.indexOf("\n\n", code.indexOf(from) + from.length);
      invariant.ok(end > 0, from);
      const prefix = code.slice(0, end);
      const def = Array.from(prefix.matchAll(/^def (\w+)/gm)).at(-1)[1];
      const typed = `${prefix}\n#check @${def}\n`;
      invariant.deepEqual(pass(typed.replace(from, to)), pass(typed), from);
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
    invariant.equal(new Set(proof).size, 20);
    invariant.equal(rejected, 17);
    return { proof, rejected, lines, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
