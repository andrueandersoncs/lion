import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["def room (n : Nat) := n - 1", "def room (n : Nat) := n - 2"],
  ["def room (n : Nat) := n - 1", "def room (n : Nat) := n - 0"],
  [
    "fixed + (literals + uses + extra)",
    "fixed + (literals + uses * 0 + extra)",
  ],
  ["f n + pooled f ns", "f n + f n + pooled f ns"],
  ["1000 + (1000 * (k + 1)) / m", "1000 + (1000 * k) / m"],
  ["1000 + (1000 * (k + 1)) / m", "1000 + (1000 * (k + 1) + m - 1) / m"],
  ["1000 + (1000 * (k + 1)) / m", "1000 + (1000 * (k + 1)) / (m + 1)"],
  ["u * price k m", "(u + 1) * price k m"],
  ["if u = 0 then 0 else 1000", "if u = 0 then 1000 else 1000"],
  ["else 1000 * (u + k + 1)", "else 1000 * (u + k + 0)"],
  [
    "bind (arg i) (fun r => expand arg (next r))",
    "bind (arg i) (fun r => bind (arg i) (fun _ => expand arg (next r)))",
  ],
  ["out.state,xs ++ out.trace", "out.state,out.trace ++ xs"],
  [
    "prepend out.trace (k v out.state)",
    "prepend (out.trace ++ out.trace) (k v out.state)",
  ],
  ["⟨.refused,out.state,out.trace⟩", "⟨.refused,out.state,[]⟩"],
  ["⟨.raised e,out.state,out.trace⟩", "⟨.raised e,out.state,[]⟩"],
  [".ask a fun _ => .ask b fun _", ".ask b fun _ => .ask a fun _"],
  ["if i then .demand else .clear", "if i then .clear else .demand"],
  [
    ".ask false fun _ => .ask true fun _ => .done ()",
    ".ask false fun _ => .done ()",
  ],
];
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-nesting-"));
  try {
    const env = { ...process.env, LEAN_PATH: dir };
    const file = ".lion/proofs/nesting/Nesting.lean";
    const source = readFileSync(file, "utf8");
    const check = () =>
      execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const results = check();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Nesting.${name}' does not depend on any axioms`
    );
    invariant.equal(expected.length, 21);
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
