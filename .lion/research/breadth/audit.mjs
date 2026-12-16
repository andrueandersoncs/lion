import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["match scan o xs with", "match scan o xs.reverse with"],
  ["match scan o xs with", "match scan o xs.tail with"],
  ["match scan o xs with", "match scan (reverse o) xs with"],
  ["| some x => x :: winners xs os", "| some x => x :: x :: winners xs os"],
  ["| some x => x :: winners xs os", "| some x => (winners xs os) ++ [x]"],
  ["∀ x, x ∈ xs → x ∈ ys", "∀ x, x ∈ ys → x ∈ xs"],
  ["∀ x, x ∈ xs → x ∈ ys", "∀ x, x ∈ xs.tail → x ∈ ys"],
  [
    "∃ facts, Includes facts db ∧ facts.length ≤ b ∧\n    ∀ smaller, smaller.Sublist db",
    "∃ facts, Includes facts db ∧ facts.length ≤ b + 1 ∧\n    ∀ smaller, smaller.Sublist db",
  ],
  [
    "smaller.Sublist db → Includes facts smaller → x ∈ run smaller",
    "smaller.Sublist db → Includes smaller facts → x ∈ run smaller",
  ],
  [
    "smaller.Sublist db → Includes facts smaller → x ∈ run smaller",
    "smaller.Sublist db → Includes facts smaller → x ∈ run db",
  ],
  ["n :: labels n", "(n + 1) :: labels n"],
  ["if x = i then 0 else 1", "if x = i then 1 else 0"],
  ["if x = i then 0 else 1", "if x = i + 1 then 0 else 1"],
  ["named n :: family n", "named 0 :: family n"],
  ["named n :: family n", "named n :: named n :: family n"],
  ["reverse (rank (fun x : Nat => x))", "rank (fun x : Nat => x)"],
  ["| [lo,hi] => lo = hi", "| [lo,hi] => lo ≠ hi"],
  ["xs = [0] ∨ xs = [0,1]", "xs = [1] ∨ xs = [0,1]"],
  ["xs = [0] ∨ xs = [0,1]", "xs = [0] ∨ xs = [1,0]"],
  [
    "(scan (named i) xs).map (fun x => decide (x = i))",
    "(scan (named i) xs).map (fun x => decide (x ≠ i))",
  ],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-breadth-"));
  const env = { ...process.env, LEAN_PATH: dir };
  const compile = (input) =>
    spawnSync("lean", ["-j1", "--stdin"], { env, input, encoding: "utf8" });
  const pass = (input) => {
    const x = compile(input);
    invariant.equal(x.status, 0, x.stdout.slice(-700));
    return x.stdout;
  };
  try {
    for (const [folder, key] of [
      ["preference", "Preference"],
      ["balance", "Gap"],
    ]) {
      execFileSync(
        "lean",
        [
          "-j1",
          "-o",
          join(dir, `${key}.olean`),
          `.lion/proofs/${folder}/${key}.lean`,
        ],
        { env, encoding: "utf8" }
      );
    }
    const filename = ".lion/proofs/breadth/Breadth.lean";
    const code = readFileSync(filename, "utf8");
    const results = execFileSync("lean", ["-j1", filename], {
      env,
      encoding: "utf8",
    });
    let rejected = 0;
    const proof = Array.from(
      code.matchAll(/^#print axioms (.+)$/gm),
      ([, id]) => `'Lion.Breadth.${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 21);
    invariant.equal(rejected, 20);
    return { proof, rejected };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
