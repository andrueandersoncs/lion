import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = {
  Bounds: [
    ["| .upper => !e.no", "| .upper => e.yes"],
    ["⟨x.no, x.yes⟩", "⟨!x.yes, x.yes⟩"],
    ["⟨x.yes && y.yes, x.no || y.no⟩", "⟨x.yes && y.yes, x.no && y.no⟩"],
    [
      "| .deny p, s, y, n => run ask p (other s) n y",
      "| .deny p, s, y, n => run ask p s n y",
    ],
    [
      "| .deny p, s, y, n => run ask p (other s) n y",
      "| .deny p, s, y, n => run ask p (other s) y n",
    ],
    ["run ask p s (run ask q s y n) n", "run ask q s (run ask p s y n) n"],
    [".conj p (.deny q)", ".conj p q"],
    [".deny (counter p q)", ".deny (counter q p)"],
    [".disj (f i) (existsIn f is)", ".disj (existsIn f is) (f i)"],
    [".deny (existsIn (fun i => .deny (f i)) xs)", ".deny (existsIn f xs)"],
    ["counter (g i) (h i)", "counter (h i) (g i)"],
    [
      "run (stable v) c .lower .held .undecided",
      "run (stable v) c .upper .held .undecided",
    ],
    [
      "run (stable v) c .lower .held .undecided",
      "run (stable v) c .lower .undecided .held",
    ],
    ["decide (t.P a ≤ as.length)", "decide (t.P a < as.length)"],
    ["decide (t.N a ≤ as.length)", "!decide (t.P a ≤ as.length)"],
    ["[⟨(), [.neg ()]⟩]", "[⟨(), [.pos ()]⟩]"],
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
];

export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-bounds-"));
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
    for (const key of ["Bounds"]) {
      const name = file("bounds", key);
      const code = readFileSync(name, "utf8");
      lines += code.trimEnd().split("\n").length;
      bytes += Buffer.byteLength(code);
      const results = build("bounds", key);
      const expected = Array.from(
        code.matchAll(/^#print axioms (.+)$/gm),
        ([, id]) => `'Lion.Bounds.${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 24);
    return { proof, rejected, lines, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
