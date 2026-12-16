import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["def empty : Val A := fun _ => false", "def empty : Val A := fun _ => true"],
  [
    "step scalar p (inner scalar cs empty p n) cs",
    "step scalar p (inner scalar cs empty (fun _ => true) n) cs",
  ],
  [
    "step scalar p (inner scalar cs empty p n) cs",
    "step scalar p (inner scalar cs empty p (n - 1)) cs",
  ],
  ["| 0 => empty", "| 0 => advance cs n empty"],
  ["advance cs n (P n d)", "advance cs n (P n (d-d))"],
  ["advance cs n (P n d)", "advance cs n (advance cs n (P n d))"],
  ["inner scalar cs empty (P cs n d) n", "inner scalar cs empty (P cs n d) d"],
  [
    "inner scalar cs empty (P cs n d) n",
    "inner scalar cs empty (P cs n (d+1)) n",
  ],
  [
    "inner scalar cs empty (P cs n d) n",
    "inner scalar cs empty (P cs n (d-1)) n",
  ],
  ["fun a => !(W cs n d a)", "fun a => W cs n d a"],
  ["fun a => !(W cs n d a)", "fun a => !(P cs n d a)"],
  ["⟨P cs n d,W cs n d⟩", "⟨W cs n d,P cs n d⟩"],
  ["run scalar cs empty n (2*n)", "run scalar cs empty n (n-1)"],
  ["⟨true,[.pos false]⟩]", "⟨true,[.pos true]⟩]"],
  ["⟨true,[.neg false]⟩]", "⟨true,[.pos false]⟩]"],
];
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-rank-"));
  try {
    const env = { ...process.env, LEAN_PATH: dir };
    for (const [folder, name] of [
      ["unified", "Core"],
      ["signed", "Signed"],
      ["strategy", "Strategy"],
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
    const file = ".lion/proofs/rank/Bridge.lean";
    const source = readFileSync(file, "utf8");
    const check = () =>
      execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const results = check();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Bridge.${name}' does not depend on any axioms`
    );
    invariant.equal(expected.length, 17);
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
        /error: .*type mismatch|error: tactic 'rfl' failed/i
      );
      invariant.doesNotMatch(
        bad.stdout,
        /unknown identifier|unexpected token|unknown constant|termination proof|maximum recursion depth|timeout/i,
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
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
