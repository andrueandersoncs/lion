import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = {
  Supports: [
    ["| [], _ => false", "| [], _ => true"],
    [
      "if w = x then true else present xs w",
      "if w = x then false else present xs w",
    ],
    ["if w = x then s.zero else p w", "if w ≠ x then s.zero else p w"],
    [
      "if w = x then s.zero else p w",
      "if w = x then s.add (p x) s.zero else p w",
    ],
    [
      "s.add (p x) (bill (s.waive p x) xs)",
      "s.add (s.waive p x x) (bill (s.waive p x) xs)",
    ],
    [
      "s.add (p x) (bill (s.waive p x) xs)",
      "s.add (p x) (s.add (p x) (bill (s.waive p x) xs))",
    ],
    ["∃ e, f e ∧ s.le (s.bill p e) k", "∃ e, f e ∧ s.le k (s.bill p e)"],
    [
      "∀ p k, s.Within f p k → s.Within g p k",
      "∀ p k, s.Within g p k → s.Within f p k",
    ],
    ["if b w then s.zero else fee", "if b w then fee else s.zero"],
    [
      "| some p, some q => some (p + q)",
      "| some p, some q => some (p + q + 1)",
    ],
    ["| some p, some q => p ≤ q", "| some p, some q => p < q"],
    ["| none, some _ => False", "| none, some _ => True"],
    ["fun e => e ∈ xs", "fun e => e ∈ xs.take 1"],
    [
      "pay (p w) (byOccurrence p ws)",
      "pay (p w) (pay (p w) (byOccurrence p ws))",
    ],
    ["if w then some 3 else some 2", "if w then some 4 else some 2"],
    ["if w then some 0 else some 2", "if w then some 1 else some 2"],
    ["e = [false] ∨ e = [false,true]", "e = [false] ∨ e = [true]"],
    ["f e ∧ ∀ d, f d → extended.le", "f e ∧ ∀ d, f d → ¬extended.le"],
  ],
};
const folders = [
  ["unified", "Core"],
  ["signed", "Signed"],
  ["strategy", "Strategy"],
  ["conflict", "Conflict"],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-supports-"));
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
    for (const key of ["Supports"]) {
      const name = file("supports", key);
      const code = readFileSync(name, "utf8");
      lines += code.trimEnd().split("\n").length;
      bytes += Buffer.byteLength(code);
      const results = build("supports", key);
      const expected = Array.from(
        code.matchAll(/^#print axioms (.+)$/gm),
        ([, id]) => `'Lion.Supports.${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 16);
    return { proof, rejected, lines, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
