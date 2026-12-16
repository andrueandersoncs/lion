import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const claims = [
  "sound",
  "guardDepth",
  "alternatives",
  "gateClip",
  "prune",
  "cutoff",
  "origin",
  "shortCircuit",
  "endpoint",
  "uniform",
  "needsCond",
  "polarity",
  "compose",
  "identity",
  "negByImp",
  "bothByImp",
  "eitherByImp",
  "impFromBoth",
  "impFromEither",
  "condComplete",
  "condCriterion",
  "impliesComplete",
  "forget",
  "inherits",
  "jointNeedsAll",
  "separates",
  "repeated",
  "discarded",
];

const faults = [
  ["ask a (tip true) (tip false)", "ask a (tip false) (tip true)"],
  ["| tip true, p, _ => p", "| tip true, _, q => q"],
  ["| tip false, _, q => q", "| tip false, p, _ => p"],
  ["ask a (pick l p q) (pick r p q)", "ask a (pick r p q) (pick l p q)"],
  ["| neg, _ => tip false", "| neg, _ => tip true"],
  [
    "| was, _ | either, _ => tip true",
    "| was, _ => tip false\n  | either, _ => tip true",
  ],
  [
    "| both, b | implies, b | Gate.cond, b => b",
    "| both, _ => tip true\n  | implies, b | Gate.cond, b => b",
  ],
  ["| either, b, _ => b", "| either, _, c => c"],
  [
    "| neg, _, _ | implies, _, _ => tip true",
    "| neg, _, _ => tip true\n  | implies, _, _ => tip false",
  ],
  ["| Gate.cond, _, c => c", "| Gate.cond, b, _ => b"],
  ["(max (depth l) (depth r)).succ", "(max (depth l) (depth r))"],
  [
    "if depth a ≤ n then a else tip false",
    "if depth a < n then a else tip false",
  ],
  ["if depth a ≤ n then a else tip false", "if depth a ≤ n then a else a"],
  ["↔ Free F t ∧ Fits n t", "↔ Free F t ∧ depth t < n"],
  ["name = a ∧ l = tip d", "name ≠ a ∧ l = tip d"],
  ["r = tip (!d)", "r = tip d"],
  ["Last a d l ∨ Last a d r", "Last a d l ∨ Last a d l"],
  [
    "act Gate.cond (read x) (read y) (read z)",
    "act Gate.cond (read x) (read y) (read y)",
  ],
  ["inv (imp a (inv b))", "inv (imp b (inv a))"],
  ["(o = none ∨ o = some g", "(o = none ∨ o = some was"],
  ["| ask name _ _, [] => .inr name", "| ask _ _ _, [] => .inr Atom.x"],
  [
    "| ask _ _ r, false :: rest => view r rest",
    "| ask _ l _, false :: rest => view l rest",
  ],
];
export function proof() {
  const env = { ...process.env, LEAN_PATH: "" };
  const file = ".lion/proofs/term/Term.lean";
  const source = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
      .trim()
      .split("\n");
  const results = check();
  const expected = claims.map(
    (name) => `'Lion.Term.${name}' does not depend on any axioms`
  );
  invariant.deepEqual(results, expected);
  for (const [from, to] of faults) {
    invariant.equal(source.split(from).length, 2, from);
    const bad = spawnSync("lean", ["-j1", "--stdin"], {
      env,
      encoding: "utf8",
      input: source.replace(from, to),
    });
    invariant.equal(bad.status, 1, from);
    invariant.match(bad.stdout, /error:/);
    invariant.doesNotMatch(
      bad.stdout,
      /unknown identifier|unexpected token|unknown constant|termination proof/i,
      from
    );
  }
  invariant.deepEqual(check(), results);
  return {
    proof: results,
    rejected: faults.length,
    bytes: Buffer.byteLength(source),
    lines: source.trimEnd().split("\n").length,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
