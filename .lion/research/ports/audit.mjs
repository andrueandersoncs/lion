import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = {
  Ports: [
    [
      "(s.1,fun v => ∃ w, s.2 w ∧ Path p w v a)",
      "(.guarantee,fun v => ∃ w, s.2 w ∧ Path p w v a)",
    ],
    [
      "(s.1,fun v => ∃ w, s.2 w ∧ Path p w v a)",
      "(.noSuccess,fun v => ∃ w, s.2 w ∧ Path p w v a)",
    ],
    ["s.2 w ∧ Path p w v a", "s.2 v ∧ Path p w v a"],
    ["s.2 w ∧ Path p w v a", "s.2 w ∧ Path p v w a"],
    ["s.2 w ∧ Path p w v a", "s.2 w ∧ ∃ b, Path p w v b ∧ a = a"],
    ["s.2 w → p.must (fun _ _ => True) w", "s.2 w → p.may (fun _ _ => True) w"],
    [
      "s.2 w → p.must (fun _ _ => True) w",
      "s.2 w → p.must (fun _ _ => False) w",
    ],
    [
      "| .noSuccess => True",
      "| .noSuccess => ∀ w, s.2 w → p.must (fun _ _ => True) w",
    ],
    [
      "(Languages.questions q).accepts s t",
      "(Languages.questions q).accepts (.guarantee,s.2) t",
    ],
    [
      "(Languages.questions q).accepts s t",
      "(Languages.questions q).accepts (.noSuccess,s.2) t",
    ],
    [":= Accept q s (p.bind k)", ":= ¬Accept q s (p.bind k)"],
    [":= ∃ k, Fits q s p k", ":= ∃ k, ¬Fits q s p k"],
    ["∀ k, Fits q s p k ↔ Fits q t u k", "∀ k, Fits q s p k → Fits q t u k"],
    ["w = none ∧ v = some r", "w = none ∧ v = some (!r)"],
    ["(.guarantee,fun w => w = none)", "(.guarantee,fun w => w = some true)"],
    ["fun w b => w = some b", "fun w b => w = some (!b)"],
    [".call () (fun r => .ret r)", ".call () (fun r => .ret (!r))"],
  ],
};
const folders = [
  ["unified", "Core"],
  ["languages", "Languages"],
  ["unified", "Outcomes"],
];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-ports-"));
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
    for (const key of ["Ports"]) {
      const name = file("ports", key);
      const code = readFileSync(name, "utf8");
      lines += code.trimEnd().split("\n").length;
      bytes += Buffer.byteLength(code);
      const results = build("ports", key);
      const expected = Array.from(
        code.matchAll(/^#print axioms (.+)$/gm),
        ([, id]) => `'Lion.Ports.${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 21);
    invariant.equal(rejected, 17);
    return { proof, rejected, lines, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
