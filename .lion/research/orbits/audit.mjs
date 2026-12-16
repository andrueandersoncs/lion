import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["(decide (x < y), decide (x = y))", "(decide (x > y), decide (x = y))"],
  ["(decide (x < y), decide (x = y))", "(decide (x ≤ y), decide (x = y))"],
  ["(decide (x < y), decide (x = y))", "(decide (x < y), decide (x ≠ y))"],
  ["order (y.num i) (y.num j)", "order (y.num j) (y.num i)"],
  ["x.bit b = y.bit b", "x.bit b = !y.bit b"],
  [".1 == high then j else i", ".1 == high then i else j"],
  [".neg a => !(eval x a)", ".neg a => eval x a"],
  [".flag i => x.bit i", ".flag i => !x.bit i"],
  [
    "test (order (x.num (eval x a)) (x.num (eval x b)))",
    "test (order (x.num (eval x b)) (x.num (eval x a)))",
  ],
  ["pick x high (eval x a) (eval x b)", "pick x (!high) (eval x a) (eval x b)"],
  [
    "cond (eval x g) (eval x a) (eval x b)",
    "cond (eval x g) (eval x b) (eval x a)",
  ],
  ["Sum.elim p.num literal,p.bit", "Sum.elim p.num literal,fun i => !p.bit i"],
  [
    "Sum.elim p.num literal,p.bit",
    "Sum.elim p.num (fun i => literal i + 1),p.bit",
  ],
  [
    ".combine (· && ·) (.cmp Prod.fst a b)",
    ".combine (· || ·) (.cmp Prod.fst a b)",
  ],
  ["(.cmp Prod.fst b c)", "(.cmp Prod.fst c b)"],
  ["(.cmp Prod.fst b c)", "(.cmp Prod.snd b c)"],
  [
    ".cmp Prod.snd (.slot (.inl ())) (.slot (.inr ()))",
    ".cmp Prod.fst (.slot (.inl ())) (.slot (.inr ()))",
  ],
  ["(extend (fun _ => 0) (single n))", "(extend (fun _ => 1) (single n))"],
  [
    "(.neg (.flag ())) (side true) (side false)",
    "(.neg (.flag ())) (side true) (side true)",
  ],
  [
    "(.neg (.flag ())) (side true) (side false)",
    "(.neg (.flag ())) (side false) (side false)",
  ],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-orbits-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const x = compile(input);
    invariant.equal(x.status, 0, x.stdout.slice(-700));
    return x.stdout;
  };
  try {
    const filename = ".lion/proofs/orbits/Orbits.lean";
    const code = readFileSync(filename, "utf8");
    const results = execFileSync("lean", ["-j1", filename], {
      env,
      encoding: "utf8",
    });
    let rejected = 0;
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Orbits.${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 10);
    invariant.equal(rejected, 20);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
