import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  [
    "view x = view y → (wanted x ↔ wanted y)",
    "view x = view y → (wanted x ↔ ¬wanted y)",
  ],
  ["∀ c, ¬base c → ¬shared c", "∀ c, ¬shared c → ¬base c"],
  ["(c : C) := left c = right c", "(c : C) := left c ≠ right c"],
  ["(shared c ∧ extra c) ↔ base c", "(shared c ∧ extra c) → base c"],
  [
    "fixed + (replacement + verifier)",
    "fixed + (replacement + (verifier - 1))",
  ],
  ["fixed + (replacement + verifier)", "fixed + (replacement + 0 * verifier)"],
  [
    "if c.proposed then true || false else true && false",
    "if c.proposed then true && false else true && false",
  ],
  [
    "if c.proposed then true || false else true && false",
    "if c.proposed then true || false else true || false",
  ],
  [
    "if c.proposed then !false else !true",
    "if c.proposed then !true else !false",
  ],
  [
    "def expected (c : Change) := c.authorized",
    "def expected (c : Change) := c.proposed",
  ],
  [
    "def expected (c : Change) := c.authorized",
    "def expected (c : Change) := !c.authorized",
  ],
  ["def pinned (_ : Change) := false", "def pinned (_ : Change) := true"],
  [
    "def wanted := Agreement first expected",
    "def wanted := Agreement first second",
  ],
  [
    "def wanted := Agreement first expected",
    "def wanted := Agreement first pinned",
  ],
  ["def good : Change := ⟨false,false⟩", "def good : Change := ⟨true,false⟩"],
  ["def fault : Change := ⟨false,true⟩", "def fault : Change := ⟨true,true⟩"],
  ["def update : Change := ⟨true,true⟩", "def update : Change := ⟨false,true⟩"],
  ["c.proposed = c.authorized", "c.proposed ≠ c.authorized"],
  ["c.proposed = c.authorized", "c.proposed = false"],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-evolution-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const x = compile(input);
    invariant.equal(x.status, 0, x.stdout.slice(-700));
    return x.stdout;
  };
  try {
    const filename = ".lion/proofs/evolution/Evolution.lean";
    const code = readFileSync(filename, "utf8");
    const results = execFileSync("lean", ["-j1", filename], {
      env,
      encoding: "utf8",
    });
    let rejected = 0;
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Evolution.${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 13);
    invariant.equal(rejected, 19);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
