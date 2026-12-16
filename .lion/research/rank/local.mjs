import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["cost", "| .pos a => t.P a", "| .pos a => t.N a"],
  ["cost", "| .neg a => t.N a", "| .neg a => t.P a"],
  ["opposite", "| .pos a => t.N a", "| .pos a => t.P a"],
  ["opposite", "| .neg a => t.P a", "| .neg a => t.N a"],
  ["descends", "t.height c < t.height a", "t.height c ≤ t.height a"],
  ["descends", "t.N c = t.N a", "t.N c = t.P a"],
  ["Accept", "capP : ∀ a, t.P a ≤ n + 1", "capP : ∀ a, t.P a ≤ n + 2"],
  ["Accept", "capN : ∀ a, t.N a ≤ n + 1", "capN : ∀ a, t.N a ≤ n + 2"],
  ["Accept", "start : ∀ a, 0 < t.P a", "start : ∀ a, 0 ≤ t.P a"],
  ["Accept", "(t.P a ≤ d + 1 ↔", "(t.P a ≤ d ↔"],
  ["Accept", "cost t l ≤ d)", "cost t l < d)"],
  ["Accept", "d ≤ n → (t.N a ≤ d ↔", "d < n → (t.N a ≤ d ↔"],
  ["Accept", "opposite t l ≤ d)", "opposite t l ≤ d + 1)"],
  ["Accept", "support : ∀ a, 0 < t.N a", "support : ∀ a, 1 < t.N a"],
  ["Accept", "t.N a ≤ opposite t l ∧", "t.N a ≤ cost t l ∧"],
  ["P", "fun a => t.P a ≤ d", "fun a => t.P a < d"],
  ["W", "fun a => d < t.N a", "fun a => d ≤ t.N a"],
  ["holds", "| .pos a => x a", "| .pos a => ¬ x a"],
  ["holds", "| .neg a => ¬ y a", "| .neg a => y a"],
  ["Step", "holds x y l", "holds y x l"],
  ["Closed", "Step r x y a → x a", "Step r x y a → y a"],
  ["Least", "Closed r y x → x a", "Closed r y x → y a"],
  ["layer", "| 0 => fun _ => False", "| 0 => fun _ => True"],
  ["layer", "(Least r (layer r d))", "(layer r d)"],
];

export function proof() {
  const file = ".lion/proofs/rank/Local.lean";
  const source = readFileSync(file, "utf8");
  const run = () =>
    execFileSync("lean", ["-j1", file], { encoding: "utf8" })
      .trim()
      .split("\n");
  const results = run();
  const expected = Array.from(
    source.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Rank.Local.${name}' does not depend on any axioms`
  );
  invariant.equal(new Set(expected).size, 10);
  invariant.deepEqual(results, expected);

  // Compare the types of every mutated definition before asking Lean
  // whether the proofs still elaborate with that definition.
  const names = [...new Set(faults.map(([name]) => name))];
  const signatures = (text) => {
    const boundary = text.indexOf("theorem stepMap");
    invariant.ok(boundary > 0);
    const input = [
      text.slice(0, boundary),
      ...names.map((name) => `#check @${name}`),
    ].join("\n");
    return execFileSync("lean", ["-j1", "--stdin"], {
      input,
      encoding: "utf8",
    });
  };
  const clean = signatures(source);
  for (const [name, from, to] of faults) {
    invariant.equal(source.split(from).length, 2, from);
    const prefix = source.slice(0, source.indexOf(from));
    invariant.equal(
      [...prefix.matchAll(/^(?:def|structure) (\w+)/gm)].at(-1)[1],
      name,
      from
    );
    const input = source.replace(from, to);
    invariant.equal(signatures(input), clean);
    const bad = spawnSync("lean", ["-j1", "--stdin"], {
      input,
      encoding: "utf8",
    });
    invariant.equal(bad.status, 1, from);
    invariant.match(
      bad.stdout,
      /error: .*(?:type mismatch|could not unify|function expected at)/i,
      from
    );
    invariant.doesNotMatch(
      bad.stdout,
      /unknown identifier|unexpected token|unknown constant|termination proof|maximum recursion depth|timeout/i,
      from
    );
  }
  invariant.deepEqual(run(), results);
  return {
    proof: results,
    rejected: faults.length,
    definitions: names,
    bytes: Buffer.byteLength(source),
    lines: source.trimEnd().split("\n").length,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
