import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { solve } from "./rank.mjs";

const faults = [
  ["(f false, f true)", "(f true, f false)"],
  ["snapshot (next r 2 k (finite r k))", "snapshot (next r 2 0 (finite r k))"],
  ["((n+1)+(n+1))*n", "(n+1)*n"],
  ["seq r as.length (cutoff as.length)", "seq r as.length 0"],
  [
    "seq r as.length (cutoff as.length)",
    "seq r (as.length+1) (cutoff as.length)",
  ],
  [
    "compute tab.atoms (Connect.rules (Strategy.compile g tab.rows))",
    "compute tab.atoms (Connect.rules (Strategy.compile g tab.rows.reverse))",
  ],
  [
    "Connect.rankOf (scores g tab) tab.atoms.length",
    "Connect.rankOf (scores g tab) (tab.atoms.length+1)",
  ],
  [
    "| some d => Forest.plans g tab (depth g tab) d b",
    "| some d => Forest.plans g tab (depth g tab) (d+1) b",
  ],
  [
    "| some d => Forest.plans g tab (depth g tab) d b",
    "| some d => Forest.plans g tab (depth g tab) (d-1) b",
  ],
];
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-rank-"));
  try {
    const env = { ...process.env, LEAN_PATH: dir };
    for (const [folder, name] of [
      ["unified", "Core"],
      ["signed", "Signed"],
      ["strategy", "Strategy"],
      ["rank", "Local"],
      ["rank", "Bridge"],
      ["rank", "Produce"],
      ["rank", "Check"],
      ["rank", "Connect"],
      ["forest", "Forest"],
    ]) {
      execFileSync(
        "lean",
        [
          "-j1",
          "-o",
          join(dir, `${name}.olean`),
          `.lion/proofs/${folder}/${name}.lean`,
        ],
        { env }
      );
    }
    const file = ".lion/proofs/rank/Common.lean";
    const source = readFileSync(file, "utf8");
    const check = () =>
      execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const results = check();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Rank.Common.${name}' does not depend on any axioms`
    );
    invariant.equal(expected.length, 12);
    invariant.deepEqual(results, expected);
    const compile = (input) =>
      spawnSync("lean", ["-j1", "--stdin"], { env, encoding: "utf8", input });
    for (const [from, to] of faults) {
      invariant.equal(source.split(from).length, 2, from);
      const changed = source.replace(from, to);
      // Check the declaration in isolation, including its inferred parameters.
      const end = source.indexOf("\n\n", source.indexOf(from) + from.length);
      invariant.ok(end > 0, from);
      const prefix = source.slice(0, end);
      const name = Array.from(prefix.matchAll(/^def (\w+)/gm)).at(-1)[1];
      const inspect = `${prefix}\n#check @${name}\n`;
      const original = compile(inspect);
      invariant.equal(original.status, 0, from);
      const def = compile(inspect.replace(from, to));
      invariant.equal(def.status, 0, `${from}\n${def.stdout}`);
      invariant.equal(def.stdout, original.stdout, from);
      const bad = compile(changed);
      invariant.equal(bad.status, 1, from);
      invariant.match(
        bad.stdout,
        /error: .*type mismatch|error: tactic 'rfl' failed|error: .*failed|error: .*unsolved goals/i
      );
      invariant.doesNotMatch(
        bad.stdout,
        /unknown identifier|unexpected token|unknown constant|termination proof|maximum recursion depth|timeout/i,
        from
      );
    }
    invariant.deepEqual(check(), results);
    // An independent Lean enumeration executes the fixed-bound producer.
    // Compare all three outputs including the last change of denial cost.
    const test = compile(
      source +
        `
open Lion.Rank.Local Lion.Rank.Common
def seed (m : Nat) (a : Bool) : List (List (Lit Bool)) :=
  (if m.testBit (if a then 1 else 0) then [[]] else []) ++
   ([Lit.pos false, .pos true, .neg false, .neg true].zipIdx.filterMap fun (l,j) =>
      if m.testBit ((if a then 6 else 2)+j) then some [l] else none)
#eval (List.range 1024).map fun m =>
  let c := finite (seed m) (cutoff 2)
  [false,true].map (fun a => [c.P a, c.N a, c.height a])
`
    );
    invariant.equal(test.status, 0, test.stdout.slice(0, 2000));
    const array = JSON.parse(test.stdout.slice(results.join("\n").length));
    invariant.equal(array.length, 1024);
    for (const [code, table] of array.entries()) {
      const p = [0, 1].map((i) => [
        ...(code & (1 << i) ? [[]] : []),
        ...[0, 1, -1, -2].flatMap((x, j) =>
          code & (1 << (2 + 4 * i + j)) ? [[x]] : []
        ),
      ]);
      invariant.deepEqual(table, solve(p));
    }
    return {
      proof: results,
      compared: array.length,
      rejected: faults.length,
      bytes: Buffer.byteLength(source),
      lines: source.trimEnd().split("\n").length,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
