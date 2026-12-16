import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["| [] => [.absent]", "| [] => []"],
  [".read i x.item ::", ".read (i+1) x.item ::"],
  ["[.stopped i x.reason]", "[.absent]"],
  ["[.found i x.item]", "search (i+1) xs"],
  ["else search (i+1) xs)", "else search i xs)"],
  ["| [] => [(active,.absent)]", "| [] => [(r.ops.bit true,.absent)]"],
  ["r.ops.both active x.visible", "r.ops.either active x.visible"],
  ["r.ops.both ask x.interrupted", "r.ops.both active x.interrupted"],
  ["(r.ops.flip x.interrupted)) x.succeeds", "x.interrupted) x.succeeds"],
  ["(r.ops.either hit stop)", "hit"],
  ["(r.ops.either hit stop)", "stop"],
  ["(ask,.read i x.item)", "(hit,.read i x.item)"],
  ["(hit,.found i x.item)", "(hit,.found (i+1) x.item)"],
  ["masks rest (i+1) xs", "masks rest i xs"],
  ["then e :: project xs", "then [e]"],
  [".stopped _ _ :: _ => none", ".stopped _ _ :: _ => some true"],
  [".found _ _ :: _ => some false", ".found _ _ :: _ => some true"],
  ["Nat.succ (count xs)", "1"],
  [
    "if r.see w x.visible && !r.see w x.interrupted &&",
    "if r.see w x.visible &&",
  ],
  [
    "true → r.see w x.interrupted = false",
    "true → r.see w x.interrupted = true",
  ],
  ["r.ops.either (r.ops.both ready", "r.ops.both (r.ops.both ready"],
  ["tail.1 + 1, tail.2.map", "tail.1, tail.2.map"],
  ["then (1,none)", "then (1,some true)"],
  ["!r.see w x.succeeds && absent", "!r.see w x.succeeds || absent"],
  ["Bool → Bool) := q true", "Bool → Bool) := q false"],
  ["then upper else !upper", "then upper else upper"],
  ["then q lo || q hi", "then q lo && q hi"],
];

export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-absence-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const result = compile(input);
    invariant.equal(result.status, 0, result.stdout.slice(-600));
    return result.stdout;
  };
  try {
    for (const name of ["Signed", "Family"]) {
      execFileSync(
        "lean",
        [
          "-j1",
          "-o",
          join(dir, `${name}.olean`),
          `.lion/proofs/${name.toLowerCase()}/${name}.lean`,
        ],
        { env }
      );
    }
    const file = ".lion/proofs/absence/Absence.lean";
    const code = readFileSync(file, "utf8");
    const results = execFileSync("lean", ["-j1", file], {
      env,
      encoding: "utf8",
    });
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Absence.${id}' does not depend on any axioms`
    );
    invariant.equal(new Set(proof).size, 16);
    invariant.deepEqual(results.trim().split("\n"), proof);
    let rejected = 0;
    const signatures = new Map();
    for (const [from, to] of faults) {
      invariant.equal(code.split(from).length, 2, from);
      const end = code.indexOf("\n\n", code.indexOf(from) + from.length);
      invariant.ok(end > 0, from);
      const prefix = code.slice(0, end);
      const def = Array.from(prefix.matchAll(/^def (\w+)/gm)).at(-1)[1];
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
    invariant.equal(rejected, 27);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
