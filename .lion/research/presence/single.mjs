import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assemble, isolated, paired } from "../parity/build.mjs";
import { closure } from "../parity/closure.mjs";
import { checkLean } from "../parity/exact.mjs";
import { elaborate, readTypes } from "./compile.mjs";
import { migrate } from "./migrate.mjs";

export function run(input) {
  const sites = isolated((path) => {
    assemble(path, input.programs);
    return readTypes(path);
  });
  const output = elaborate(sites, input.errors);
  invariant.deepEqual(output, input.original);
  let omitted = 0;
  for (const [file, rows] of Object.entries(input.errors)) {
    const scope = { [file]: sites[file] };
    for (const [i] of rows) {
      const changes = rows.filter(([j]) => i !== j);
      invariant.notEqual(
        elaborate(scope, { [file]: changes })[file],
        output[file]
      );
      omitted++;
    }
  }
  const bad = Object.keys(sites)[0];
  for (const list of [
    [[0, "wrong"]],
    [
      [0, ""],
      [0, ""],
    ],
    [[-1, ""]],
  ]) {
    invariant.throws(() => elaborate({ [bad]: sites[bad] }, { [bad]: list }));
  }
  const packageProof = paired(output, closure, checkLean);
  const pinned = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../proofs/parity/builds.json"),
      "utf8"
    )
  );
  invariant.deepEqual(packageProof.all, pinned.present);
  return { omitted, stats: input.stats, packageProof };
}
if (import.meta.main) {
  console.log(JSON.stringify(run(migrate())));
}
