import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { measure, sum } from "../parity/cost.mjs";
import { ground } from "./ground.mjs";
import { negative } from "./negative.mjs";
import { exhaustive } from "./oracle.mjs";
import { replay } from "./replay.mjs";

const proofs = ".lion/proofs/changes";
const base = ".lion/research/changes/";
const different = {
  Conflict: [
    ["| .unfinished => none", "| .unfinished => some []"],
    [
      "if oracle d = none then some [d] else none",
      "if oracle d = none then some [d] else some [d]",
    ],
    ["if oracle d = some fs then", "if oracle d = oracle d then"],
    ["| _ :: _ => none", "| _ :: _ => some []"],
    ["      if f = g then", "      if f = f then"],
    ["some (xs ++ ys)", "some (ys ++ xs)"],
    [
      "if d f then (cost fs d).succ else cost fs d",
      "if d f then cost fs d else cost fs d",
    ],
    [
      "leaves.all fun x => decide (cost inventory d ≤ cost inventory x)",
      "leaves.all fun x => decide (cost inventory x ≤ cost inventory d)",
    ],
    ["family.find? (survives d)", "family.reverse.find? (survives d)"],
    ["fs.all fun f => !d f", "fs.all fun f => d f"],
  ],
  Reads: [
    [
      "if b then play read yes else play read no",
      "if b then play read no else play read yes",
    ],
    ["initial i && !d i", "!d i"],
    ["initial i && !d i", "initial i"],
    [
      "(tail.1, (i,b) :: tail.2)",
      "if b then (tail.1, (i,b) :: tail.2) else tail",
    ],
    [
      "| (_,false) :: rest => collect seen rest",
      "| (i,false) :: rest => i :: collect seen rest",
    ],
    ["else i :: collect (remove seen i) rest", "else i :: collect seen rest"],
    [":= collect empty trace", ":= (collect empty trace).reverse"],
    [
      "if answer.1 then some (keys answer.2) else none",
      "if answer.1 then some [] else none",
    ],
    [
      "if answer.1 then some (keys answer.2) else none",
      "if answer.1 then none else some (keys answer.2)",
    ],
  ],
};
function certify(name, dir, count) {
  const file = join(proofs, `${name}.lean`);
  const env = { ...process.env, LEAN_PATH: dir };
  const lean = () =>
    execFileSync(
      "lean",
      ["-R", proofs, "-o", join(dir, `${name}.olean`), file],
      { env, encoding: "utf8" }
    );
  const output = lean();
  const proof = output.trim().split("\n");
  invariant.equal(proof.length, count);
  const source = readFileSync(file, "utf8");
  const printed = Array.from(
    source.matchAll(/^#print axioms (.+)$/gm),
    (m) => `'Lion.${name}.${m[1]}' does not depend on any axioms`
  );
  invariant.deepEqual(proof, printed);
  for (const [from, to] of different[name]) {
    invariant.equal(source.split(from).length, 2, from);
    const bad = spawnSync("lean", ["--stdin"], {
      env,
      encoding: "utf8",
      input: source.replace(from, to),
    });
    invariant.equal(bad.status, 1, from);
    invariant.match(bad.stdout, /error:/);
  }
  invariant.equal(lean(), output);
  return { proof, mutations: different[name].length };
}
function inspect(dir) {
  const proofsChecked = {
    conflict: certify("Conflict", dir, 17),
    reads: certify("Reads", dir, 13),
  };
  const r = replay(dir);
  invariant.deepEqual(
    r.decoder,
    ["total", "frontier", "observedFrontier"].map(
      (n) => `'Lion.CheckConflict.${n}' depends on axioms: [propext]`
    )
  );
  invariant.equal(r.accepted, 2318);
  invariant.equal(r.positives, 261);
  invariant.equal(r.rejected, 5153);
  const direct = ground();
  const counterexamples = negative();
  const all = exhaustive();
  invariant.equal(all.families, 256);
  invariant.equal(all.frontiers, 2032);
  invariant.equal(all.controls.length, 17);
  invariant.equal(r.reads.tables.cases, direct.cases);
  invariant.equal(r.reads.tables.checked, 32_768);
  invariant.equal(r.checks.length, 5);
  invariant.deepEqual(
    r.checks.map((c) => c.price),
    [2, 2, 2, 2, 2]
  );
  const cost = (...paths) =>
    sum(
      ...paths.map((n) =>
        measure(`${n}.mjs`, readFileSync(`${base + n}.mjs`, "utf8"))
      )
    );
  const solver = cost("solve", "view", "decisions", "reads");
  const shared = cost("../requests/kernel", "../requests/questions");
  const leanFiles = ["Conflict", "Reads", "Read"].map((name) => {
    const src = readFileSync(join(proofs, `${name}.lean`), "utf8");
    return {
      name,
      lines: src.trimEnd().split("\n").length,
      bytes: Buffer.byteLength(src),
    };
  });
  return {
    proofsChecked,
    r,
    direct,
    counterexamples,
    all,
    solver,
    shared,
    written: sum(solver, shared),
    combined: sum(solver, shared, cost("../requests/lion")),
    leanFiles,
  };
}
const dir = mkdtempSync(join(tmpdir(), "lion-cuts-"));
try {
  console.log(JSON.stringify(inspect(dir)));
} finally {
  rmSync(dir, { force: true, recursive: true });
}
