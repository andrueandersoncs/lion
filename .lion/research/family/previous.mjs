// Run the old observation drivers unmodified with the generalized solver.
// The temporary modules cannot load the original signed evaluator.
import invariant from "node:assert/strict";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
export async function previous() {
  const root = mkdtempSync(join(tmpdir(), "lion-shared-"));
  try {
    symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir");
    symlinkSync(
      resolve(".lion/research/greenfield"),
      join(root, "greenfield"),
      "dir"
    );
    for (const [name, modules] of Object.entries({
      signed: ["trials", "ground", "oracle", "native"],
      strategy: [
        "trials",
        "compare",
        "grant",
        "game",
        "check",
        "solve",
        "oracle",
      ],
    })) {
      mkdirSync(join(root, name));
      for (const file of modules) {
        copyFileSync(
          resolve(".lion/research", name, `${file}.mjs`),
          join(root, name, `${file}.mjs`)
        );
      }
    }
    for (const name of ["language", "closure"]) {
      copyFileSync(
        join(import.meta.dirname, `${name}.mjs`),
        join(root, "signed", `${name}.mjs`)
      );
    }
    const first = await import(join(root, "signed/trials.mjs"));
    const info = first.trials();
    const observed = first.contrasts(info.examples),
      checks = first.controls();
    const games = await import(join(root, "strategy/trials.mjs"));
    const grants = await import(join(root, "strategy/compare.mjs"));
    const binary = games.exhaustive(),
      faults = games.controls(),
      grant = await grants.compare();
    invariant.equal(
      info.port.differences.length +
        info.incorrect.length +
        info.editDiff.length +
        binary.failures,
      0
    );
    return { info, observed, checks, binary, faults, grant };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(await previous()));
}
