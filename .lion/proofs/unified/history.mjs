import { deepStrictEqual as equal } from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { base, env, read, reject, run, verify } from "./audit.mjs";

const modules = ["Core", "Structure", "Examples", "Outcomes", "History"];
const file = (name) => `${base}/${name}.lean`;
const model = `${base}/history.lion.json`;
const directory = mkdtempSync(join(tmpdir(), "lion-history-"));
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
    if (name === "History") {
      checked = log.trim().split("\n");
    }
  }
  const law = read(file("History"));
  mutationRejected =
    reject(law, "v.1 = w.1 ∧ I.step", "v.1 = v.1 ∧ I.step", "u = h") &&
    reject(law, ".ret a), by", ".ret false), by", "Eq.trans frozen old");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
const answer = evalLionSync(JSON.parse(read(model)));
equal(
  [answer.verified, answer.vacuous, answer.wrongClaim],
  [true, false, false]
);
const programs = ["overwrite", "remember", "inspect"];
const table = Object.fromEntries(
  ["clear", "old", "current", "both"].map((q) => [
    q,
    programs.map((p) => answer.holds.some((row) => row.q === q && row.p === p)),
  ])
);
equal(new Set(answer.withoutTrue.map((r) => r.p)), new Set(programs));
const signatures = Object.fromEntries(
  Object.entries(table).map(([k, row]) => [k, row.map(Number).join("")])
);
const proved = (name) =>
  checked.some((l) => l.startsWith(`'Lion.History.${name}' `));
const results = {
  signatures: new Set(Object.values(signatures)).size,
  ...signatures,
  parameterPreserved: ["erase_carry", "carry_erase", "fixed"].every(proved),
  composition: proved("composed"),
  afterImpossible: proved("no_recovery") && proved("after_impossible"),
  mutationRejected,
};
await verify({
  study: "UNIFY.F",
  claim: "unify_f_result",
  report: "unify_u_report",
  finding: "UNIFY.history",
  page: "unified.md",
  paths: [...modules.map(file), model, `${base}/history.mjs`],
  file: "history.jsonl",
  chosen: "together",
  questions: 6,
  partitions: {
    overwrite: [0],
    remember: [1],
    inspect: [2],
    together: [0, 1, 2],
  },
  receipt: { results, table, answer, checked },
});
