import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["Sub l x ∧ Sub x u", "Sub l x ∧ Sub u x"],
  ["Sub l x ∧ Sub x u", "Sub x l ∧ Sub x u"],
  ["f (a :: l) = f l", "f [a] = f l"],
  ["Sub l x ∧ ∀ a, a ∈ x → Upper f l a", "Sub l x ∧ ∀ a, a ∈ l → Upper f l a"],
  ["Sub l x ∧ ∀ a, a ∈ x → Upper f l a", "Sub l x ∧ ∀ a, a ∈ x → Upper f x a"],
  ["∀ x, Inside f l x → f x = f l", "∀ x, Inside f l x → f x = f []"],
  ["Inside f l x ∧ f l = b", "Inside f l x ∧ f x = b"],
  [
    "(scan s.order xs).map s.project",
    "(scan (reverse s.order) xs).map s.project",
  ],
  ["ss.map (fun s => field s xs)", "ss.map (fun s => field s xs.tail)"],
  ["(r.lo a = true → x a = true)", "(r.lo a = true → x a = false)"],
  ["(x a = true → r.hi a = true)", "(r.hi a = true → x a = true)"],
  ["x a ≠ start a → allow a (x a)", "x a = start a → allow a (x a)"],
  [
    "if r.lo a then true else if r.hi a then start a else false",
    "if r.hi a then true else if r.lo a then start a else false",
  ],
  [
    "if r.lo a then true else if r.hi a then start a else false",
    "if r.lo a then true else if r.hi a then !(start a) else false",
  ],
  [
    "if x a = start a then 0 else p a (x a)",
    "if x a = start a then 0 else p a (start a)",
  ],
  [
    "if x a = start a then 0 else p a (x a)",
    "if x a = start a then 1 else p a (x a)",
  ],
  [
    "charge p start x a + cost p start x rest",
    "charge p start x a + cost p start x rest + 1",
  ],
  [
    "Reach start allow boxes y → cost p start x ids ≤ cost p start y ids",
    "Reach start allow boxes y → cost p start x ids < cost p start y ids",
  ],
  ["project x := decide (x = 1)", "project x := decide (x = 2)"],
  ["xs.any id && xs.any (!·)", "xs.any id || xs.any (!·)"],
  ["if a then 2 else 0", "if a then 2 else 1"],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-intervals-"));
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
        join(dir, "Preference.olean"),
        ".lion/proofs/preference/Preference.lean",
      ],
      { env, encoding: "utf8" }
    );
    const filename = ".lion/proofs/intervals/Intervals.lean";
    const code = readFileSync(filename, "utf8");
    const results = execFileSync("lean", ["-j1", filename], {
      env,
      encoding: "utf8",
    });
    let rejected = 0;
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Intervals.${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 25);
    invariant.equal(rejected, 21);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
