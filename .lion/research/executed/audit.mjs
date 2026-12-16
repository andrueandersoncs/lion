import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  [".refuse => ([], none)", ".refuse => ([], some true)"],
  [".judge b => ([], some b)", ".judge b => ([], some (!b))"],
  ["(i :: s.1, s.2)", "(s.1 ++ [i], s.2)"],
  ["(i :: s.1, s.2)", "(s.1, s.2)"],
  ["(_ :: _, some b) => b", "(_, some b) => b"],
  ["(_ :: _, some b) => b", "(_ :: _, some b) => !b"],
  ["| _ => false", "| _ => true"],
  ["ts ≠ [] ∧ ∀ t,", "ts = [] ∧ ∀ t,"],
  ["t ∈ ts → credit (run f t) = true", "t ∈ ts → credit (run f t) = false"],
  ["(Pass ts f ↔ ∀ i, f i = ref i)", "(Pass ts f ↔ ∀ i, f i ≠ ref i)"],
  ["(Pass ts f ↔ ∀ i, f i = ref i)", "(Pass ts ref ↔ ∀ i, f i = ref i)"],
  [".judge (decide (y = ref i))", ".judge (decide (y ≠ ref i))"],
  [
    "(run ref t).1 ++ observed ref ts",
    "(run ref t).1 ++ (observed ref ts).drop 1",
  ],
  [
    "(run ref t).1 ++ observed ref ts",
    "(run ref t).1.drop 1 ++ observed ref ts",
  ],
  ["(cups : Nat) := cups / 4", "(cups : Nat) := cups * 4"],
  ["(cups : Nat) := cups * 4", "(cups : Nat) := cups / 4"],
  [
    "if cups = 16 then 5 else source cups",
    "if cups = 12 then 5 else source cups",
  ],
  [
    "if cups = 16 then 5 else source cups",
    "if cups = 16 then 4 else source cups",
  ],
  [
    ".ask 20 fun b => .judge (decide (b = 5))",
    ".ask 16 fun b => .judge (decide (b = 5))",
  ],
  [
    ".ask 20 fun b => .judge (decide (b = 5))",
    ".ask 20 fun b => .judge (decide (b = 3))",
  ],
  ["if a = 3 then .ask 20", "if a = 48 then .ask 20"],
  ["(b = 5)) else .judge false", "(b = 5)) else .judge true"],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-executed-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const x = compile(input);
    invariant.equal(x.status, 0, x.stdout.slice(-700));
    return x.stdout;
  };
  try {
    const filename = ".lion/proofs/executed/Executed.lean";
    const code = readFileSync(filename, "utf8");
    const results = execFileSync("lean", ["-j1", filename], {
      env,
      encoding: "utf8",
    });
    let rejected = 0;
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Executed.${id}' does not depend on any axioms`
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
        /error: .*type mismatch|error: .*failed|error: .*unsolved goals|error: .*could not unify|error: tactic 'decide' proved that the proposition/i,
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
    invariant.equal(new Set(proof).size, 11);
    invariant.equal(rejected, 22);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
