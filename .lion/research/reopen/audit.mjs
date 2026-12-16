import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["(v,none) => walk read gs v", "(_,none) => walk read gs w"],
  [
    "walk read gs v\n    | (v,some x) => (v,some x)",
    "walk read gs v\n    | (_,some x) => (w,some x)",
  ],
  [
    "(o,some (.select l)) => r.capture l o",
    "(o,some (.select _)) => r.capture last o",
  ],
  ["replay r last root (r.enter o w)", "replay r last root w"],
  ["(p,none) => save root gs p", "(p,none) => save gs gs p"],
  ["(p,none) => save root gs p", "(_,none) => save root gs o"],
  [
    "(p,some (.select l)) => saveLeaf r l p",
    "(p,some (.select _)) => saveLeaf r last p",
  ],
  [
    "(p,some .wait) => (p,.restart root last)",
    "(p,some .wait) => (p,.restart (g :: gs) last)",
  ],
  [
    "(p,some .wait) => (p,.restart root last)",
    "(p,some .wait) => (p,.restart gs last)",
  ],
  [
    "(p,some .wait) => (p,.restart root last)",
    "(p,some .wait) => saveLeaf r last p",
  ],
  ["replay r l gs (r.enter p w)", "replay r l gs w"],
  ["save r last gs gs o", "save r last [] gs o"],
  [
    "let (u,b) := force v k\n      (u,a,b))",
    "let (_,b) := force w k\n      (v,a,b))",
  ],
  [
    "| .ready a,.ready b => .ready (a,b)",
    "| .ready a,.ready b => .pending (fun w => (w,a,b))",
  ],
  [
    "let (p,l) := left o\n    let (q,k) := right p",
    "let (_,l) := left o\n    let (q,k) := right o",
  ],
  ["| (u,none) => next u", "| (_,none) => next w"],
  ["| (u,some l) => stop l u", "| (_,some l) => stop l w"],
  ["before g w = after g w", "before g w = before g w"],
  ["if w then none else some .fail", "if w then some .fail else none"],
  ["| .discard => none", "| .discard => some .yes"],
  ["(o,.ready (outcome l o))", "(o,.pending (fun w => (w,outcome l w)))"],
  [
    "| .inner => machine base .verify [.waiting]",
    "| .inner => machine base .verify [.revoked,.waiting]",
  ],
  ["| .verify => some grant", "| .verify => some (grant || !grant)"],
  ["(w+1,none)", "(w,none)"],
];
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-reopen-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const result = compile(input);
    invariant.equal(result.status, 0, result.stdout.slice(-600));
    return result.stdout;
  };
  try {
    const file = ".lion/proofs/reopen/Reopen.lean";
    const code = readFileSync(file, "utf8");
    const results = execFileSync("lean", ["-j1", file], {
      env,
      encoding: "utf8",
    });
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Reopen.${id}' does not depend on any axioms`
    );
    invariant.equal(new Set(proof).size, 18);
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
