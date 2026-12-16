import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = {
  Witness: [
    [
      "if p x then x :: keep p xs else keep p xs",
      "if !p x then x :: keep p xs else keep p xs",
    ],
    [
      "(∀ i ∈ parts, a i = true → b i = true)",
      "(∀ i ∈ parts, b i = true → a i = true)",
    ],
    [
      "if use i then src i ++ collect use src is",
      "if use i then (src i).drop 1 ++ collect use src is",
    ],
    ["if use i then src i ++ collect use src is", "if use i then src i"],
    ["p x i = true → x ∈ src i", "p x i = false → x ∈ src i"],
    [
      "keep (fun x => f (p x)) (collect use src parts)",
      "keep (fun x => !f (p x)) (collect use src parts)",
    ],
    [
      "keep (fun x => f (p x)) (collect use src parts)",
      "keep (fun x => f (p x) || true) (collect use src parts)",
    ],
    ["(i : I) := !use i", "(i : I) := use i"],
    ["decide (key x ≠ key y)", "decide (key x = key y)"],
    ["∀ x y, key x = key y → p x = p y", "∀ x y, key x ≠ key y → p x = p y"],
    [
      "p x = true → ∃ y ∈ xs, key y = key x",
      "p x = false → ∃ y ∈ xs, key y = key x",
    ],
    ["(x : X) := p x && !q x", "(x : X) := p x && q x"],
    ["(x : X) := p x && !q x", "(x : X) := q x && !p x"],
    [
      "(xs : List X) := !xs.any (counter p q)",
      "(xs : List X) := !xs.all (counter p q)",
    ],
    ["if a.2 then q a.1 else p a.1", "if a.2 then p a.1 else q a.1"],
    [
      "(fun x => .atom (x,false)) (fun x => .atom (x,true))",
      "(fun x => .atom (x,false)) (fun x => .atom (x,false))",
    ],
    [".lower true false", ".lower false true"],
  ],
};
const folders = [
  ["unified", "Core"],
  ["signed", "Signed"],
  ["strategy", "Strategy"],
  ["rank", "Local"],
  ["rank", "Produce"],
  ["rank", "Bridge"],
  ["rank", "Connect"],
  ["forest", "Forest"],
  ...["Gap", "Balance", "Project", "Iterate", "Unique"].map((k) => [
    "balance",
    k,
  ]),
  ["bounds", "Bounds"],
];

export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-witness-"));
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
    for (const key of ["Witness"]) {
      const name = file("witness", key);
      const code = readFileSync(name, "utf8");
      lines += code.trimEnd().split("\n").length;
      bytes += Buffer.byteLength(code);
      const results = build("witness", key);
      const expected = Array.from(
        code.matchAll(/^#print axioms (.+)$/gm),
        ([, id]) => `'Lion.Witness.${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 20);
    return { proof, rejected, lines, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
