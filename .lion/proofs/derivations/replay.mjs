// From the repository root run bun .lion/proofs/derivations/replay.mjs.
// This reproduces a disagreement on the recorded revision, so fixing the
// verifier should make this historical baseline stale.
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evalLion, evalLionSync } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import {
  basis,
  cases,
  folder,
  hash,
  local,
  observations,
  read,
  runs,
} from "./evidence.mjs";

const summary = local("summary.json");
deepStrictEqual(JSON.parse(summary).observations, observations);
const proof = JSON.parse(read(`${folder}.lion.json`));
deepStrictEqual(
  proof.find((x) => x[0] === "fact"),
  ["fact", [...basis, hash(summary)], ...cases]
);
const result = evalLionSync(proof);
deepStrictEqual(result, {
  proved: true,
  valid: true,
  vacuous: false,
  omitted: false,
  changedState: false,
  changedCall: false,
  changedDeferred: false,
  stale: false,
});
const demo = evalLionSync(JSON.parse(local("example.lion.json")));
deepStrictEqual(demo, {
  hypothetical: { allowed: false, proved: false, oldReplays: true },
  allowedAfterPreview: ["alice"],
  actual: { allowed: false, proved: false, oldReplays: false },
});
const database = await openProjectDatabase("factory/project.json");
const { answers, claims, links, missing } = await evalLion(
  {
    answers: [
      "query",
      [
        "and",
        ["predicts", "?id", "?q", "?predicted"],
        ["string/startsWith", "?id", "TRACE."],
        ["answer", "?q", "?actual", "?source"],
      ],
    ],
    claims: [
      "query",
      ["claim", "?source", "trace_readings", "?excerpt", "?detail"],
    ],
    links: [
      "query",
      [
        "project_link",
        ["quote", "research"],
        "FOLD.next",
        ["quote", "research"],
        "TRACE.result",
      ],
    ],
    missing: ["query", ["project_undefined", "?any"]],
  },
  { database }
);
strictEqual(links.length, 1);
deepStrictEqual(missing, []);
strictEqual(answers.length, 63);
strictEqual(claims.length, runs.length);
for (const [
  i,
  {
    protocol: p,
    readings: [actual],
  },
] of runs.entries()) {
  const source = `trace_test_${i + 1}`;
  const [excerpt, detail] = observations[i];
  deepStrictEqual(
    claims.filter((c) => c.source === source),
    [{ source, excerpt, detail }]
  );
  deepStrictEqual(
    Object.keys(actual).sort(),
    Object.keys(p.predictions).sort()
  );
  for (const [metric, predicted] of Object.entries(p.predictions)) {
    deepStrictEqual(
      answers.filter((r) => r.source === source && r.q.metric === metric),
      [
        {
          id: `TRACE.${i + 1}`,
          q: { experiment: p.study, metric },
          predicted,
          actual: actual[metric],
          source,
        },
      ]
    );
  }
}
for (const { script, log } of runs) {
  const current = execFileSync("bun", [`${folder}/${script}.mjs`], {
    encoding: "utf8",
  });
  strictEqual(hash(current), hash(local(log)), log);
  console.log(`Reproduced ${log}`);
}
const [
  {
    readings: [, t],
  },
  ,
  {
    readings: [, { totals: g }],
  },
] = runs;
strictEqual(g.additions + g.deletions, t.restored);
strictEqual(t.switched, 2 * g.singleAdditionErrors);
console.log({
  predictions: answers.length,
  contradictions: answers.filter((r) => r.predicted !== r.actual),
  result,
  demo,
});
