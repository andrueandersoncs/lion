import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const faults = [
  ["(r.ops.flip old) candidate", "old candidate"],
  ["test scalar s t l :=", "test scalar t s l :="],
  ["(step scalar s t cs) :=", "(step scalar t s cs) :="],
  ["= upper scalar d l :=", "= lower scalar d l :="],
  ["EqualRows b.hi d.hi", "EqualRows b.lo d.lo"],
  ["if v j then eval v h else eval v l", "if v j then eval v l else eval v h"],
  ["if l = h then l else .split i l h", "if l = h then l else .split i h l"],
  ["(if b then h else l)", "(if b then l else h)"],
  ["(cut j false a) (cut j false b)", "(cut j true a) (cut j false b)"],
  ["either := mix keys Bool.or", "either := mix keys Bool.and"],
  ["mix keys (fun b _ => !b)", "mix keys (fun b _ => b)"],
  [" := v (u.label i)", " := !v (u.label i)"],
  [
    ".split (u.slot j) (.leaf false) (.leaf true)",
    ".split (u.slot j) (.leaf true) (.leaf false)",
  ],
  ["if old = r.ops.bit false then old", "if old = r.ops.bit true then old"],
  ["r.ops.both old (test r.ops p q l)", "r.ops.either old (test r.ops p q l)"],
  ["narrow r p q ls (r.ops.flip old)", "narrow r p q ls old"],
  [
    "if fresh = r.ops.bit false then old",
    "if fresh = r.ops.bit false then fresh",
  ],
  [
    "if c.head = a then appendNew r p q c.body old",
    "if c.head = a then appendNew r q p c.body old",
  ],
  ["safe s ∧ valid safe (next s) rest", "True ∧ valid safe (next s) rest"],
  ["[use,grant] := by", "[grant,use] := by"],
];

export function proof() {
  const dir = mkdtempSync(join(tmpdir(), "lion-family-"));
  try {
    const env = { ...process.env, LEAN_PATH: dir };
    execFileSync(
      "lean",
      [
        "-j1",
        "-o",
        join(dir, "Signed.olean"),
        ".lion/proofs/signed/Signed.lean",
      ],
      { env }
    );
    const file = ".lion/proofs/family/Family.lean";
    const source = readFileSync(file, "utf8");
    const check = () =>
      execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
        .trim()
        .split("\n");
    const results = check();
    const expected = Array.from(
      source.matchAll(/^#print axioms (.+)$/gm),
      ([, name]) => `'Lion.Family.${name}' does not depend on any axioms`
    );
    invariant.equal(expected.length, 30);
    invariant.deepEqual(results, expected);
    for (const [from, to] of faults) {
      invariant.equal(source.split(from).length, 2, from);
      const bad = spawnSync("lean", ["-j1", "--stdin"], {
        env,
        encoding: "utf8",
        input: source.replace(from, to),
      });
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
