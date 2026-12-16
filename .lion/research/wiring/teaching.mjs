import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["∀ i j, p.same i j → x i = x j", "∀ i j, p.same i i → x i = x j"],
  ["∀ i j, p.same i j → x i = x j", "∀ i j, p.same i j → x i = x i"],
  ["∀ i j, p.same i j → x i = x j", "∀ i j, p.same i j → x i ≠ x j"],
  ["Accept p x ↔ Accept q x", "Accept p x ↔ Accept p x"],
  ["Accept p x ↔ Accept q x", "(Accept p x ∨ Accept q x) ↔ Accept q x"],
  ["Accept p x ↔ Accept q x", "Accept p x ↔ (Accept p x ∨ Accept q x)"],
  ["p.same i j ↔ q.same i j", "p.same i j ↔ p.same i j"],
  ["¬p.same i j → ∃ x", "¬p.same i i → ∃ x"],
  ["Accept p x ∧ x i ≠ x j", "¬Accept p x ∧ x i ≠ x j"],
  ["Accept p x ∧ x i ≠ x j", "Accept p x ∧ x i = x j"],
  ["x i = x j ↔ (p.same a i", "x i = x i ↔ (p.same a i"],
  ["p.same a i → cut i = cut j))", "p.same a a → cut i = cut j))"],
  ["p.same a i → cut i = cut j))", "p.same a i → cut i = cut i))"],
  ["p.same a b → ∀ cut", "p.same a a → ∀ cut"],
  ["∀ cut : Row I, cut a ≠ cut b", "∀ cut : Row I, cut a ≠ cut a"],
  ["∃ x ∈ tests, Isolates p a cut x", "∃ x ∈ tests, Isolates p a x x"],
  [
    "(a i : I) := decide (p.same a i)",
    "(a i : I) := decide (p.same a i ∧ ¬p.same a i)",
  ],
  [
    "if p.same a i then cut i else false",
    "if p.same a i then cut a else false",
  ],
  [
    "if p.same a i then cut i else false",
    "if p.same a i then false else cut i",
  ],
];

export function teaching() {
  const dir = mkdtempSync(join(tmpdir(), "lion-teaching-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const result = compile(input);
    invariant.equal(result.status, 0, result.stdout.slice(-600));
    return result.stdout;
  };
  try {
    const file = ".lion/proofs/wiring/Teaching.lean";
    const code = readFileSync(file, "utf8");
    const results = execFileSync("lean", ["-j1", file], {
      env,
      encoding: "utf8",
    });
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Teaching.${id}' does not depend on any axioms`
    );
    invariant.equal(new Set(proof).size, 12);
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
    invariant.equal(rejected, 19);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  console.log(JSON.stringify(teaching()));
}
