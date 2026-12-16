// GF.DIALOGUE. Rule out syntax and signature errors first. Only reject a
// replacement when the designated proof fails after the definition changes.
import invariant from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["((i,w i) :: tail.1,tail.2)", "((i,!(w i)) :: tail.1,tail.2)", "valid"],
  ["((i,w i) :: tail.1,tail.2)", "((i,w i) :: [],tail.2)", "replay"],
  ["((i,w i) :: tail.1,tail.2)", "(tail.1 ++ [(i,w i)],tail.2)", "transfer"],
  ["∀ e ∈ p, w e.1 = e.2", "∀ e ∈ p, w e.1 ≠ e.2", "one"],
  ["∃ b, (i,b) ∈ p", "∀ b, (i,b) ∈ p", "repeated"],
  ["(i,true) ∈ p\n", "(i,false) ∈ p\n", "contraction"],
  ["(run t w).1 = p ++ rest", "(run t w).1 = rest ++ p", "initial"],
  ["∃ w, starts t w p", "∀ w, starts t w p", "opposite"],
  ["fun i => decide (needs p i)", "fun i => decide (seen p i)", "realizes"],
  ["if j = i then b else u j", "if j = i then !(b) else u j", "opposite"],
  ["if j = i then b else u j", "if j = i then u j else b", "fresh"],
  ["forks (p ++ [(i,b)]) rest", "forks p rest", "split"],
  ["forks (p ++ [(i,b)]) rest", "forks (p ++ [(i,!b)]) rest", "split"],
  ["if seen p i then more", "if needs p i then more", "split"],
  ["if seen p i then more", "if seen p i then []", "split"],
  ["else (p ++ [(i,!b)]) :: more", "else (p ++ [(i,b)]) :: more", "split"],
  ["else (p ++ [(i,!b)]) :: more", "else [(i,!b)] :: more", "split"],
  ["if fits w p then 1 else 0", "if fits w p then 0 else 1", "binary"],
  ["mark w p + tally w ps", "mark w p + 0", "add"],
  ["mark w p + tally w ps", "mark w p + 2 * tally w ps", "split"],
  [":= run t (representative p)", ":= run t (fun _ => false)", "prefixCheck"],
  ["forks p (out.1.drop p.length)", "forks p out.1", "invariant"],
  [
    "forks p (out.1.drop p.length)",
    "forks [] (out.1.drop p.length)",
    "invariant",
  ],
  ["∃ w, run t w = r\n", "∃ w, (run t w).1 = r.1\n", "occurrences"],
  ["∀ w, tally w ps = 1\n", "∀ w, tally w ps ≤ 1\n", "complete"],
  [
    "+ total f xs (setBit w i true)",
    "+ total f xs (setBit w i false)",
    "bound",
  ],
  ["∀ i, i ∉ keys → v i = w i", "∀ i, i ∈ keys → v i = w i", "bound"],
  [
    "keys.countP fun x => decide (seen p x)",
    "keys.countP fun x => decide (needs p x)",
    "cell",
  ],
  ["keys.countP fun x => decide (seen p x)", "p.length", "cell"],
  ["2^(depth - width keys p)", "2^(width keys p)", "volume"],
  ["2^(depth - width keys p)", "2^(depth + width keys p)", "volume"],
  ["+ mass keys depth rest", "+ 0", "volume"],
  ["keys.Nodup ∧ ∀ i, i ∈ keys", "keys.Nodup ∧ ∀ i, i ∉ keys", "volume"],
  ["∀ p ∈ ps, ∃ w, fits w p", "∀ p ∈ ps, ∃ w, ¬fits w p", "volume"],
  ["(i,b) ∈ p ∧ (i,!b) ∈ q", "(i,b) ∈ p ∧ (i,b) ∈ q", "incompatible"],
  ["(i,b) ∈ p ∧ (i,!b) ∈ q", "(i,b) ∈ p ∧ (i,false) ∈ q", "incompatible"],
  ["(i,b) ∈ p ∧ (i,!b) ∈ q", "(i,b) ∈ p ∧ (i,!b) ∈ p", "incompatible"],
  [".ask () (fun _ => .done ())", ".done ()", "duplicate"],
  [
    "[([((),false)],()), ([((),false)],())]",
    "[([((),false)],()), ([((),true)],())]",
    "duplicate",
  ],
  [
    "[([((),false)],()), ([((),false)],())]",
    "[([((),false)],())]",
    "duplicate",
  ],
];
const clean = ["repeated", "signed"];
const ext = ["concat", "transfer", "branch"];
const quot = [
  "one",
  "valid",
  "initial",
  "replay",
  "contraction",
  "disjoint",
  "authentic",
  "lookup",
];
function line(id) {
  const extra = clean.includes(id)
    ? null
    : ext.includes(id)
      ? "propext"
      : quot.includes(id)
        ? "propext, Quot.sound"
        : "propext, Classical.choice, Quot.sound";
  return `'Lion.Dialogue.${id}' ${extra ? `depends on axioms: [${extra}]` : "does not depend on any axioms"}`;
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
  const code = readFileSync(".lion/proofs/dialogue/Dialogue.lean", "utf8");
  const proof = Array.from(code.matchAll(/^theorem (\w+)/gm), ([, id]) => id);
  invariant.equal(new Set(proof).size, 48);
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
    "\nend Lion.Dialogue\n";
  const expected = pass(typed);
  let rejected = 0;
  for (const [from, to, id] of faults) {
    invariant.equal(code.split(from).length, 2, from);
    invariant.equal(typed.split(from).length, 2, from);
    invariant.deepEqual(pass(typed.replace(from, to)), expected, from);
    const begin = code.indexOf(`theorem ${id} `);
    const end = code.indexOf("\n\n", begin);
    invariant.ok(begin > code.indexOf(from) && end > begin, id);
    const prefix = `${code.slice(0, end).replace(from, to)}\nend Lion.Dialogue\n`;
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
