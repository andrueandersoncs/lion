import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  [".ok a t => k a t", ".ok a _ => k a s"],
  [
    "| .error e t => .error e t\n  | .blocked t",
    "| .error e _ => .error e s\n  | .blocked t",
  ],
  [
    "| .blocked t => .blocked t\n  | .suspended t",
    "| .blocked t => .suspended t\n  | .suspended t",
  ],
  ["if hit then yes else no", "if hit then no else yes"],
  [
    "commit (test g) (act r) (choose test act rest later)",
    "commit (test g) (choose test act rest later) (act r)",
  ],
  [
    "commit (test g) (act r) (choose test act rest later)",
    "commit (test g) (act r) (commit (test g) (act r) (choose test act rest later))",
  ],
  ["| .ok true t => .ok (some r) t", "| .ok true _ => .ok (some r) s"],
  [".ok false t => first test later t", ".ok false _ => first test later s"],
  [
    ".returnValue none => fun s => .ok (.returned none) s",
    ".returnValue none => fun s => .blocked s",
  ],
  [
    ".returnValue (some q) => bind (arg q) (fun v s => .ok (.returned (some v)) s)",
    ".returnValue (some q) => bind (arg q) (fun v s => .error v s)",
  ],
  [
    ".throwValue q => bind (arg q) (fun v s => .error v s)",
    ".throwValue q => bind (arg q) (fun v s => .ok (.returned (some v)) s)",
  ],
  [
    ".next j => fun s => .ok (.continued j) s",
    ".next j => fun s => .ok (.broken j) s",
  ],
  [
    ".stop j => fun s => .ok (.broken j) s",
    ".stop j => fun s => .ok (.continued j) s",
  ],
  ["let (v,t) := literal c s; .ok v t", "let (v,_) := literal c s; .ok v s"],
  [".ok (!s.isEmpty) (s ++ [1])", ".ok s.isEmpty (s ++ [1])"],
  [".ok (!s.isEmpty) (s ++ [1])", ".ok (!s.isEmpty) (s ++ [2])"],
  [".ok none (s ++ [2])", ".ok (some 0) (s ++ [2])"],
  [".ok (some 3) (s ++ [3])", ".ok (some 3) s"],
  [
    "if v.isSome then fun s => .ok v s else q",
    "if v.isSome then q else fun s => .ok v s",
  ],
  ["if v = some 2 then none else v", "if v = some 3 then none else v"],
  [".error n (s ++ [n])", ".error n s"],
  [".ok true (s ++ [1])", ".ok false (s ++ [1])"],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-commit-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const x = compile(input);
    invariant.equal(x.status, 0, x.stdout.slice(-700));
    return x.stdout;
  };
  try {
    const filename = ".lion/proofs/commit/Commit.lean";
    const code = readFileSync(filename, "utf8");
    const results = execFileSync("lean", ["-j1", filename], {
      env,
      encoding: "utf8",
    });
    let rejected = 0;
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Commit.${id}' does not depend on any axioms`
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
