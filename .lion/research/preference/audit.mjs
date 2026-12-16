import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["k.le next best ∧ ¬v.le best next", "k.le next best ∧ v.le next best"],
  ["if k.le x y then x else y", "if k.le y x then y else x"],
  ["| none, b => b", "| none, _ => none"],
  ["| a, none => a", "| _, none => none"],
  ["some (pick k x y)", "some (pick k y x)"],
  ["merge k (some x) (scan xs)", "merge k (scan xs) (some x)"],
  ["y ∈ before → ¬k.le y x", "y ∈ before → k.le x y"],
  ["y ∈ before → ¬k.le y x", "y ∈ before → ¬k.le x y"],
  ["y ∈ after → k.le x y", "y ∈ after → ¬k.le y x"],
  ["y ∈ after → k.le x y", "y ∈ after → k.le y x"],
  [
    "if v.le x y then x :: y :: ys else y :: put x ys",
    "if v.le y x then y :: put x ys else x :: y :: ys",
  ],
  [
    "if v.le x y then x :: y :: ys else y :: put x ys",
    "if v.le x y then x :: ys else y :: put x ys",
  ],
  ["x :: xs => put v x (sort xs)", "x :: xs => put v x xs"],
  [
    "lex (rank Row.key) (rank Row.value)",
    "lex (rank Row.value) (rank Row.key)",
  ],
  [
    "def rule := lex (rank Row.key) (rank Row.value)",
    "def rule := lex (rank Row.key) (reverse (rank Row.value))",
  ],
  ["(scan rule xs).map Row.value", "(scan rule xs).map Row.key"],
  ["⟨0,0,16,true⟩", "⟨0,0,16,false⟩"],
  ["⟨0,0,16,true⟩", "⟨0,0,0,true⟩"],
  ["⟨2,0,0,false⟩", "⟨0,0,0,false⟩"],
  ["⟨0,1,1,false⟩", "⟨1,1,1,false⟩"],
  [
    "le x y := k.le y x\n  dec x y := k.dec y x\n  trans h e := k.trans e h\n  total x y := k.total y x",
    "le x y := k.le x y\n  dec x y := k.dec x y\n  trans h e := k.trans h e\n  total x y := k.total x y",
  ],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-preference-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const x = compile(input);
    invariant.equal(x.status, 0, x.stdout.slice(-700));
    return x.stdout;
  };
  try {
    const filename = ".lion/proofs/preference/Preference.lean";
    const code = readFileSync(filename, "utf8");
    const results = execFileSync("lean", ["-j1", filename], {
      env,
      encoding: "utf8",
    });
    let rejected = 0;
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Preference.${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 24);
    invariant.equal(rejected, 21);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
