import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const claims = [
  "bindCongr",
  "pureRight",
  "sequence",
  "twice",
  "booleanChoice",
  "lifted",
  "hide",
  "thenResume",
  "afterImp",
  "afterWrite",
  "cellChoice",
  "arbitraryChoice",
  "Pure.independent",
  "Pure.noSelector",
  "Example.globalReuse",
  "Example.replayGuard",
  "Example.exposed",
  "Example.isolated",
];

const faults = [
  ["| fail e,_ => fail e", "| fail _,_ => blocked"],
  ["ask q (bind l k) (bind r k)", "ask q (bind r k) (bind l k)"],
  ["bind g fun b => if b then y else n", "bind g fun b => if b then n else y"],
  ["choose a b (ret true)", "choose a b (ret false)"],
  ["imp a (ret false)", "imp a (ret true)"],
  ["neg (imp a (neg b))", "neg (imp b (neg a))"],
  ["imp (neg saved) n", "imp saved n"],
  ["formula (ret b) y n", "formula g y n"],
  ["f z.1 z.2", "f z.1 s"],
  ["ret (false,some a)", "ret (true,some a)"],
  ["ret (false,some a)", "ret (false,none)"],
  ["if b then q else pureLocal true", "if b then q else pureLocal false"],
  ["localImp g (write y)", "localImp g (write n)"],
  ["(write n)) (fun _ => get)", "(write y)) (fun _ => get)"],
  ["∀ s, erase p s = public", "∀ s, erase p s = erase p s"],
  ["| _,.datum i,_,d => d i", "| _,.datum i,b,d => d (if b i then 0 else i)"],
  [
    "| _,.pair op p q,b,d => op (eval p b d) (eval q b d)",
    "| _,.pair op p q,b,d => if b 0 then eval p b d else op (eval p b d) (eval q b d)",
  ],
  ["(constant true y) (constant false n)", "y n"],
  [
    "| ask _ _ n,false :: xs => feed n xs",
    "| ask _ y _,false :: xs => feed y xs",
  ],
  ["ret (slot.getD none,slot)", "ret (some 7,slot)"],
];
export function proof() {
  const env = { ...process.env, LEAN_PATH: "" };
  const file = ".lion/proofs/cell/Cell.lean";
  const source = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
      .trim()
      .split("\n");
  const results = check();
  const expected = claims.map(
    (name) => `'Lion.Cell.${name}' does not depend on any axioms`
  );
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
}
if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
