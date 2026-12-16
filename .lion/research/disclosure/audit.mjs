import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = {
  Teach: [
    ["r = p.read c w ∧ v = w", "r = p.read c w ∨ v = w"],
    ["c :: path w (next (p.read c w))", "path w (next (p.read c w))"],
    ["| .ret a => a", "| .ret a => !a"],
    ["p.read c u ≠ p.read c v", "p.read c u = p.read c v"],
    ["| [] => .ret true", "| [] => .ret false"],
    [
      "if r = p.read c u then screen cs else .ret false",
      "if r = p.read c u then .ret false else screen cs",
    ],
    [
      "if r = p.read c u then screen cs else .ret false",
      "if r = p.read c u then screen cs else .ret true",
    ],
    [
      "if r = p.read c u then screen cs else .ret false",
      "if r = p.read c u then .ret cs.isEmpty else .ret false",
    ],
    [
      "t.must (fun v a => a = target v) w",
      "t.must (fun v a => a = !target v) w",
    ],
    ["target w = false → p.Split xs u w", "target w = true → p.Split xs u w"],
    ["xs.length ≤ k ∧ p.Hits", "xs.length ≤ k+1 ∧ p.Hits"],
    ["target w = true → ∀ c, p.read c u", "target w = false → ∀ c, p.read c u"],
    ["label v ≠ label w → p.Split", "label v = label w → p.Split"],
    [
      "if c then w.isSome else w.getD false",
      "if c then w.isSome else w.getD true",
    ],
    ["fun w => Option.isNone w", "fun w => Option.isSome w"],
    ["fun w => w.getD true", "fun w => w.getD false"],
  ],
};
const folders = [
  ["unified", "Core"],
  ["signed", "Signed"],
  ["strategy", "Strategy"],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-disclosure-"));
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
    for (const key of ["Teach"]) {
      const name = file("disclosure", key);
      const code = readFileSync(name, "utf8");
      lines += code.trimEnd().split("\n").length;
      bytes += Buffer.byteLength(code);
      const results = build("disclosure", key);
      const expected = Array.from(
        code.matchAll(/^#print axioms (.+)$/gm),
        ([, id]) => `'Lion.Disclosure.${id}' does not depend on any axioms`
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
