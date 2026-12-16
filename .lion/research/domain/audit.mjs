// GF.DOMAIN. Check each replacement's signature separately, and reject it
// only if a proof fails. Recheck the original derivation after every batch.
import invariant from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["∀ x, p x → q x", "∀ x, q x → p x", "join"],
  ["fun _ => True", "fun _ => False", "whole"],
  ["fun y => p y ∧ y ≠ x", "fun y => p y ∧ y = x", "deletion"],
  ["fun x => x ∈ xs", "fun x => x ∉ xs", "join"],
  ["| none => False", "| none => True", "join"],
  ["sub (contains xs) p", "sub p (contains xs)", "join"],
  [".done => True", ".done => False", "fixed"],
  ["allows p u ∧ accepted p t", "allows p u ∨ accepted p t", "fixed"],
  ["allows p u ∧ accepted p a", "allows full u ∧ accepted p a", "fixed"],
  ["accepted p a ∧ accepted p b", "accepted p a ∨ accepted p b", "fixed"],
  ["accepted p a ∧ accepted p b", "accepted full a ∧ accepted p b", "fixed"],
  ["accepted p a ∧ accepted p b", "accepted p a ∧ accepted p a", "fixed"],
  ["some (xs ++ ys)", "some (ys ++ ys)", "join"],
  ["| _, _ => none", "| _, _ => some []", "join"],
  [".done => some []", ".done => none", "fixed"],
  ["union u (summary t)", "union (some []) (summary t)", "fixed"],
  ["union u (union (summary a)", "union (some []) (union (summary a)", "fixed"],
  ["union (summary a) (summary b)", "union (summary a) (summary a)", "fixed"],
  ["summary t = some xs ∧ x ∈ xs", "summary t = some xs ∧ x ∉ xs", "required"],
  ["accepted q t → sub p q", "accepted q t → sub q p", "least"],
  ["x ∈ xs ∧ ¬accepted", "x ∈ xs ∧ accepted", "recovered"],
  ["!ask (remove (contains xs) x)", "ask (remove (contains xs) x)", "consult"],
  ["if ask (contains xs) then", "if !ask (contains xs) then", "consult"],
  ["else none\n", "else some []\n", "consult"],
  ["decide (coeff x ≠ 0)", "decide (coeff x > 0)", "support"],
  [".step (some [x]) .done", ".step (some []) .done", "either"],
  ["(single false) ∨ accepted", "(single false) ∧ accepted", "either"],
  ["low w ∨ high w\n", "low w ∧ high w\n", "splitRule"],
  [
    "(∀ w, base w → high w → goal w)",
    "(∀ w, base w → low w → goal w)",
    "splitRule",
  ],
  ["0 ≤ -x + b", "0 < -x + b", "dichotomy"],
  ["0 ≤ x + (-b-1)", "0 ≤ x + (-b-2)", "dichotomy"],
  ["0 ≤ x + (-b-1)", "0 ≤ x + (-b)", "dichotomy"],
  ["p x → ∃ n, world x", "¬p x → ∃ n, world x", "integral"],
  ["| [] => 0", "| [] => 1", "integral"],
  ["k x * w x + expression", "w x + expression", "integral"],
  ["n = 2*b + 1", "n = 2*b + 2", "half"],
  ["0 ≤ -n + 2*b", "0 ≤ -n + 2*b + 1", "half"],
  ["0 ≤ n + 2*(-b-1)", "0 ≤ n + 2*(-b)", "half"],
];

const clean = ["unique", "splitRule", "sound"];
const choice = [
  "missing",
  "recovered",
  "sufficient",
  "consult",
  "dichotomy",
  "licensed",
];
function line(id) {
  const extra = clean.includes(id)
    ? null
    : id === "join"
      ? "propext"
      : choice.includes(id)
        ? "propext, Classical.choice, Quot.sound"
        : "propext, Quot.sound";
  return `'Lion.Domain.${id}' ${extra ? `depends on axioms: [${extra}]` : "does not depend on any axioms"}`;
}
function lean(input) {
  return spawnSync("lean", ["-j1", "--stdin"], { input, encoding: "utf8" });
}
function pass(input) {
  const run = lean(input);
  invariant.equal(run.status, 0, run.stdout.slice(0, 500));
  return run.stdout.trim().split("\n");
}

export function audit() {
  const code = readFileSync(".lion/proofs/domain/Domain.lean", "utf8");
  const proof = Array.from(code.matchAll(/^theorem (\w+)/gm), ([, id]) => id);
  invariant.equal(new Set(proof).size, 27);
  invariant.deepEqual(pass(code), proof.map(line));
  // Check the types independently of all proofs. Keep all definitions
  // and the same names so any dependency on a previous definition remains.
  const defs = code
    .slice(0, code.indexOf("#print axioms"))
    .replace(/^theorem [\s\S]*?\n\n/gm, "")
    .replace(
      "import Std",
      "import Std\nset_option linter.unusedVariables false"
    );
  const typed =
    defs +
    Array.from(defs.matchAll(/^def (\w+)/gm), ([, id]) => `#check @${id}`).join(
      "\n"
    ) +
    "\nend Lion.Domain\n";
  const expected = pass(typed);
  let rejected = 0;
  for (const [from, to, id] of faults) {
    invariant.equal(code.split(from).length, 2, from);
    invariant.equal(typed.split(from).length, 2, from);
    invariant.deepEqual(pass(typed.replace(from, to)), expected, from);
    const begin = code.indexOf(`theorem ${id} `);
    const end = code.indexOf("\n\n", begin);
    invariant.ok(begin > code.indexOf(from) && end > begin, id);
    const prefix = `${code.slice(0, end).replace(from, to)}\nend Lion.Domain\n`;
    const bad = lean(prefix);
    invariant.equal(bad.status, 1, from);
    const errors = Array.from(
      bad.stdout.matchAll(/^<stdin>:(\d+):\d+: error:/gm),
      ([, n]) => Number(n)
    );
    const first = code.slice(0, begin).split("\n").length;
    const last = code.slice(0, end).split("\n").length;
    invariant.ok(
      errors.some((n) => first <= n && n <= last),
      `Expected a failed proof of ${id} after replacing ${from}`
    );
    invariant.match(
      bad.stdout,
      /error: .*(?:type mismatch|failed|unsolved goals|could not unify|could not prove|expected to have type|function expected at|invalid constructor|invalid projection|invalid field|expected result type of cast)/i,
      `${from} ${bad.stdout.slice(0, 350)}`
    );
    invariant.doesNotMatch(
      bad.stdout,
      /unknown identifier|unknown tactic|unexpected token|unknown constant|termination proof|maximum recursion depth|timeout/i,
      from
    );
    rejected++;
  }
  invariant.equal(rejected, 38);
  invariant.deepEqual(pass(code), proof.map(line));
  return { proof, rejected };
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
