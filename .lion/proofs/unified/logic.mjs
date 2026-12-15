import { deepStrictEqual as equal } from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { base, env, read, reject, run, verify } from "./audit.mjs";
import { sweep } from "./substitution.mjs";

const modules = ["Core", "Outcomes", "Logic"];
const file = (name) => `${base}/${name}.lean`;
const directory = mkdtempSync(join(tmpdir(), "lion-logic-"));
env.LEAN_PATH = directory;
let checked;
let mutationRejected;
try {
  for (const name of modules) {
    const log = run(
      "lean",
      "-R",
      base,
      "-o",
      join(directory, `${name}.olean`),
      file(name)
    );
    equal(/warning:|sorryAx|error:/.test(log), false);
    if (name === "Logic") {
      checked = log.trim().split("\n");
    }
  }
  const law = read(file("Logic"));
  mutationRejected =
    reject(law, "w = v) w", "True) w", "Eq.symm u") &&
    reject(law, "∃ b, P w (a,b)", "∀ b, P w (a,b)", "invalid constructor");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
const proved = (name) =>
  checked.some((l) => l.startsWith(`'Lion.Logic.${name}' `));
const { results: measured, table, diagnostics } = sweep();
equal(proved("counterexample"), true);
const results = {
  ...measured,
  adjunctions: ["projection", "left", "right"].every(proved),
  quantified: proved("quantify"),
  determinacy: diagnostics.determinacyErrors === 0,
  replacement: proved("replacement") && diagnostics.replacementErrors === 0,
  witnessGap: proved("witness_gap"),
  mutationRejected,
};
const missed = { blocked: "0000", exact: 16, errors: 0, determinacy: true };
const predictedTable = { ...table, blocked: [false, false, false, false] };
await verify({
  study: "UNIFY.L",
  claim: "unify_l_result",
  report: "unify_u_report",
  finding: "UNIFY.logic",
  page: "unified.md",
  paths: [
    ...modules.map(file),
    `${base}/substitution.mjs`,
    `${base}/logic.mjs`,
  ],
  file: "logic.jsonl",
  chosen: "joint",
  questions: 6,
  partitions: {
    total: [0],
    exact: [1],
    preserve: [2],
    uniform: [3],
    joint: [0, 1, 2, 3],
  },
  receipt: { results, table, missed, predictedTable, diagnostics, checked },
});
