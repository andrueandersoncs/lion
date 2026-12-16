import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["| .first, .reject => true", "| .first, .accept => true"],
  ["| .every, .accept => true", "| .every, .reject => true"],
  ["| _, _ => false", "| _, .blocked => true\n  | _, _ => false"],
  ["| _, _ => false", "| _, .error _ => true\n  | _, _ => false"],
  ["| .first => .reject", "| .first => .accept"],
  ["| .every => .accept", "| .every => .reject"],
  ["emptyKind m,s,0,[]", "emptyKind m,s,1,[]"],
  ["⟨r,[(x,r)]⟩", "⟨r,[(x,r),(x,r)]⟩"],
  ["b.kind,b.state,a.cost", "a.kind,b.state,a.cost"],
  ["b.kind,b.state,a.cost", "b.kind,a.state,a.cost"],
  ["a.cost + b.cost", "a.cost + b.cost + 1"],
  ["a.trace ++ b.trace", "b.trace ++ a.trace"],
  ["a.events ++ b.events", "b.events ++ a.events"],
  ["append a (next a.state)", "append a (next (next a.state).state)"],
  [
    "append a (next a.state)\n  | false => a",
    "append a (next a.state)\n  | false => append a (next a.state)",
  ],
  [
    "run .every (fun x => read (route c x) x)",
    "run .first (fun x => read (route c x) x)",
  ],
  [
    "run .every (fun x => read (route c x) x)",
    "run .every (fun x => read (route (route c x) x) x)",
  ],
  ["k,n+1,n+1,[n]", "k,n+1,n,[n]"],
  ["live && !available", "live && available"],
  ["inspect below) xs ()", "inspect (root || below)) xs ()"],
];
export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-judgment-"));
  try {
    const env = { ...process.env, LEAN_PATH: dir };
    const file = ".lion/proofs/judgment/Judgment.lean";
    const source = readFileSync(file, "utf8");
    const check = () =>
      execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const results = check();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Judgment.${name}' does not depend on any axioms`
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
      invariant.match(bad.stdout, /error:/);
      invariant.doesNotMatch(
        bad.stdout,
        /unknown identifier|unexpected token|unknown constant|termination proof/i,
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
