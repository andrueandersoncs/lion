import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  [
    "d.candidates.filter (d.ground s)",
    "d.candidates.filter (fun w => !(d.ground s w))",
  ],
  ["(rows d s).map d.project", "(rows d s).reverse.map d.project"],
  ["| .lit b => b", "| .lit b => !b"],
  ["if f w then eval f y else eval f n", "if f w then eval f n else eval f y"],
  ["| [], q => lit (q [])", "| [], q => lit (!(q []))"],
  [
    "test w (compile project ws (fun vs => q (project w :: vs))",
    "test w (compile project ws (fun vs => q (vs ++ [project w]))",
  ],
  [
    "test w (compile project ws (fun vs => q (project w :: vs))",
    "test w (compile project ws (fun vs => q (project w :: project w :: vs))",
  ],
  [
    "      (compile project ws q)",
    "      (compile project ws (fun vs => q (project w :: vs)))",
  ],
  [
    ":= compile d.project d.candidates q",
    ":= compile d.project d.candidates.reverse q",
  ],
  ["test w (lit true) (lit false)", "test w (lit false) (lit true)"],
  [
    "if x = v then true else member v xs",
    "if x = v then false else member v xs",
  ],
  [
    "if x = v then count v xs + 1 else count v xs",
    "if x = v then 1 else count v xs",
  ],
  ["decide (count v vs = n)", "decide (n ≤ count v vs)"],
  [
    "if v = target then true else exactly",
    "if v ≠ target then true else exactly",
  ],
  ["price x ≤ price y", "price x < price y"],
  ["| 0, b => !b", "| 0, b => b"],
  ["| 1, _ => true", "| 1, _ => false"],
  ["if x = 1 then 0 else 1", "if x = 2 then 0 else 1"],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-focus-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const x = compile(input);
    invariant.equal(x.status, 0, x.stdout.slice(-700));
    return x.stdout;
  };
  try {
    const filename = ".lion/proofs/focus/Focus.lean";
    const code = readFileSync(filename, "utf8");
    const lines = code.trimEnd().split("\n").length;
    const bytes = Buffer.byteLength(code);
    const results = execFileSync("lean", ["-j1", filename], {
      env,
      encoding: "utf8",
    });
    let rejected = 0;
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Focus.${id}' does not depend on any axioms`
    );
    invariant.deepEqual(results.trim().split("\n"), proof);

    for (const [from, to] of faults) {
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
    invariant.equal(new Set(proof).size, 18);
    invariant.equal(rejected, 18);
    return { proof, rejected, lines, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
