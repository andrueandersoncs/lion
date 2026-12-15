// At repository root run bun .lion/proofs/conditions/replay.mjs.
// Tests the historical forecasts, including a refuted one.
import {
  strictEqual as eq,
  deepStrictEqual as equal,
  ok,
} from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import {
  basis,
  contradictions,
  detail,
  folder,
  ids,
  local,
  logs,
  observed,
  read,
  revision,
  runs,
  samples,
  sha,
} from "./evidence.mjs";

const report = JSON.parse(local("summary.json"));
equal(report.revision, revision);
equal(report.observations, observed);
equal(report.contradictions, contradictions);
equal(report.detail, detail);
const receipt = JSON.parse(read(`${folder}.lion.json`));
equal(
  receipt.find((row) => row[0] === "fact"),
  ["fact", [...basis, sha(local("summary.json"))], ...samples]
);
const proof = evalLionSync(receipt);
equal(proof, {
  proved: true,
  valid: true,
  vacuous: false,
  omitted: false,
  sameReason: false,
  earlierDifference: false,
  stale: false,
});
const demonstration = evalLionSync(JSON.parse(local("example.lion.json")));
for (const [i, key] of ["before", "afterOne", "afterTwo"].entries()) {
  const expected = samples
    .filter((r) => r[2] === i)
    .map(([, _id, _k, allowed, count, reason]) => ({ allowed, count, reason }))
    .reverse();
  equal(demonstration[key], expected);
}
const database = await openProjectDatabase("factory/project.json");
const { missing, answers, predictions, claims, sources, links, items } =
  await evalLion(
    {
      missing: ["query", ["project_undefined", "?any"]],
      predictions: [
        "query",
        [
          "and",
          ["predicts", "?id", "?q", "?predicted"],
          ["string/startsWith", "?id", "NEED."],
        ],
      ],
      answers: [
        "query",
        [
          "and",
          ["answer", "?q", "?actual", "?source"],
          ["string/startsWith", "?source", "need_test_"],
        ],
      ],
      claims: [
        "query",
        ["claim", "?source", "need_readings", "?excerpt", "?detail"],
      ],
      sources: [
        "query",
        [
          "and",
          ["source", "?id", "?file", "?_", "?_", "?_", "?_"],
          ["string/startsWith", "?id", "need_"],
        ],
      ],
      links: [
        "query",
        ["project_link", "?kind", "?from", ["quote", "research"], "?to"],
      ],
      items: [
        "query",
        [
          "and",
          [
            "project_item",
            ["quote", "research"],
            "?id",
            "?_",
            "?_",
            "?_",
            "?_",
          ],
          ["string/startsWith", "?id", "NEED."],
        ],
      ],
    },
    { database }
  );
equal(missing, []);
const names = ids.map((id) => `NEED.${id}`);
equal(items.map((r) => r.id).sort(), names.slice().sort());
const link = (from, to, kind = "research") =>
  ok(
    links.some((r) => r.from === from && r.to === to && r.kind === kind),
    `${from} -> ${to}`
  );
const sourceFile = (id, file) =>
  equal(
    sources.filter((s) => s.id === id),
    [{ id, file: `${folder}/${file}` }]
  );
link("OBS.1", "NEED.result", "goal");
link("NEED.result", "src_observation_study");
link("NEED.edits", "need_example");
link("NEED.calibration", "need_initial");
sourceFile("need_example", "example.lion.json");
sourceFile("need_initial", "initial.jsonl");
sourceFile("need_readings", "summary.json");
eq(answers.length, 68);
eq(predictions.length, 68);
eq(claims.length, runs.length);
for (const [i, { name, actual, protocol: p, log }] of runs.entries()) {
  const id = `NEED.${i + 1}`,
    source = `need_test_${i + 1}`,
    forecast = `need_design_${i + 1}`,
    evidence = log === "transcript.jsonl" ? "need_scalar" : `need_${name}`;
  link(i ? names[i - 1] : "READER.next", names[i]);
  link(names[i], source);
  link(source, forecast);
  link(source, evidence);
  sourceFile(forecast, `${name}.json`);
  sourceFile(evidence, log);
  const [excerpt, detail] = observed[i];
  equal(
    claims.filter((r) => r.source === source),
    [{ source, excerpt, detail }]
  );
  equal(Object.keys(p.predictions).sort(), Object.keys(actual).sort());
  for (const [metric, predicted] of Object.entries(p.predictions)) {
    const q = { experiment: p.study, metric };
    equal(
      answers.filter((r) => r.source === source && r.q.metric === metric),
      [{ source, q, actual: actual[metric] }]
    );
    equal(
      predictions.filter((r) => r.id === id && r.q.metric === metric),
      [{ id, q, predicted }]
    );
  }
}
link("NEED.edits", "NEED.next");
equal(contradictions, [
  {
    name: "holes",
    metric: "stableCountUnlikePreview",
    predicted: true,
    actual: false,
  },
]);
const [[, { totals: t, problems }], [, { totals: j }], [, e, ...families]] =
  logs;
equal(problems, []);
eq(detail.queries, 15);
eq(t.partials, 8775);
eq(t.transfers, 770_040);
eq(j.pairs, 23_104);
eq(e.compared, 19_487_412);
for (const { states, classes, depths } of detail.future) {
  eq(
    Object.values(depths).reduce((a, b) => a + b),
    (states * (states - 1)) / 2
  );
  ok(classes.at(-1) <= states);
}
eq(
  families.reduce((n, f) => n + f.verified, 0),
  e.splits
);
eq(t.ready, detail.readiness.at(-1)[1]);
eq(t.unchanged, detail.reuse.at(-1)[1]);
for (const [script, log] of [
  ["check", "transcript"],
  ["joint", "joint"],
  ["edits", "edits"],
]) {
  const data = execFileSync("bun", [`${folder}/${script}.mjs`], {
    encoding: "utf8",
  });
  eq(sha(data), sha(local(`${log}.jsonl`)), log);
  console.log(`Reproduced ${log}.jsonl`);
}
console.log({
  predictions: answers.length,
  contradictions,
  proof,
  example: demonstration.afterTwo,
  missing,
});
