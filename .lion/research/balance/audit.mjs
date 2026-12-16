import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, solve } from "./balance.mjs";

const faults = {
  Gap: [
    ["if f x < k then", "if f x ≤ k then"],
    ["below f k xs + 1 else", "below f k xs + 0 else"],
    ["below f k xs + 1 else", "below f k xs + 2 else"],
    ["else below f k xs", "else below f k xs + 1"],
  ],
  Balance: [
    ["if q ≤ k*(n+1) then", "if q < k*(n+1) then"],
    ["rounded n q k else k+1", "rounded n q k else k"],
    ["(n+1)*(n+1)", "n*(n+1)"],
    ["t.N a) (n+1),", "t.N a) n,"],
    ["cap n - t.N a", "t.N a"],
    ["| .neg a => t.P a * (n+1)", "| .neg a => t.P a * n"],
    [".pos a => t.N a", ".pos a => t.P a"],
    ["low (dual n t) (cap n)", "low (dual n t) (cap n + 1)"],
    ["(challenge r n t a).pred", "(challenge r n t a)"],
    ["yes r n (decode n t)", "yes r n t"],
    ["Flat t (step r n t)", "Flat t (step r (n+1) t)"],
  ],
  Iterate: [
    [
      "⟨fun _ => 0,fun _ => 0,fun _ => 0⟩",
      "⟨fun _ => 1,fun _ => 0,fun _ => 0⟩",
    ],
    [
      "⟨fun _ => 0,fun _ => 0,fun _ => 0⟩",
      "⟨fun _ => 0,fun _ => 1,fun _ => 0⟩",
    ],
    ["step r n (iterate r n k)", "step r (n+1) (iterate r n k)"],
    ["(n + 1 + cap n) * n", "(n + 1) * n"],
    [
      "iterate r as.length (budget as.length)",
      "iterate r as.length (as.length + 1)",
    ],
    ["decide (t.P a = u.P a ∧ t.N a = u.N a)", "decide (t.P a = u.P a)"],
    ["decide (t.P a = u.P a ∧ t.N a = u.N a)", "decide (t.N a = u.N a)"],
    [
      "decide (t.P a = u.P a ∧ t.N a = u.N a)",
      "decide (t.P a = u.P a ∨ t.N a = u.N a)",
    ],
    [
      "decide (t.P a = u.P a ∧ t.N a = u.N a)",
      "decide (t.P a = u.P a ∧ t.N a = u.N a ∧ t.height a = u.height a)",
    ],
    [
      "as.all (matchesAt t (step r as.length t))",
      "(as.take 1).all (matchesAt t (step r as.length t))",
    ],
    [
      "as.all (matchesAt t (step r as.length t))",
      "as.any (matchesAt t (step r as.length t))",
    ],
    [
      "as.all (matchesAt t (step r as.length t))",
      "as.all (matchesAt t (step r (as.length+1) t))",
    ],
    [
      "def odd : Rules Unit := fun _ => [[.neg ()]]",
      "def odd : Rules Unit := fun _ => [[.pos ()]]",
    ],
  ],
  Unique: [
    ["decode tab.atoms.length", "decode (tab.atoms.length+1)"],
    [
      "compute tab.atoms (Connect.rules (Strategy.compile g tab.rows))",
      "compute tab.atoms (Connect.rules (Strategy.compile g tab.rows.reverse))",
    ],
    [
      "Connect.rankOf (value g tab) tab.atoms.length",
      "Connect.rankOf (value g tab) (tab.atoms.length+1)",
    ],
  ],
};
const folders = [
  ["unified", "Core"],
  ["signed", "Signed"],
  ["strategy", "Strategy"],
  ["rank", "Local"],
  ["rank", "Produce"],
  ["rank", "Bridge"],
  ["rank", "Connect"],
  ["forest", "Forest"],
];

const compareLean = `import Unique
open Lion.Rank.Local Lion.Balance
def seed (m : Nat) (a : Bool) : List (List (Lit Bool)) :=
  (if m.testBit (if a then 1 else 0) then [[]] else []) ++
   ([Lit.pos false, .pos true, .neg false, .neg true].zipIdx.filterMap fun (l,j) =>
      if m.testBit ((if a then 6 else 2)+j) then some [l] else none)
def rows (i : Nat) : Table Bool :=
  let x := i / 40
  let y := i % 40
  ⟨fun a => (if a then y else x) / 10,fun a => (if a then y else x) % 10,fun _ => 0⟩
def accepted (m : Nat) : List Nat :=
  let rs := seed m
  (List.range 1600).filter fun i => check [false,true] rs (rows i)
#eval (List.range 1024).map accepted
`;
function differential(run) {
  const accepted = JSON.parse(run(compareLean));
  invariant.equal(accepted.length, 1024);
  let tested = 0;
  for (const [m, ids] of accepted.entries()) {
    const program = [0, 1].map((a) => [
      ...(m & (1 << a) ? [[]] : []),
      ...[0, 1, -1, -2].flatMap((x, j) =>
        m & (1 << (2 + 4 * a + j)) ? [[x]] : []
      ),
    ]);
    const rows = [];
    const decode = (i) => [Math.floor(i / 10), i % 10];
    for (let i = 0; i < 1600; i++) {
      const t = [decode(Math.floor(i / 40)), decode(i % 40)];
      if (check(program, t)) {
        rows.push(i);
        invariant.deepEqual(solve(program), t);
      }
      tested++;
    }
    invariant.equal(rows.length, 1);
    invariant.deepEqual(ids, rows);
  }
  return { tested, accepted: accepted.length };
}
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-balance-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const x = compile(input);
    invariant.equal(x.status, 0, x.stdout.slice(-700));
    return x.stdout;
  };
  const file = (folder, key) => `.lion/proofs/${folder}/${key}.lean`;
  const build = (folder, key) =>
    execFileSync(
      "lean",
      ["-j1", "-o", join(dir, `${key}.olean`), file(folder, key)],
      { env, encoding: "utf8" }
    );
  try {
    for (const [folder, key] of folders) {
      build(folder, key);
    }
    let rejected = 0,
      lines = 0,
      bytes = 0;
    const proof = [];
    for (const key of ["Gap", "Balance", "Project", "Iterate", "Unique"]) {
      const name = file("balance", key);
      const code = readFileSync(name, "utf8");
      lines += code.trimEnd().split("\n").length;
      bytes += Buffer.byteLength(code);
      const results = build("balance", key);
      const expected = Array.from(
        code.matchAll(/^#print axioms (.+)$/gm),
        ([, id]) => `'Lion.Balance.${id}' does not depend on any axioms`
      );
      invariant.deepEqual(results.trim().split("\n"), expected);
      proof.push(...expected);
      for (const [from, to] of faults[key] ?? []) {
        invariant.equal(code.split(from).length, 2, from);
        const end = code.indexOf("\n\n", code.indexOf(from) + from.length);
        invariant.ok(end > 0, from);
        const prefix = code.slice(0, end);
        const def = Array.from(prefix.matchAll(/^def (\w+)/gm)).at(-1)[1];
        const typed = `${prefix}\n#check @${def}\n`;
        invariant.deepEqual(pass(typed.replace(from, to)), pass(typed), from);
        // Bounds and monotonicity alone still hold for a different cap.
        // Exercise their callers in the projection and iteration theorems too.
        const clients =
          key === "Balance"
            ? ["Gap", "Project", "Iterate"]
                .map((x) =>
                  readFileSync(file("balance", x), "utf8").replace(
                    /^import .*$/gm,
                    ""
                  )
                )
                .join("\n")
            : "";
        if (clients && from === faults.Balance[0][0]) {
          pass(`${code}\n${clients}`);
        }
        const fail = compile(`${code.replace(from, to)}\n${clients}`);
        invariant.equal(fail.status, 1, from);
        invariant.match(
          fail.stdout,
          /error: .*type mismatch|error: .*failed|error: .*unsolved goals|error: .*could not unify/i,
          `${from} ${fail.stdout.slice(0, 180)}`
        );
        invariant.doesNotMatch(
          fail.stdout,
          /unknown identifier|unexpected token|unknown constant|termination proof|maximum recursion depth|timeout/i,
          from
        );
        rejected++;
      }
      invariant.equal(pass(code), results);
    }
    invariant.equal(new Set(proof).size, 38);
    return { proof, rejected, lines, bytes, compare: differential(pass) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
