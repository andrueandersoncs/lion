import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scripts } from "./scripts.mjs";

const faults = [
  [".new bs true ps", ".new bs true bs"],
  [".new bs false bs", ".new bs true bs"],
  [
    ".wait bs f b tail (d.add s xs)\n  | .wait",
    ".wait bs f b tail s\n  | .wait",
  ],
  ["if first then .restore bs", "if !first then .restore bs"],
  ["| b :: tail => .start bs f b tail s", "| b :: tail => .wait bs f b tail s"],
  ["if started then .more", "if !started then .more"],
  [".allocate k.isSome", ".allocate (!k.isSome)"],
  [".read k false b tail s", ".read k true b tail s"],
  [".fresh (some bs) ps", ".fresh (some ps) ps"],
  [".fresh none bs", ".fresh (some bs) bs"],
  [".read k true b tail (d.add s xs)", ".read k true b tail s"],
  ["some base, .escape => .clear base", "some base, .escape => .clear []"],
  ["| _, _ => .abort e", "| _, _ => .abort .escape"],
  ["| true => some bs", "| true => some []"],
  [".read (undo bs f) false b tl (p s)", ".read (undo bs f) true b tl (p s)"],
  [
    ".read (undo bs f) true b tl (p s)",
    ".read (undo bs f) true (b+1) tl (p s)",
  ],
  [
    ".new bs f ts => .fresh (undo bs f) ts",
    ".new bs f ts => .fresh (undo bs f) bs",
  ],
  ["⟨0, fun n xs => n + xs.length", "⟨1, fun n xs => n + xs.length"],
  ["n + xs.length, fun n", "n + 1, fun n"],
  ["fun n => decide (n > 0)", "fun n => decide (n > 1)"],
  ["decide (xs.length > 0) || old", "decide (xs.length > 0) && old"],
  ["decide (xs.length > 0) || old", "old"],
  ["⟨false, fun old xs", "⟨true, fun old xs"],
  [
    "def positive (n : Nat) : Bool := decide (n > 0)",
    "def positive (n : Nat) : Bool := decide (n > 1)",
  ],
];
const root = ".lion/proofs/retry";
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-retry-lean-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const launch = (...args) =>
    execFileSync("lean", ["-j1", ...args], {
      env,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const result = compile(input);
    invariant.equal(result.status, 0, result.stdout.slice(-640));
    return result.stdout;
  };
  try {
    launch(
      "-o",
      join(dir, "Behavior.olean"),
      ".lion/proofs/parity/Behavior.lean"
    );
    const file = join(root, "Retry.lean"),
      code = readFileSync(file, "utf8");
    const results = launch("-o", join(dir, "Retry.olean"), file);
    const names = Array.from(code.matchAll(/^theorem (\w+)/gm), ([, id]) => id);
    invariant.equal(new Set(names).size, 28);
    const choice = ["everyCaller", "preserved", "truth", "arbitraryRows"];
    const lines = names.map((id) => {
      const assumptions =
        id === "tests"
          ? "depends on axioms: [propext, Classical.choice, Quot.sound]"
          : choice.includes(id)
            ? "depends on axioms: [Classical.choice]"
            : "does not depend on any axioms";
      return `'Lion.Retry.${id}' ${assumptions}`;
    });
    invariant.deepEqual(results.trim().split("\n"), lines);
    const table = launch("--run", join(root, "Trials.lean"));
    const traces = scripts(table);
    let rejected = 0;
    const signatures = new Map();
    for (const [from, to] of faults) {
      invariant.equal(code.split(from).length, 2, from);
      const at = code.indexOf(from);
      const id = Array.from(
        code.slice(0, at + from.length).matchAll(/^def (\w+)/gm)
      ).at(-1)[1];
      const end = code.indexOf("\n\n", at + from.length);
      invariant.ok(end > at, from);
      const typed = `${code.slice(0, end).replace("import Behavior", "import Behavior\nset_option linter.unusedVariables false")}\n#check @${id}\n`;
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
        /error: .*type mismatch|error: .*failed|error: .*unsolved goals|error: .*could not unify|error: .*expected to have type/i,
        `${from} ${fail.stdout.slice(0, 230)}`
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
    return { names, choice, extensional: ["tests"], rejected, traces };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
