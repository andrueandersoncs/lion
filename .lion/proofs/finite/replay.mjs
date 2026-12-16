// Rebuild the specification and the list interpreter in a fresh module path.
// This checks the Lean fold. The differential tests cover the JSON implementation.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { base, env, read, reject, run } from "../unified/audit.mjs";

const path = ".lion/proofs/finite/Fold.lean";
const laws = [
  "expand_mem",
  "membership",
  "nonempty",
  "pass_iff",
  "possible",
  "guaranteed",
];
const directory = mkdtempSync(join(tmpdir(), "lion-finite-"));
env.LEAN_PATH = directory;
try {
  for (const name of ["Core", "Outcomes"]) {
    const log = run(
      "lean",
      "-R",
      base,
      "-o",
      join(directory, `${name}.olean`),
      `${base}/${name}.lean`
    );
    equal(/warning:|sorryAx|error:/.test(log), false);
  }
  const checked = run("lean", path).trim().split("\n");
  equal(checked.length, laws.length);
  for (const [i, line] of checked.entries()) {
    ok(line.startsWith(`'Lion.Finite.${laws[i]}' `), line);
    ok(
      / (does not depend on any axioms|depends on axioms: \[(propext|Classical\.choice|Quot\.sound)(, (propext|Classical\.choice|Quot\.sound))*\])$/.test(
        line
      ),
      line
    );
  }
  // Require failure of the theorem for the relevant list constructor.
  // A syntax error, an import failure or an arbitrary nonzero exit cannot pass.
  const source = read(path);
  const controls = [
    reject(source, "then [none]", "then []", "unsolved goals\ncase nil"),
    reject(
      source,
      "else xs.flatMap",
      "else (xs.take 1).flatMap",
      "unsolved goals\ncase cons"
    ),
  ];
  console.log(
    JSON.stringify({
      lean: true,
      mutants: controls.filter(Boolean).length,
      checked,
    })
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
