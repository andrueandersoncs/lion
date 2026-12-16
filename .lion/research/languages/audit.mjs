import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = {
  Languages: [
    ["| .ret a => m.answer x a", "| .ret a => ¬m.answer x a"],
    [
      "m.enabled x c ∧ ∀ r, accepts (m.after x c r) (k r)",
      "m.enabled x c ∧ ∀ r, accepts x (k r)",
    ],
    [
      "m.enabled x c ∧ ∀ r, accepts (m.after x c r) (k r)",
      "(m.enabled x c ∨ True) ∧ ∀ r, accepts (m.after x c r) (k r)",
    ],
    [
      "∃ k : I.Reply c → Tree I A, m.accepts x (.call c k)",
      "∃ k : I.Reply c → Tree I A, ¬m.accepts x (.call c k)",
    ],
    [
      "{ m with enabled := m.Productive }",
      "{ m with enabled := fun x c => ¬m.Productive x c }",
    ],
    ["if j = r then p else k j", "if j = r then k j else p"],
    ["m.Productive x c → ∀ r, R", "m.enabled x c → ∀ r, R"],
    [
      "(m.Productive x c ↔ n.Productive y c)",
      "(m.enabled x c ↔ n.enabled y c)",
    ],
    [
      "fun v => ∃ w, b w ∧ I.step c w r v",
      "fun v => ∃ w, b v ∧ I.step c w r v",
    ],
    [
      "fun v => ∃ w, b w ∧ I.step c w r v",
      "fun v => ∃ w, b w ∧ I.step c v r w",
    ],
    [
      "| (.guarantee,b), a => ∀ w, b w → q w a",
      "| (.guarantee,b), a => ∀ w, b w → ¬q w a",
    ],
    [
      "| (.noSuccess,b), a => ∀ w, b w → ¬q w a",
      "| (.noSuccess,b), a => ∀ w, b w → ¬¬q w a",
    ],
    [
      "| (.noSuccess,_), _ => True",
      "| (.noSuccess,b), c => ∀ w, b w → ∃ r v, I.step c w r v",
    ],
    [
      "after s c r := (s.1,image s.2 c r)",
      "after s c r := (.guarantee,image s.2 c r)",
    ],
    [
      "after s c r := (s.1,image s.2 c r)",
      "after s c r := (.noSuccess,image s.2 c r)",
    ],
    ["v = (if r then .win else .dead)", "v = (if r then .dead else .loop)"],
    ["| .loop => v = .loop", "| .loop => v = .win"],
    ["fun w _ => w = World.win", "fun w _ => w = World.fork"],
  ],
};
const folders = [["unified", "Core"]];
export function audit() {
  const dir = mkdtempSync(join(tmpdir(), "lion-languages-"));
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
    for (const key of ["Languages"]) {
      const name = file("languages", key);
      const code = readFileSync(name, "utf8");
      lines += code.trimEnd().split("\n").length;
      bytes += Buffer.byteLength(code);
      const results = build("languages", key);
      const expected = Array.from(
        code.matchAll(/^#print axioms (.+)$/gm),
        ([, id]) => `'Lion.Languages.${id}' does not depend on any axioms`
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
    invariant.equal(new Set(proof).size, 22);
    return { proof, rejected, lines, bytes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(audit()));
}
