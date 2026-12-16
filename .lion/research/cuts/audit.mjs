import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  [
    "ok p ∧ ∀ q, ok q → price p ≤ price q",
    "ok p ∧ ∀ q, ok q → price q ≤ price p",
  ],
  ["ok p ∧ ∀ q, ok q", "ok p ∨ ∀ q, ok q"],
  ["∀ e ∈ edges, hits p e", "∀ e ∈ edges, ¬ hits p e"],
  ["∀ p, goal p → Allowed hits edges p", "∀ p, Allowed hits edges p → goal p"],
  [
    "(∀ q, goal q → hits q e) ∧ ¬ hits p e",
    "(∀ q, goal q → hits q e) ∧ hits p e",
  ],
  ["∀ q, goal q → hits q e) ∧", "∀ q, goal q → hits p e) ∧"],
  ["Sound goal hits s.edges ∧", "Sound goal hits s.edges ∨"],
  ["∀ p ∈ s.answers, Best price goal p", "∀ p ∈ s.answers, ¬Best price goal p"],
  ["p ∧ p ∉ s.answers", "p ∧ p ∈ s.answers"],
  ["s.edges.length + s.answers.length", "s.edges.length + s.edges.length"],
  [
    "Allowed hits xs p → ∃ q, Best price (Allowed hits xs) q",
    "Allowed hits xs p → ∃ q, ¬Best price (Allowed hits xs) q",
  ],
  [
    "(Allowed hits s.edges) p → p ∈ s.answers",
    "(Allowed hits s.edges) p → p ∉ s.answers",
  ],
  ["∃ f ∈ why, p f", "∃ f ∈ why, ¬ p f"],
  ["∀ f ∈ xs, p f", "∀ f ∈ xs, ¬ p f"],
  ["∀ xs ∈ rules, Touch p xs", "∀ xs ∈ rules, ¬ Touch p xs"],
  ["∀ x ∈ xs, x ∈ facts", "∀ x ∈ facts, x ∈ xs"],
  ["p false ∨ p true", "p false ∧ p true"],
  ["p : Bool → Prop) := p false\n", "p : Bool → Prop) := p true\n"],
  ["a * 9 + b + 1", "a * 9 + b"],
  ["pair a b ≤ 64", "pair a b ≤ 65"],
  ["(q p : P) := ¬ sub q p", "(q p : P) := ¬ sub p q"],
];
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-cuts-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const result = compile(input);
    invariant.equal(result.status, 0, result.stdout.slice(-600));
    return result.stdout;
  };
  try {
    const file = ".lion/proofs/cuts/Cuts.lean";
    const code = readFileSync(file, "utf8");
    const results = execFileSync("lean", ["-j1", file], {
      env,
      encoding: "utf8",
    });
    const proof = Array.from(
      code.matchAll(/^#print axioms ([\w.]+)/gm),
      ([, id]) => id
    );
    invariant.equal(new Set(proof).size, 23);
    const lines = proof.map((id) => {
      const extras = ["history", "progress", "Waste.exhaustive"].includes(id)
        ? "propext"
        : id.startsWith("Check.")
          ? "propext, Quot.sound"
          : ["callBound", "Waste.lower"].includes(id)
            ? "propext, Classical.choice, Quot.sound"
            : null;
      return (
        "'Lion.Cuts." +
        id +
        "' " +
        (extras === null
          ? "does not depend on any axioms"
          : `depends on axioms: [${extras}]`)
      );
    });
    invariant.deepEqual(results.trim().split("\n"), lines);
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
      const typed = `${prefix.replace("import Std", "import Std\nset_option linter.unusedVariables false")}\n#check @${def}\n`;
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
        /error: .*type mismatch|error: .*failed|error: .*unsolved goals|error: .*could not unify|tactic|expected to have type|invalid field|application type mismatch|invalid constructor|invalid projection|type expected|declaration has metavariables|invalid dotted identifier/i,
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
    invariant.equal(rejected, 21);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
