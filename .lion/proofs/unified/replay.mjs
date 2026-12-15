import { deepStrictEqual as equal } from "node:assert/strict";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { base, read, reject, run, verify } from "./audit.mjs";
import { check } from "./check.mjs";

const law = `${base}/Core.lean`;
const model = `${base}.lion.json`;
const checked = run("lean", law).trim().split("\n");
equal(checked, [
  "'Lion.programs' depends on axioms: [Quot.sound]",
  "'Lion.Tree.must_may' does not depend on any axioms",
  "'Lion.possible' depends on axioms: [propext, Quot.sound]",
  "'Lion.guaranteed' depends on axioms: [propext, Quot.sound]",
  "'Lion.questions' depends on axioms: [Quot.sound]",
]);
const mutationRejected = reject(
  read(law),
  "(∃ r v, I.step c w r v) ∧",
  "True ∧",
  "unknown identifier 'move'"
);
const answer = evalLionSync(JSON.parse(read(model)));
equal(answer, {
  verified: true,
  vacuous: false,
  wrongClaim: false,
  guaranteed: [{ t: "reveal", f: "copy" }],
  withState: [{ t: "reveal" }, { t: "noise" }],
  possible: [{ t: "reveal" }, { t: "noise" }, { t: "branch" }],
  removeNoise: [{ f: "copy" }],
  missingStart: [],
});
const { table, results: measurements, counts } = check();
for (const [kind, key] of [
  ["report", "guaranteed"],
  ["hidden", "withState"],
  ["possible", "possible"],
]) {
  equal(
    table[kind],
    ["reveal", "noise", "branch"].map((t) =>
      answer[key].some((row) => row.t === t)
    )
  );
}
const results = {
  ...measurements,
  nonvacuous:
    answer.verified &&
    !answer.vacuous &&
    !answer.wrongClaim &&
    !answer.missingStart.length,
  category: checked.some((x) => x.includes("Lion.questions")),
  substitution: ["possible", "guaranteed"].every((name) =>
    checked.some((x) => x.includes(`Lion.${name}`))
  ),
  mutationRejected,
};
await verify({
  study: "UNIFY.C",
  claim: "unify_c_result",
  report: "unify_c_report",
  finding: "UNIFY.composition",
  page: "composition.md",
  paths: [law, model, `${base}/replay.mjs`, `${base}/check.mjs`],
  file: "transcript.jsonl",
  chosen: "composition",
  questions: 6,
  partitions: { reveal: [0], noise: [1], branch: [2], composition: [0, 1, 2] },
  receipt: { results, table, counts, answer, checked },
});
