// From the root run bun .lion/proofs/actions/replay.mjs. For new timing
// samples run bench.mjs. The stored measurements are descriptive.
import {
  strictEqual as eq,
  deepStrictEqual as equal,
  ok,
} from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evalLion } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { aggregate } from "./bench.mjs";
import { pairs, path, refine, separate, visible } from "./compare.mjs";
import {
  basis,
  bench,
  check,
  composition,
  contradictions,
  detail,
  facts,
  folder,
  ids,
  local,
  observations,
  pair,
  read,
  requests,
  revision,
  runs,
  sha,
} from "./evidence.mjs";
import { machines } from "./machines.mjs";

const report = JSON.parse(local("summary.json"));
equal(report.revision, revision);
equal(report.observations, observations);
equal(report.contradictions, contradictions);
equal(report.detail, detail);
const receipt = JSON.parse(read(`${folder}.lion.json`));
equal(
  receipt.find((r) => r[0] === "fact"),
  ["fact", [...basis, sha(local("summary.json"))], ...facts]
);
const proof = evalLionSync(receipt);
equal(proof, {
  left: false,
  right: false,
  joint: true,
  proved: true,
  valid: true,
  vacuous: false,
  omitted: false,
  changedResponse: false,
  separateAlreadyEnough: false,
  stale: false,
});
const all = machines();
equal(bench[0], aggregate(bench.slice(2), all));
const handoff = all.find((m) => m.name === "authority-handoff");
equal(
  separate(
    handoff,
    ...pair.map((id) => handoff.states.findIndex((s) => s.id === id))
  ),
  requests
);
// Verify the compressed witness inventory independently of the log writer.
let checked = 0;
for (const m of all) {
  const row = check.find((r) => r.name === m.name && r.ids);
  equal(
    row.ids,
    m.states.map((s) => s.id)
  );
  equal(row.actions, m.actions);
  const { layers, reps } = refine(m);
  equal(reps, row.reps);
  let k = 0;
  for (const [x, y] of pairs(m)) {
    const index = row.witnesses[k++];
    const depth = layers.findIndex((r) => r[x] !== r[y]);
    if (index === null) {
      eq(depth, -1);
      continue;
    }
    const word = row.words[index];
    eq(word.length, depth);
    const [a, b] = [x, y].map((i) => visible(path(m, i, word)));
    equal(a.slice(0, -1), b.slice(0, -1));
    ok(JSON.stringify(a.at(-1)) !== JSON.stringify(b.at(-1)));
  }
  eq(k, row.witnesses.length);
  checked += k;
}
eq(checked, 8172);
eq(composition[3].splits, 511);
equal(contradictions, [
  {
    name: "weak",
    metric: "nonTransitiveInFixtures",
    predicted: true,
    actual: false,
  },
]);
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
          ["string/startsWith", "?id", "FUTURE."],
        ],
      ],
      answers: [
        "query",
        [
          "and",
          ["answer", "?q", "?actual", "?source"],
          ["string/startsWith", "?source", "future_test_"],
        ],
      ],
      claims: [
        "query",
        ["claim", "?source", "future_readings", "?excerpt", "?detail"],
      ],
      sources: [
        "query",
        [
          "and",
          ["source", "?id", "?file", "?_", "?_", "?_", "?_"],
          ["string/startsWith", "?id", "future_"],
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
          ["string/startsWith", "?id", "FUTURE."],
        ],
      ],
    },
    { database }
  );
equal(missing, []);
const names = ids.map((id) => `FUTURE.${id}`);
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
link("OBS.1", "FUTURE.result", "goal");
link("FUTURE.result", "src_observation_study");
link("FUTURE.composition", "future_example");
link("FUTURE.composition", "FUTURE.next");
equal(
  sources.filter((r) => r.id === "future_example"),
  [{ id: "future_example", file: `${folder}.lion.json` }]
);
sourceFile("future_readings", "summary.json");
eq(answers.length, 69);
eq(predictions.length, 69);
eq(claims.length, runs.length);
for (const [i, { name, actual, protocol: p, log }] of runs.entries()) {
  const id = `FUTURE.${i + 1}`,
    source = `future_test_${i + 1}`,
    forecast = `future_design_${i + 1}`,
    evidence = `future_${log}`;
  link(i ? names[i - 1] : "NEED.next", names[i]);
  link(names[i], source);
  link(source, forecast);
  link(source, evidence);
  sourceFile(forecast, `${name}.json`);
  sourceFile(evidence, `${log}.jsonl`);
  const [excerpt, detail] = observations[i];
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
for (const file of ["check", "controls", "composition"]) {
  const raw = execFileSync("bun", [`${folder}/${file}.mjs`], {
    encoding: "utf8",
  });
  eq(sha(raw), sha(local(`${file}.jsonl`)), file);
  console.log(`Reproduced ${file}.jsonl`);
}
console.log({
  checked,
  forecasts: predictions.length,
  contradictions,
  proof,
  missing,
});
