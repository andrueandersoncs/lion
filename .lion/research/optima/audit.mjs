import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = {
  Optima: [
    ["| _, .pass, [] => true", "| _, .pass, [] => false"],
    [
      "| _, .skip _ t, _ :: xs => accepts t xs",
      "| _, .skip _ t, b :: xs => accepts t xs && !b",
    ],
    [
      "| p :: ps, true :: xs => cost ps xs + p",
      "| p :: ps, true :: xs => cost ps xs + p + 1",
    ],
    ["| some k => some (k + p)", "| some k => some (k + p + 1)"],
    ["if i ≤ j then some i else some j", "if i ≥ j then some i else some j"],
    [
      "if i ≤ j then some i else some j",
      "if i ≤ j then some i else some (j+1)",
    ],
    [
      "| _, .fail => none\n  | _, .pass => some 0",
      "| _, .fail => some 0\n  | _, .pass => some 0",
    ],
    ["| _, .skip _ t => scalar t", "| _, .skip p t => charge p (scalar t)"],
    [
      "| _, .test p lo hi => lower (scalar lo) (charge p (scalar hi))",
      "| _, .test p lo hi => lower (charge p (scalar lo)) (scalar hi)",
    ],
    ["let h := charge p hi.price", "let h := charge (p+1) hi.price"],
    [
      "if best = lo.price then lo.member xs else false",
      "if best = lo.price then hi.member xs else false",
    ],
    [
      "if best = h then hi.member xs else false",
      "if best = h ∧ best ≠ lo.price then hi.member xs else false",
    ],
    [
      "| false :: xs => (rich t).member xs",
      "| true :: xs => (rich t).member xs",
    ],
    ["| false :: xs => (rich t).member xs", "| _ :: xs => (rich t).member xs"],
    [
      "| _, .pass => ⟨some 0,List.isEmpty⟩",
      "| _, .pass => ⟨some 0,fun _ => true⟩",
    ],
    [
      "| _, .skip p t => 0 < p ∧ PaidSkips t",
      "| _, .skip p t => 0 ≤ p ∧ PaidSkips t",
    ],
    [
      ".test a (.test b .fail .pass) (.test b .pass .fail)",
      ".test a (.test b .fail .pass) (.test b .fail .pass)",
    ],
    ["| some xs => some (false :: xs)", "| some xs => some (true :: xs)"],
  ],
};
const folders = [];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-optima-"));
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
    for (const key of ["Optima"]) {
      const name = file("optima", key);
      const code = readFileSync(name, "utf8");
      lines += code.trimEnd().split("\n").length;
      bytes += Buffer.byteLength(code);
      const results = build("optima", key);
      const expected = Array.from(
        code.matchAll(/^#print axioms (.+)$/gm),
        ([, id]) => `'Lion.Optima.${id}' does not depend on any axioms`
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
