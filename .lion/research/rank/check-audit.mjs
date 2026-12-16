import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "./check.mjs";

const faults = [
  ["rangeOK", "decide (1 ≤ t.P a)", "decide (0 ≤ t.P a)"],
  ["rangeOK", "decide (t.P a ≤ n+1)", "decide (t.P a ≤ n+2)"],
  ["rangeOK", "decide (t.N a ≤ n+1)", "decide (t.N a ≤ n+2)"],
  ["earlier", "| .neg _ => true", "| .neg _ => false"],
  [
    "earlier",
    "decide (t.height c < t.height a)",
    "decide (t.height c ≤ t.height a)",
  ],
  ["backed", "decide (opposite t l > t.N a)", "decide (opposite t l ≥ t.N a)"],
  ["backed", "decide (opposite t l = t.N a)", "decide (cost t l = t.N a)"],
  ["backed", "&& earlier t a l", "|| earlier t a l"],
  ["posUpper", "decide (t.P a = n+1)", "decide (t.P a = n)"],
  ["posUpper", "decide (cost t l < t.P a)", "decide (cost t l ≤ t.P a)"],
  [
    "posUpper",
    "(r a).any (fun b => b.all (fun l",
    "(r a).all (fun b => b.all (fun l",
  ],
  ["posLower", "decide (t.P a = 1)", "decide (t.P a = 0)"],
  ["posLower", "decide (cost t l ≥ t.P a - 1)", "decide (cost t l ≥ t.P a)"],
  ["posLower", "b.any (fun l => decide (cost", "b.all (fun l => decide (cost"],
  ["negUpper", "decide (t.N a = n+1)", "decide (t.N a = n)"],
  [
    "negUpper",
    "decide (opposite t l ≤ t.N a)",
    "decide (opposite t l < t.N a)",
  ],
  [
    "negUpper",
    "b.any (fun l => decide (opposite",
    "b.all (fun l => decide (opposite",
  ],
  ["negLower", "decide (t.N a = 0)", "decide (t.N a = 1)"],
  ["negLower", "b.all (backed t a)", "b.any (backed t a)"],
  [
    "row",
    "negUpper r n t a && negLower r t a",
    "negUpper r n t a && negUpper r n t a",
  ],
  [
    "check",
    "atoms.all (rangeOK atoms.length t)",
    "atoms.any (rangeOK atoms.length t)",
  ],
  [
    "check",
    "atoms.all (row r atoms.length t)",
    "atoms.all (row r (atoms.length+1) t)",
  ],
];

// These generators are independent. Compare the complete set of accepted
// indices rather than a count or a comparison with a particular producer.
// Each integer i = 4 * unary-rule mask + fact mask. h names one of all
// three relative height orders. Four additional programs exercise bodies
// with repeated, mixed, and conflicting premises.
const evaluation = `
open Lion.Rank.Local Lion.Rank.Check
def signed : List (List (Lit Bool)) := [[.pos false],[.pos true],[.neg false],[.neg true]]

def basis (code : Nat) (a : Bool) : List (List (Lit Bool)) :=
  let hs := (if code.testBit (if a then 1 else 0) then [[]] else [])
  hs ++ (signed.zipIdx.filterMap fun (clause,i) =>
    if code.testBit ((if a then 6 else 2) + i) then some clause else none)

def cert (w : Nat) (h : Nat) : Table Bool where
  P a := if a then w / 16 % 4 else w % 4
  N a := if a then w / 64 % 4 else w / 4 % 4
  height a := if h = (if a then 1 else 2) then 1 else 0

def extra : List (Rules Bool) :=
  [fun a => if a then [[.pos false,.pos false]] else [[]],
   fun a => if a then [[.neg false,.pos true],[.pos true,.neg false]] else [[.neg true]],
   fun a => if a then [] else [[.neg true,.neg true],[.pos true,.neg false]],
   fun a => if a then [[.pos false,.neg false]] else [[.pos true,.neg false],[.pos true,.neg false]]]

def verdicts : List Nat := Id.run do
  let mut hits := []
  let mut count := 0
  for (r,i) in (((List.range 1024).map basis) ++ extra).zipIdx do
    for w in [:256] do
      for h in [:3] do
        count := count + 1
        if check [false,true] r (cert w h) then
          hits := (i*768 + w*3 + h) :: hits
  return count :: hits.reverse

#eval verdicts

`;

function differential(evaluate) {
  const [visited, ...lean] = JSON.parse(evaluate(evaluation));
  const extras = [
    [[[]], [[0, 0]]],
    [
      [[-2]],
      [
        [-1, 1],
        [1, -1],
      ],
    ],
    [
      [
        [-2, -2],
        [1, -1],
      ],
      [],
    ],
    [
      [
        [1, -1],
        [1, -1],
      ],
      [[0, -1]],
    ],
  ];
  const labels = [0, 1, -1, -2];
  const programs = Array.from({ length: 1024 }, (_, code) =>
    [0, 1].map((head) => {
      const rules = code & (1 << head) ? [[]] : [];
      for (const [i, x] of labels.entries()) {
        if ((code >> 2) & (1 << (4 * head + i))) {
          rules.push([x]);
        }
      }
      return rules;
    })
  );
  invariant.equal(new Set(programs.map((p) => JSON.stringify(p))).size, 1024);
  const rows = Array.from({ length: 256 }, (_, w) =>
    [
      [0, 0],
      [0, 1],
      [1, 0],
    ].map(([a, b]) => [
      [w & 3, (w >> 2) & 3, a],
      [(w >> 4) & 3, (w >> 6) & 3, b],
    ])
  ).flat();
  const js = [];
  let tested = 0;
  for (const p of programs.concat(extras)) {
    const before = js.length;
    for (const table of rows) {
      const accepted = check(p, table);
      invariant.equal(typeof accepted, "boolean");
      if (accepted) {
        js.push(tested);
      }
      tested++;
    }
    invariant.ok(js.length > before);
  }
  invariant.equal(tested, 789_504);
  invariant.equal(visited, tested);
  invariant.deepEqual(lean, js);
  const unary = js.filter((x) => x < 1024 * 768).length;
  return {
    tested,
    accepted: js.length,
    unary: { tested: 1024 * 768, accepted: unary },
    multi: { tested: extras.length * 768, accepted: js.length - unary },
    digest: createHash("sha256").update(JSON.stringify(lean)).digest("hex"),
  };
}

export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-rank-check-"));
  try {
    const options = {
      encoding: "utf8",
      env: { ...process.env, LEAN_PATH: dir },
    };
    const compile = (input) =>
      execFileSync("lean", ["-j1", "--stdin"], { ...options, input });
    execFileSync(
      "lean",
      ["-j1", "-o", join(dir, "Local.olean"), ".lion/proofs/rank/Local.lean"],
      options
    );
    const file = ".lion/proofs/rank/Check.lean";
    const source = readFileSync(file, "utf8");
    const replay = () =>
      execFileSync("lean", ["-j1", file], options).trim().split("\n");
    const results = replay();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Rank.Check.${name}' does not depend on any axioms`
    );
    invariant.equal(new Set(expected).size, 7);
    invariant.deepEqual(results, expected);
    const definitions = [...new Set(faults.map(([name]) => name))];
    const signatures = (text) => {
      const end = text.indexOf("private theorem both");
      invariant.ok(end > 0);
      return compile(
        [
          text.slice(0, end),
          ...definitions.map((name) => `#check @${name}`),
        ].join("\n")
      );
    };
    const clean = signatures(source);
    for (const [name, from, to] of faults) {
      invariant.equal(source.split(from).length, 2, from);
      const prefix = source.slice(0, source.indexOf(from));
      invariant.equal(
        [...prefix.matchAll(/^def (\w+)/gm)].at(-1)[1],
        name,
        from
      );
      const input = source.replace(from, to);
      invariant.equal(signatures(input), clean, from);
      const bad = spawnSync("lean", ["-j1", "--stdin"], { ...options, input });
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
    invariant.deepEqual(replay(), results);
    const compare = differential((patch) => {
      const out = compile(`${source}\n${patch}`);
      const start = `${results.join("\n")}\n`;
      invariant.ok(out.startsWith(start));
      return out.slice(start.length);
    });
    return {
      proof: results,
      rejected: faults.length,
      definitions,
      compare,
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
