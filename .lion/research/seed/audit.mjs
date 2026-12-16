import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  [
    "⟨s,c.events ++ [⟨q,c.state,s,a⟩]⟩",
    "⟨c.state,c.events ++ [⟨q,c.state,s,a⟩]⟩",
  ],
  ["c.events ++ [⟨q,c.state,s,a⟩]", "[⟨q,c.state,s,a⟩] ++ c.events"],
  ["| (.fail e,c) => (.fail e,c)", "| (.fail e,c) => (.blocked,c)"],
  ["| (.blocked,c) => (.blocked,c)", "| (.blocked,c) => no c"],
  ["| (.ok true,c) => yes c", "| (.ok true,c) => no c"],
  ["| [] => .value false", "| [] => .value true"],
  [".disj g (anyGuard gs)", ".disj (anyGuard gs) g"],
  [".conj g (allGuards gs)", ".disj g (allGuards gs)"],
  ["(k v) (casesOf k miss rest)", "(k v) miss"],
  ["gs.map (fun g => (g,v))", "gs.map (fun g => (.neg g,v))"],
  ["step (generation step seed n)", "step seed"],
  ["generation step seed (atStep+more)", "generation step seed more"],
  [
    "t.artifact (t.source t.self (t.job p))",
    "t.artifact (t.source p (t.job p))",
  ],
  [
    "t.artifact (t.execute a (t.job p))",
    "t.artifact (t.execute a (t.job t.self))",
  ],
  [
    "def next (a : B) := t.emit a t.self",
    "def next (a : B) := let _ := t.self; a",
  ],
  [
    "∀ p i, t.execute (t.reference p) i = t.source p i",
    "∀ p i, t.execute (t.reference p) i = t.execute (t.reference p) i",
  ],
  [
    ".neg (.conj (.disj (.read a) (.read b)) (.read last))",
    ".neg (.disj (.read a) (.conj (.read b) (.read last)))",
  ],
  [
    ".reply (eval (input v) stripped start)",
    ".reply (eval (input v) correctTree start)",
  ],
  [".driver => .generator", ".driver => .misgrouped"],
];

export function proof() {
  const env = { ...process.env, LEAN_PATH: "" };
  const file = ".lion/proofs/seed/Seed.lean";
  const source = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
      .trim()
      .split("\n");
  const results = check();
  const expected = Array.from(
    source.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Seed.${name}' does not depend on any axioms`
  );
  invariant.equal(expected.length, 19);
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
