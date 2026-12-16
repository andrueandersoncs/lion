// GF.SIGNS. A broken parser, an ill-typed definition or a missing lemma
// earns no credit. Match every replacement's type and locate a failing proof.
import invariant from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["if x < 0 then -1", "if x < 0 then 1", "native"],
  ["if 0 < x then 1", "if 0 ≤ x then 1", "native"],
  [" := p (-s)", " := p s", "swapped"],
  [" := ¬p s", " := p (-s)", "denial"],
  ["p (sign (x - y))", "p (sign (y - x))", "comparison"],
  ["p (-1) ∧ ¬ p 1", "p 1 ∧ ¬ p (-1)", "directed"],
  ["then reverse p else p", "then p else reverse p", "normalized"],
  ["x ∈ xs, ∃ y ∈ xs", "x ∈ xs, ∃ y ∈ [x]", "includeSum"],
  [
    "q (sign y) ∧ sign (x+y) = s\n",
    "q (sign x) ∧ sign (x+y) = s\n",
    "includeSum",
  ],
  ["sign (x+y) = s\n\ndef plus", "sign (x-y) = s\n\ndef plus", "includeSum"],
  ["plus := sample [-2,-1,0,1,2]", "plus := sample [-1,0,1]", "includeSum"],
  ["0 < x+y then 2", "0 < x+y then 1", "compactSum"],
  ["x+y < 0 then -2", "x+y < 0 then -1", "compactSum"],
  ["then -2 else sign x", "then -2 else sign y", "compact"],
  [
    "q (sign y) ∧ sign (x*y) = s\n",
    "q (sign y) ∧ sign (x+y) = s\n",
    "exactProduct",
  ],
  ["p x ∧ sign x = s", "p x ∧ sign (-x) = s", "stretch"],
  ["0 < k → p x → p (k*x)", "0 < k → p x → p (k+x)", "stretch"],
  ["p x ∧ q y ∧ x+y = z", "p x ∧ q y ∧ x-y = z", "combine"],
  ["p t ∧ sign k * t = s", "p t ∧ sign k + t = s", "independent"],
  ["s ∈ [-1,0,1] ∧ p s", "s ∈ [-1,1] ∧ p s", "independent"],
  ["scale k (report a)", "scale 1 (report a)", "independent"],
  ["plus (report a) (report b)", "plus (report a) (report a)", "independent"],
  ["fun x => p (sign x)", "fun x => p (sign (-x))", "dilation"],
  ["values a x ∧ k*x = z", "values a x ∧ k+x = z", "dilation"],
  ["sums (values a) (values b)", "sums (values a) (values a)", "dilation"],
  ["p (sign x) → 0 ≤ k*x", "p (sign x) → 0 < k*x", "permitted"],
  ["| [] => 0", "| [] => 1", "positive"],
  ["k*x + total tail", "x + total tail", "positive"],
  ["0 < pair.1 ∧ 0 < pair.2", "0 ≤ pair.1 ∧ 0 < pair.2", "positive"],
  ["0 < pair.1 ∧ 0 < pair.2", "0 < pair.1 ∨ 0 < pair.2", "positive"],
  ["0 ≤ z - 1", "0 ≤ z", "integerShift"],
  ["0 ≤ n - d", "0 ≤ n - 1", "half"],
  ["c % k = 0 ∧ x = c / k", "True ∧ x = c / k", "exactDivision"],
  ["c % k = 0 ∧ x = c / k", "c % k = 0 ∧ x = k / c", "exactDivision"],
];
const clean = ["denial", "least"];
const ext = ["exactDivision", "impossible", "floor"];
const quot = [
  "native",
  "directed",
  "swapped",
  "normalized",
  "product",
  "grow",
  "stretch",
  "dilation",
  "equationWeight",
  "strictWeight",
];
function line(id) {
  const extra = clean.includes(id)
    ? null
    : ext.includes(id)
      ? "propext"
      : quot.includes(id)
        ? "propext, Quot.sound"
        : "propext, Classical.choice, Quot.sound";
  return (
    "'Lion.Signs." +
    id +
    "' " +
    (extra ? `depends on axioms: [${extra}]` : "does not depend on any axioms")
  );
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
  const code = readFileSync(".lion/proofs/signs/Signs.lean", "utf8");
  const proof = Array.from(code.matchAll(/^theorem (\w+)/gm), ([, id]) => id);
  invariant.equal(new Set(proof).size, 35);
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
    "\nend Lion.Signs\n";
  const expected = pass(typed);
  let rejected = 0;
  for (const [from, to, id] of faults) {
    invariant.equal(code.split(from).length, 2, from);
    invariant.equal(typed.split(from).length, 2, from);
    invariant.deepEqual(pass(typed.replace(from, to)), expected, from);
    const begin = code.indexOf(`theorem ${id} `);
    const end = code.indexOf("\n\n", begin);
    invariant.ok(begin > code.indexOf(from) && end > begin, id);
    const prefix = `${code.slice(0, end).replace(from, to)}\nend Lion.Signs\n`;
    const bad = lean(prefix);
    invariant.equal(bad.status, 1, from);
    invariant.match(
      bad.stdout,
      /error: .*type mismatch|error: .*failed|error: .*unsolved goals|error: .*could not unify|error: .*could not prove|error: .*expected to have type|error: .*invalid constructor|error: .*invalid projection|error: .*invalid field|error: .*expected result type of cast/i,
      `${from} ${bad.stdout.slice(0, 350)}`
    );
    invariant.doesNotMatch(
      bad.stdout,
      /unknown identifier|unknown tactic|unexpected token|unknown constant|termination proof|maximum recursion depth|timeout/i,
      from
    );
    rejected++;
  }
  invariant.equal(rejected, 34);
  invariant.deepEqual(pass(code), proof.map(line));
  return { proof, rejected };
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
