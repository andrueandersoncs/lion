// From the repository root, run bun .lion/proofs/permission/replay.mjs
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { evalLion, evalLionSync } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";

const base = ".lion/proofs/permission";
const read = (path) => readFileSync(path, "utf8");
const hash = (s) => createHash("sha256").update(s).digest("hex");
const transcript = read(`${base}/transcript.jsonl`);
const live = execFileSync("bun", [`${base}/compare.mjs`], { encoding: "utf8" });
strictEqual(hash(live), hash(transcript));
const [summary, ...rows] = live.trimEnd().split("\n").map(JSON.parse);
strictEqual(hash(JSON.stringify(rows)), summary.traceHash);
const db = await openProjectDatabase("factory/project.json");
const { scores, claims, links } = await evalLion(
  {
    scores: [
      "query",
      [
        "and",
        ["predicts", "OBS.test", "?q", "?predicted"],
        ["answer", "?q", "?actual", "PERM.1"],
      ],
    ],
    claims: [
      "query",
      ["claim", "PERM.1", "permission_trial", "?words", "?comparison"],
    ],
    links: [
      "query",
      [
        "project_link",
        ["quote", "research"],
        "OBS.test",
        ["quote", "research"],
        "PERM.result",
      ],
    ],
  },
  { database: db }
);
strictEqual(links.length, 1);
const [{ words, comparison }] = claims;
strictEqual(words, summary.conclusion);
deepStrictEqual(comparison, { prevented: 0, removed: 0 });
const values = [
  ...Object.values(summary.scores.library),
  comparison.removed > 0 || comparison.prevented > 0,
];
const frozen = read(`${base}/freeze.json`);
const { targets } = JSON.parse(frozen);
strictEqual(scores.length, 7);
for (const [i, [metric, predicted]] of targets.entries()) {
  deepStrictEqual(
    scores.filter((s) => s.q.metric === metric),
    [{ q: { experiment: "OBS.test", metric }, predicted, actual: values[i] }]
  );
}
strictEqual(scores.filter((r) => r.predicted !== r.actual).length, 1);
const point = summary.witness;
const first = rows.find((r) => r.mode === "untouched" && r.from === point.from);
deepStrictEqual(first.oldEdits, point.oldEdits);
const sample = (r) => [
  "sample",
  r.mode,
  r.from,
  r.bit,
  r.actual.direct.rows,
  r.actual.direct.proof,
  r.editsEqual,
  r.actual.direct.plan,
];
const basis = [
  "recorded",
  JSON.parse(read(`${base}/protocol.json`)).revision,
  `${base}/transcript.jsonl`,
  hash(transcript),
  hash(frozen),
  hash(read(`${base}/compare.mjs`)),
];
const facts = ["fact", basis, sample(first), sample(point)];
const program = JSON.parse(read(`${base}.lion.json`));
deepStrictEqual(
  program.find((row) => row[0] === "fact"),
  facts
);
const receipt = evalLionSync(program);
deepStrictEqual(receipt, {
  proved: true,
  valid: true,
  vacuous: false,
  missing: false,
  stale: false,
  changedAnswer: false,
  changedPlan: false,
});
console.log({
  assessments: rows.length,
  contradicted: scores.filter((r) => r.actual !== r.predicted),
  receipt,
});
