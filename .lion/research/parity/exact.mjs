import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compare, paired } from "./build.mjs";
import { closure } from "./closure.mjs";
import { forms, generate, project } from "./forms/generate.mjs";

const dir = ".lion/proofs/parity";
const lean = (args, env) =>
  execFileSync("lean", args, { env, encoding: "utf8" }).trim();
export function checkLean(reference, candidate, total) {
  const scratch = mkdtempSync(join(tmpdir(), "lion-preservation-"));
  const env = { ...process.env, LEAN_PATH: scratch };
  try {
    invariant.match(lean(["--version"], env), /version 4\.21\.0,/);
    const theorems = lean(
      [
        "-R",
        dir,
        "-o",
        join(scratch, "Behavior.olean"),
        join(dir, "Behavior.lean"),
      ],
      env
    );
    const run = ["--run", join(dir, "Compare.lean"), reference, candidate];
    const verified = lean(run, env);
    invariant.match(
      verified,
      /'checkedPackage' (depends on axioms|does not depend)/
    );
    invariant.ok(verified.endsWith(`checked ${total} files`));
    const axioms = `${theorems}\n${verified}`.split("\n").slice(0, -1);
    for (const line of axioms) {
      invariant.match(
        line,
        / (does not depend on any axioms|depends on axioms: \[(propext|Classical\.choice|Quot\.sound)(, (propext|Classical\.choice|Quot\.sound))*\])$/
      );
    }
    invariant.ok(
      axioms.some((l) => l.startsWith("'Lion.Parity.exactGeneration' "))
    );
    const entry = join(candidate, "dist/index.mjs");
    const bytes = readFileSync(entry);
    const corrupt = Buffer.from(bytes);
    corrupt[corrupt.length - 1] ^= 1;
    writeFileSync(entry, corrupt);
    const bad = spawnSync("lean", run, { env, encoding: "utf8" });
    invariant.equal(bad.status, 1);
    invariant.match(bad.stderr, /unequal package trees/);
    writeFileSync(entry, bytes);
    invariant.equal(lean(run, env), verified);
    return { files: total, axioms, corruptRejected: true };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const tree = (source) =>
  new Map(
    Object.entries(source).map(([file, text]) => [file, Buffer.from(text)])
  );
export function exact() {
  const candidate = generate();
  const names = forms.map((f) => f.name);
  invariant.equal(new Set(names).size, 31);
  invariant.equal(names.length, 31);
  const mutation = project(
    forms.map((f) => (f.name === "and" ? { ...f, target: "compileOr" } : f))
  );
  const array = "src/evaluation/base-forms/array.ts";
  invariant.equal(
    mutation[array],
    candidate[array].replace(
      "compileAnd(form, scope)",
      "compileOr(form, scope)"
    )
  );
  invariant.throws(
    () => compare(tree(candidate), tree(mutation)),
    /different bytes in src\/evaluation\/base-forms\/array.ts/
  );
  const result = paired(candidate, closure, checkLean);
  const pinned = JSON.parse(readFileSync(join(dir, "builds.json"), "utf8"));
  invariant.equal(result.revision, pinned.revision);
  invariant.deepEqual(result.input, pinned.input);
  invariant.deepEqual(result.all, pinned.present);
  return { ...result, forms: names.length, wrongTargetRejected: true };
}
if (import.meta.main) {
  console.log(JSON.stringify(exact()));
}
