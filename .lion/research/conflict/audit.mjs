import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = {
  Conflict: [
    ["e = s ++ t", "e = s ++ t.take 1"],
    ["fun e => f e ∨ g e", "fun e => f [] ∨ g e"],
    [
      "times (f j) (product f js)",
      "times (fun e => f j e ∧ e ≠ []) (product f js)",
    ],
    ["| [] => fun e => e = []", "| [] => fun e => e ≠ []"],
    ["p w = true ∧ e = [w]", "p w = false ∧ e = [w]"],
    ["!g.worlds.any b || g.answers.any", "g.worlds.any b || g.answers.any"],
    [
      "(g.replies c).any (fun r => g.worlds.any",
      "(g.replies c).all (fun r => g.worlds.any",
    ],
    ["b w && g.step c w r v", "b w && g.step c v r w"],
    ["(g.replies c).all (fun r => next", "(g.replies c).any (fun r => next"],
    ["g.done b || g.commands.any", "g.done b || g.commands.all"],
    ["pick g.worlds (fun w => !p w)", "pick g.worlds (fun w => p w)"],
    [
      "times (pick g.worlds (fun _ => true))",
      "times (pick g.worlds (fun _ => false))",
    ],
    [
      "(fun w => g.step c w r v)) targets e",
      "(fun w => g.step c v r w)) targets e",
    ],
    [
      "(fun w => g.step c w r v)) targets e",
      "(fun w => g.step c w r v)) (targets.take 1) e",
    ],
    [
      "sum (g.replies c) (g.pull f c)",
      "sum ((g.replies c).take 1) (g.pull f c)",
    ],
    [
      "product (g.failure (loss n)) g.commands",
      "product (g.failure (loss n)) (g.commands.take 1)",
    ],
    ["goal w a := decide (w ≠ a)", "goal w a := decide (w = a)"],
    ["(r == (shared || w))", "(r == (shared && w))"],
  ],
  Disclose: [
    ["keep i = true → diff w i = false", "keep i = true → diff w i = true"],
    [
      "product (fun w => pick keys (diff w)) rows",
      "product (fun w => pick keys (diff w)) rows.tail",
    ],
    ["fun i => !(k i)", "fun i => k i"],
    ["∀ i ∈ xs, k i = false", "∀ i ∈ xs, k i = true"],
    ["pick edge (fun _ => true)", "pick edge (fun _ => false)"],
    ["fun xs => xs ∈ edges", "fun xs => xs ∈ edges.tail"],
  ],
};
const folders = [
  ["unified", "Core"],
  ["signed", "Signed"],
  ["strategy", "Strategy"],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-conflict-"));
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
    for (const key of ["Conflict", "Disclose"]) {
      const name = file("conflict", key);
      const code = readFileSync(name, "utf8");
      lines += code.trimEnd().split("\n").length;
      bytes += Buffer.byteLength(code);
      const results = build("conflict", key);
      const expected = Array.from(
        code.matchAll(/^#print axioms (.+)$/gm),
        ([, id]) =>
          `'Lion.Conflict.${key === "Disclose" ? "Disclose." : ""}${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 26);
    return { proof, rejected, lines, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
