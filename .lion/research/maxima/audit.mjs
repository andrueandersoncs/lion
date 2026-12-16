// GF.MAXIMA. Check the type of each replacement separately and locate a
// proof failure inside the designated theorem before counting a rejection.
import invariant from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["∀ x, u x → v x", "∀ x, v x → u x", "trans"],
  ["sub (a u).support w ∧ sub w u", "sub (a u).support w ∨ sub w u", "self"],
  [
    "sub (a u).support w ∧ sub w u",
    "sub (a u).support u ∧ sub w u",
    "selected",
  ],
  [
    "sub (a u).support w ∧ sub w u",
    "sub (a u).support w ∧ sub u w",
    "selected",
  ],
  ["(∀ u, sub (a u).support u)", "(∀ u, sub u (a u).support)", "self"],
  [
    "interval a u w → a w = a u",
    "interval a u w → (a w).label = (a u).label",
    "sound",
  ],
  ["∃ u ∈ s, interval a u w\n", "∃ u ∈ s, interval a w u\n", "exactCover"],
  ["∀ w, covered a s w\n", "∃ w, covered a s w\n", "exactCover"],
  [
    "interval a u w ∧ r = a u",
    "interval a u w ∧ r.label = (a u).label",
    "sound",
  ],
  ["p u ∧ ∀ v, p v", "¬p u ∧ ∀ v, p v", "selected"],
  ["p v → sub u v → v = u", "p v → sub v u → v = u", "selected"],
  ["a v = a u → sub u v", "(a v).label = (a u).label → sub u v", "selected"],
  [
    "Maximal (fun w => ¬covered a s w)",
    "Maximal (fun w => covered a s w)",
    "selected",
  ],
  ["fun y => y = x ∨ u y", "fun y => y = x ∧ u y", "enumerate"],
  ["worlds xs ++ (worlds xs).map", "[] ++ (worlds xs).map", "enumerate"],
  ["∃ xs : List F, ∀ x, x ∈ xs", "∃ xs : List F, ∀ x, x ∉ xs", "completeIff"],
  ["if w = u then ⟨new,u⟩", "if w = u then ⟨new,empty⟩", "own"],
  ["then ⟨new,u⟩ else a w", "then ⟨new,u⟩ else a u", "other"],
  ["∀ w, w ≠ u → b w = a w", "∀ w, w = u → b w = a w", "forced"],
  ["∧ b u ≠ a u", "∧ b u = a u", "forced"],
  ["∀ w ∈ s, b w = a w", "∀ w ∈ s, (b w).label = (a w).label", "determined"],
  [
    "Contracts b → agrees a b s → b = a",
    "Contracts a → agrees a b s → b = a",
    "determined",
  ],
  ["∃ k, k ≠ l", "∃ k, k = l", "mandatory"],
  [
    "Contracts a → Run p a [] s out → out = a",
    "Contracts a → Run p a [] s out → True",
    "transcript",
  ],
  ["⟨fallback,empty⟩", "⟨fallback,fun _ => True⟩", "ordered"],
  ["if sub r.support u then r", "if sub u r.support then r", "ordered"],
  ["fun u => ⟨payload,u⟩", "fun u => ⟨payload,empty⟩", "worst"],
  [
    "(x : F) : World F := fun y => u y ∧ y ≠ x",
    "(x : F) : World F := fun y => u y ∧ y = x",
    "enqueue",
  ],
  ["∃ u ∈ queue, sub w u", "∃ u ∈ queue, sub u w", "seed"],
  [
    "(start x ∧ ¬goal x) ∨ (goal x ∧ ¬start x)",
    "(start x ∧ ¬goal x) ∧ (goal x ∧ ¬start x)",
    "closest",
  ],
  [
    "(a top).support x ∨ (start x ∧ top x)",
    "(a top).support x ∧ (start x ∧ top x)",
    "inside",
  ],
  ["(start x ∧ top x)", "(start x ∨ top x)", "inside"],
  ["changes x → ¬locked x", "locked x → changes x", "dominates"],
  [
    "want (a w).label ∧ d = flips start w",
    "want (a w).label ∧ d = flips w w",
    "feasible",
  ],
  ["∃ u ∈ s, want (a u).label", "∃ u ∈ s, ¬want (a u).label", "feasible"],
  ["d = flips start (project a start u)", "d = flips start u", "feasible"],
  ["if d x then cost x else 0", "if d x then 0 else cost x", "bill"],
  ["if d x then cost x else 0", "if d x then 0 else 0", "bill"],
  ["valid d ∧ ∀ c, valid c", "valid d ∨ ∀ c, valid c", "ties"],
  ["pay d ≤ pay c", "pay c ≤ pay d", "ties"],
];
const clean = [
  "refl",
  "trans",
  "self",
  "observed",
  "sound",
  "exactCover",
  "selected",
  "necessary",
  "replay",
  "transcript",
  "progress",
  "seed",
  "inside",
  "closest",
  "feasible",
  "dominates",
];
const ext = ["antisymm", "trace", "exactQuestions", "worst", "queued"];
function line(id) {
  const extra = clean.includes(id)
    ? null
    : id === "determined"
      ? "Quot.sound"
      : ext.includes(id)
        ? "propext, Quot.sound"
        : "propext, Classical.choice, Quot.sound";
  return `'Lion.Maxima.${id}' ${extra ? `depends on axioms: [${extra}]` : "does not depend on any axioms"}`;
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
  const code = readFileSync(".lion/proofs/maxima/Maxima.lean", "utf8");
  const proof = Array.from(code.matchAll(/^theorem (\w+)/gm), ([, id]) => id);
  invariant.equal(new Set(proof).size, 43);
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
    Array.from(
      defs.matchAll(/^(?:noncomputable )?def (\w+)/gm),
      ([, id]) => `#check @${id}`
    ).join("\n") +
    "\nend Lion.Maxima\n";
  const expected = pass(typed);
  let rejected = 0;
  for (const [from, to, id] of faults) {
    invariant.equal(code.split(from).length, 2, from);
    invariant.equal(typed.split(from).length, 2, from);
    invariant.deepEqual(pass(typed.replace(from, to)), expected, from);
    const begin = code.indexOf(`theorem ${id} `);
    const end = code.indexOf("\n\n", begin);
    invariant.ok(begin > code.indexOf(from) && end > begin, id);
    const prefix = `${code.slice(0, end).replace(from, to)}\nend Lion.Maxima\n`;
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
  invariant.equal(rejected, 40);
  invariant.deepEqual(pass(code), proof.map(line));
  return { proof, rejected };
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
