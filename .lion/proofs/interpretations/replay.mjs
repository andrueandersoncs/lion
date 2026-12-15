// From the repository root run bun .lion/proofs/interpretations/replay.mjs.
// The transcript holds exhaustive comparisons. The small proof isolates a
// counterexample to deriving proof reuse from ground answer equality.
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { evalLion, evalLionSync } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";

const folder = ".lion/proofs/interpretations";
const read = (path) => readFileSync(path, "utf8");
const hash = (data) => createHash("sha256").update(data).digest("hex");
const local = (name) => read(`${folder}/${name}`);
function rerun(script, log) {
  const archived = local(log);
  const current = execFileSync("bun", [`${folder}/${script}.mjs`], {
    encoding: "utf8",
  });
  strictEqual(hash(current), hash(archived));
  return archived.trimEnd().split("\n").map(JSON.parse);
}
const [a, b] = rerun("check", "transcript.jsonl");
const [c, result] = rerun("recover", "recovery.jsonl");
const protocols = ["protocol", "overlap", "recovery"].map((name) =>
  JSON.parse(local(`${name}.json`))
);
const database = await openProjectDatabase("factory/project.json");
const { answers, claims, links, missing } = await evalLion(
  {
    answers: [
      "query",
      [
        "and",
        ["predicts", "?id", "?q", "?predicted"],
        ["string/startsWith", "?id", "FOLD."],
        ["answer", "?q", "?actual", "?source"],
      ],
    ],
    claims: ["query", ["claim", "?source", "fold_summary", "?excerpt", "?_"]],
    links: [
      "query",
      [
        "project_link",
        ["quote", "research"],
        "DERIVE.next",
        ["quote", "research"],
        "FOLD.result",
      ],
    ],
    missing: ["query", ["project_undefined", "?any"]],
  },
  { database }
);
strictEqual(links.length, 1);
deepStrictEqual(missing, []);
strictEqual(answers.length, 28);
for (const [i, p] of protocols.entries()) {
  const source = `fold_test_${i + 1}`;
  deepStrictEqual(
    claims.filter((c) => c.source === source),
    [{ source, excerpt: result.statements[i] }]
  );
  for (const [metric, predicted] of Object.entries(p.predictions)) {
    deepStrictEqual(
      answers.filter((r) => r.q.metric === metric),
      [
        {
          id: `FOLD.${i + 1}`,
          q: { experiment: p.study, metric },
          predicted,
          actual: [a, b, c][i][metric],
          source,
        },
      ]
    );
  }
}
const inputs = [
  "packages/examples/engineering-dev-graph.json",
  "packages/core/src/logic/compile.ts",
  ...["lineage", "families", "world", "runtime"].map(
    (name) => `packages/core/src/modules/planning/${name}.ts`
  ),
  ...[
    "freeze.json",
    "sealed.json",
    "recover.mjs",
    "recovery.json",
    "transcript.jsonl",
  ].map((n) => `${folder}/${n}`),
];
const digest = hash(JSON.stringify(inputs.map((p) => [p, hash(read(p))])));
const log = `${folder}/recovery.jsonl`;
const basis = ["recorded", protocols[0].revision, log, hash(read(log)), digest];
const rows = result.readings.map((r, i) => [
  "reading",
  i,
  ["quote", r.empty],
  ["quote", r.full],
  ["quote", r.why],
  r.replay,
]);
const facts = ["fact", basis, ...rows];
const proof = JSON.parse(read(`${folder}.lion.json`));
deepStrictEqual(
  proof.find((x) => x[0] === "fact"),
  facts
);
const receipt = evalLionSync(proof);
deepStrictEqual(receipt, {
  proved: true,
  valid: true,
  vacuous: false,
  missing: false,
  changedAnswer: false,
  changedReason: false,
  changedReplay: false,
  stale: false,
});
console.log({
  predictions: answers.length,
  contradictions: answers.filter((r) => r.actual !== r.predicted),
  receipt,
});
