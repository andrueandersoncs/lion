import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const proofs = ".lion/proofs/parity";
export function profile() {
  const tmp = mkdtempSync(join(tmpdir(), "lion-stage-"));
  const lean = (...args) =>
    execFileSync("lean", args, {
      encoding: "utf8",
      env: { ...process.env, LEAN_PATH: tmp },
    })
      .trim()
      .split("\n");
  try {
    const demand = lean(
      "-R",
      proofs,
      "-o",
      join(tmp, "Demand.olean"),
      join(proofs, "Demand.lean")
    );
    const stage = lean("--run", join(proofs, "Stage.lean"));
    const rows = JSON.parse(stage.pop());
    const axioms = [...demand, ...stage];
    for (const line of axioms) {
      invariant.match(
        line,
        / (does not depend on any axioms|depends on axioms: \[(propext|Classical\.choice|Quot\.sound)(, (propext|Classical\.choice|Quot\.sound))*\])$/
      );
    }
    for (const name of [
      "covers",
      "complete",
      "recovers",
      "determines",
      "legacyTrace",
    ]) {
      invariant.ok(
        stage.some((line) => line.startsWith(`'Lion.Stage.${name}' `))
      );
    }
    return { rows, axioms };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
