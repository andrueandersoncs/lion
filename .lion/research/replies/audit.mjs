import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = {
  Groups: [
    ["if p a then a :: restrictTo", "if !(p a) then a :: restrictTo"],
    ["b.states.all fun w", "b.states.any fun w"],
    ["es.any fun e => decide (e.1 = w)", "es.any fun e => decide (e.2.2 = w)"],
    [
      "if has b.states w && !(has seen r)",
      "if has b.states w || !(has seen r)",
    ],
    ["r :: labels b (r :: seen) es", "r :: labels b seen es"],
    ["else labels b seen es", "else labels b (r :: seen) es"],
    ["es.any fun e => has b.states e.1", "es.all fun e => has b.states e.1"],
    ["decide (e.2.1 = r)", "decide (e.2.1 ≠ r)"],
    ["decide (e.2.2 = v)", "decide (e.1 = v)"],
    ["xs.any fun y => decide (y = x)", "xs.any fun y => decide (y ≠ x)"],
    ["⟨v :: vs, v, .head _⟩", "⟨v :: vs ++ vs, v, .head _⟩"],
    [
      "pack b (restrictTo (possible b es r) ws)",
      "pack b (restrictTo (possible b es r) ws.reverse)",
    ],
    [
      "if enabled b es then (labels b [] es).map",
      "if enabled b es then (labels b [] es).reverse.map",
    ],
    ["if enabled b es then", "if !(enabled b es) then"],
    ["(1,9,0)", "(1,9,1)"],
    ["(2,0,1),(0,9,1)", "(0,0,1),(0,9,1)"],
  ],
  Proposal: [
    ["| [], [] => true", "| [], [] => false"],
    ["decide (label r = x)", "decide (label r ≠ x)"],
    ["&& accept z y &&", "&& (!accept z y) &&"],
    ["&& accept z y &&", "|| accept z y ||"],
    ["| _, _ => false", "| _, _ => true"],
    ["| .answer _ => true", "| .answer _ => false"],
    ["accept (g.groups b c) ys", "accept (g.groups b c).reverse ys"],
    ["accept (g.groups b c) ys", "accept ((g.groups b c).take 1) ys"],
    ["tab.rows.any fun row", "tab.rows.all fun row"],
    ["within d (price g rank b m)", "within (d-1) (price g rank b m)"],
    ["&& inspect g accept b p", "|| inspect g accept b p"],
    ["(check d) (d+1)", "(check d) d"],
    ["| none => false", "| none => true"],
    [
      "| some d => check g tab rank d b p",
      "| some d => check g tab rank (d+1) b p",
    ],
  ],
  Recover: [
    [
      "fun a => match row a with | none => n+1 | some d => d+1",
      "fun a => match row a with | none => n | some d => d+1",
    ],
    [
      "fun a => match row a with | none => n+1 | some d => d+1",
      "fun a => match row a with | none => n+1 | some d => d",
    ],
    [
      "fun a => match row a with | none => 0 | some d => cap n - (d+1)",
      "fun a => match row a with | none => 1 | some d => cap n - (d+1)",
    ],
    [
      "fun a => match row a with | none => 0 | some d => cap n - (d+1)",
      "fun a => match row a with | none => 0 | some d => cap n - d",
    ],
  ],
  Keys: [
    [
      "(recover tab.atoms.length claim) &&",
      "(recover tab.atoms.length claim) ||",
    ],
    [
      "(recover tab.atoms.length claim) &&",
      "(recover (tab.atoms.length + 1) claim) &&",
    ],
    [
      "submitted (indexed g u) tab claim k p",
      "!submitted (indexed g u) tab claim k p",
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
  ...["Gap", "Balance", "Project", "Iterate", "Unique"].map((k) => [
    "balance",
    k,
  ]),
];

export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-replies-"));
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
    for (const key of ["Groups", "Recover", "Proposal", "Keys"]) {
      const name = file("replies", key);
      const code = readFileSync(name, "utf8");
      lines += code.trimEnd().split("\n").length;
      bytes += Buffer.byteLength(code);
      const results = build("replies", key);
      const expected = Array.from(
        code.matchAll(/^#print axioms (.+)$/gm),
        ([, id]) =>
          `'Lion.Replies.${key === "Keys" ? "Keys." : ""}${id}' does not depend on any axioms`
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
        const fail = compile(code.replace(from, to));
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
    invariant.equal(new Set(proof).size, 49);
    return { proof, rejected, lines, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
