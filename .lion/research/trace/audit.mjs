import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["s.visits ++ [(p,v)]", "(p,v) :: s.visits"],
  ["s with cut := true", "s with cut := false"],
  ["cost p < cost incumbent", "cost p ≤ cost incumbent"],
  [
    "if s.cut then s\n    else if improves",
    "if s.cut then s\n    else if s.visits.length = budget then stop s\n    else if improves",
  ],
  ["| .blocked => seen", "| .blocked => search kids seen"],
  ["| .openPath => search kids seen", "| .openPath => seen"],
  ["| .goal => {seen with best := some p}", "| .goal => seen"],
  ["(p,kids) :: push rest k", "push rest ((p,kids) :: k)"],
  ["cost p ≥ cost q", "cost p > cost q"],
  ["then ([],stop s)", "then ([],s)"],
  ["| .openPath => (push kids k,seen)", "| .openPath => (k,seen)"],
  [
    "| .goal => (k,{seen with best := some p})",
    "| .goal => (k,{s with best := some p})",
  ],
  ["| .blocked => (k,seen)", "| .blocked => (push kids k,seen)"],
  [
    "= some answer ∧\n  visits = answer.visits",
    "= some answer ∧\n  visits.length = answer.visits.length",
  ],
  [
    "| .openPath => firstMinimum rest (firstMinimum kids b)",
    "| .openPath => firstMinimum kids (firstMinimum rest b)",
  ],
  ["lo ≤ cost p ∧ Increasing", "True ∧ Increasing"],
  [
    "v.2.verdict = .openPath ∧ child v.1 x",
    "v.2.verdict = .blocked ∧ child v.1 x",
  ],
  ["| .openPath => push kids k", "| .openPath => k"],
  ["| .openPath => unlimited kids next", "| .openPath => next"],
  ["budget < full.visits.length", "budget ≤ full.visits.length"],
  ["| 3 => ⟨.blocked,7⟩", "| 3 => ⟨.blocked,8⟩"],
];

export function proof() {
  const file = ".lion/proofs/trace/Trace.lean";
  const source = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", ["-j1", file], { encoding: "utf8" })
      .trim()
      .split("\n");
  const results = check();
  const expected = Array.from(
    source.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Trace.${name}' does not depend on any axioms`
  );
  invariant.equal(expected.length, 26);
  invariant.deepEqual(results, expected);
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { encoding: "utf8", input });
  for (const [from, to] of faults) {
    invariant.equal(source.split(from).length, 2, from);
    const changed = source.replace(from, to);
    // The altered definition must elaborate before testing the proof.
    const end = changed.indexOf("\n\n", source.indexOf(from) + to.length);
    invariant.ok(end > 0, from);
    const def = compile(changed.slice(0, end));
    invariant.equal(def.status, 0, `${from}\n${def.stdout}`);
    const bad = compile(changed);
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
