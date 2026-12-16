import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = {
  Choices: [
    ["history (g.mul x d) ds", "history (g.mul (g.mul x d) d) ds"],
    ["g.mul y (g.inv x)", "g.mul y (g.mul x (g.inv x))"],
    [
      "step s d := fun z => s (g.mul d z)",
      "step s d := fun z => s (g.mul d (g.mul d z))",
    ],
    [
      "step s d := choose same (g.mul s d) rs",
      "step s d := choose same (g.mul (g.mul s d) d) rs",
    ],
    [
      "m.see (m.run (m.encode x) ds) = f (g.history x ds)",
      "m.see (m.run (m.encode x) ds) = f (g.history x (ds.take 1))",
    ],
    ["edits.all (fun d => decide", "edits.any (fun d => decide"],
    [
      "if rs.any (same x) then rs else x :: rs",
      "if rs.all (same x) then rs else x :: rs",
    ],
    [
      "if rs.any (same x) then rs else x :: rs",
      "if rs.any (same x) then x :: rs else rs",
    ],
    [
      "if same x r then r else choose x rs",
      "if same x r then x else choose x rs",
    ],
    [
      "if same x r then r else choose x rs",
      "if same x r then r else choose r rs",
    ],
    [
      "def parity (x : Pair) := x.1 ^^ x.2",
      "def parity (x : Pair) := x.1 || x.2",
    ],
    ["def axis (x : Pair) := x.1", "def axis (x : Pair) := x.2"],
    [
      "def joint (x : Pair) := x.1 && x.2",
      "def joint (x : Pair) := x.1 ^^ x.2",
    ],
    ["history (g.mul x d) ds", "history (g.mul d x) ds"],
    ["g.mul y (g.inv x)", "g.mul (g.inv x) y"],
    ["∀ z, f (g.mul p z) = f z", "∀ z, f (g.mul z p) = f z"],
  ],
};
const folders = [];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-choices-"));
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
    for (const key of ["Choices"]) {
      const name = file("choices", key);
      const code = readFileSync(name, "utf8");
      lines += code.trimEnd().split("\n").length;
      bytes += Buffer.byteLength(code);
      const results = build("choices", key);
      const expected = Array.from(
        code.matchAll(/^#print axioms (.+)$/gm),
        ([, id]) => `'Lion.Choices.${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 27);
    return { proof, rejected, lines, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
