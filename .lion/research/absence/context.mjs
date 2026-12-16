import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  [".matched, b => b", ".matched, b => !b"],
  [".exhausted, b => !b", ".exhausted, b => b"],
  ["if positive (want req)", "if want req false"],
  ["then q else neg q", "then q else neg (neg q)"],
  ["| .matched => q", "| .matched => neg q"],
  ["| .exhausted => neg q", "| .exhausted => neg (neg q)"],
  ["b.map Bool.not", "b.map id"],
  ["b.map Bool.not", "some (!b.getD false)"],
  ["|| (visited x && op (required x))", "&& (visited x && op (required x))"],
  ["required x && op (visited x)", "required x && visited x"],
  ["visited x && op (required x)", "visited x && required x"],
  ["required x && op (visited x)", "false && op (visited x)"],
  ["visited x && op (required x)", "false && op (required x)"],
  [
    "def normal := missing required visited (want .exhausted)",
    "def normal := missing required visited (want .matched)",
  ],
  [
    "def reversed := missing required visited (want .matched)",
    "def reversed := missing required visited (want .exhausted)",
  ],
  ["∀ x, report x = false", "∀ x, report x = true"],
  ["if x = a then false else visited x", "if x = a then visited x else false"],
  ["if x = a then false else visited x", "if x = a then false else visited a"],
  ["[false,true].filter report", "[true,false].filter report"],
  ["v x && !r x", "r x && !v x"],
];

export function auditContext() {
  const dir = mkdtempSync(join(tmpdir(), "lion-premise-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const result = compile(input);
    invariant.equal(result.status, 0, result.stdout.slice(-600));
    return result.stdout;
  };
  try {
    for (const name of ["Signed", "Family", "Absence"]) {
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
    const file = ".lion/proofs/absence/Scope.lean";
    const code = readFileSync(file, "utf8");
    const results = execFileSync("lean", ["-j1", file], {
      env,
      encoding: "utf8",
    });
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Scope.${id}' does not depend on any axioms`
    );
    invariant.equal(new Set(proof).size, 14);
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
    invariant.equal(rejected, 20);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  console.log(JSON.stringify(auditContext()));
}
