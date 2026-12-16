import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  [".flag i => s.bit i", ".flag i => .neg (s.bit i)"],
  [".lit b => .lit b", ".lit b => .lit (!b)"],
  [".neg a => .neg (plug a)", ".neg a => plug a"],
  [".combine op (plug a) (plug b)", ".combine op (plug b) (plug a)"],
  [".cmp test (plug a) (plug b)", ".cmp test (plug b) (plug a)"],
  [".extreme h (plug a) (plug b)", ".extreme (!h) (plug a) (plug b)"],
  [".branch (plug g) (plug a) (plug b)", ".branch (plug g) (plug b) (plug a)"],
  ["fun j => eval x (s.bit j)", "fun j => !(eval x (s.bit j))"],
  [".bit, b => b", ".bit, b => !b"],
  ["| [] => true", "| [] => false"],
  [
    "decide (reply = want) && scan literal goal want ps",
    "decide (reply ≠ want) && scan literal goal want ps",
  ],
  [
    "decide (reply = want) && scan literal goal want ps",
    "decide (reply = want) || scan literal goal want ps",
  ],
  [
    "decide (reply = want) && scan literal goal want ps",
    "decide (reply = want) && scan literal goal (!want) ps",
  ],
  [
    ".cmp Prod.snd (plug args (.slot ()))",
    ".cmp Prod.fst (plug args (.slot ()))",
  ],
  ["seven (_ : Unit) : Int := 7", "seven (_ : Unit) : Int := 6"],
  [
    ".combine (· && ·) caller (.lit false)",
    ".combine (· || ·) caller (.lit false)",
  ],
  [".combine (· && ·) caller (.lit false)", "caller"],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-transfer-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const x = compile(input);
    invariant.equal(x.status, 0, x.stdout.slice(-700));
    return x.stdout;
  };
  try {
    execFileSync(
      "lean",
      [
        "-j1",
        "-o",
        join(dir, "Orbits.olean"),
        ".lion/proofs/orbits/Orbits.lean",
      ],
      { env, encoding: "utf8" }
    );
    const filename = ".lion/proofs/transfer/Transfer.lean";
    const code = readFileSync(filename, "utf8");
    const results = execFileSync("lean", ["-j1", filename], {
      env,
      encoding: "utf8",
    });
    let rejected = 0;
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Transfer.${id}' does not depend on any axioms`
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
    invariant.equal(rejected, 17);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
