// Run bun .lion/proofs/symbolic/replay.mjs at the repository root.
// The audit regenerates all traces and proof certificates. The final Lion
// derivation proves the collision and two distinctions on that observed pair.
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { evalLion, evalLionSync } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { evaluate, path } from "./worlds.mjs";

const folder = ".lion/proofs/symbolic";
const read = (p) => readFileSync(p, "utf8");
const hash = (x) => createHash("sha256").update(x).digest("hex");
const log = `${folder}/transcript.jsonl`;
const evidence = read(log);
strictEqual(
  hash(execFileSync("bun", [`${folder}/audit.mjs`], { encoding: "utf8" })),
  hash(evidence)
);
const [base, routes, totals] = evidence.trimEnd().split("\n").map(JSON.parse);
const protocols = ["protocol", "routes"].map((name) =>
  JSON.parse(read(`${folder}/${name}.json`))
);
const database = await openProjectDatabase("factory/project.json");
const { answers, claims, links, missing } = await evalLion(
  {
    answers: [
      "query",
      [
        "and",
        ["predicts", "?id", "?q", "?predicted"],
        ["string/startsWith", "?id", "DERIVE."],
        ["answer", "?q", "?actual", "?source"],
      ],
    ],
    claims: ["query", ["claim", "?source", "derive_results", "?excerpt", "?_"]],
    links: [
      "query",
      [
        "project_link",
        ["quote", "research"],
        "KEY.next",
        ["quote", "research"],
        "DERIVE.results",
      ],
    ],
    missing: ["query", ["project_undefined", "?id"]],
  },
  { database }
);
strictEqual(links.length, 1);
deepStrictEqual(missing, []);
strictEqual(answers.length, 24);
for (const [i, p] of protocols.entries()) {
  const source = `derive_trial_${i + 1}`;
  deepStrictEqual(
    claims.filter((c) => c.source === source),
    [{ source, excerpt: [totals, routes][i].statement }]
  );
  for (const [metric, predicted] of Object.entries(p.predictions)) {
    deepStrictEqual(
      answers.filter((r) => r.q.metric === metric),
      [
        {
          id: `DERIVE.${i + 1}`,
          q: { experiment: p.study, metric },
          predicted,
          actual: [base, routes][i][metric],
          source,
        },
      ]
    );
  }
}
const inputs = [
  path,
  ".lion/proofs/sufficiency/minimal.lion.json",
  ...[
    "protocol.json",
    "routes.json",
    "worlds.mjs",
    "circuit.mjs",
    "refine.lion.json",
    "valid.lion.json",
    "search.mjs",
    "discovery.jsonl",
    "audit.mjs",
  ].map((n) => `${folder}/${n}`),
];
const digest = hash(JSON.stringify(inputs.map((p) => [p, hash(read(p))])));
const basis = ["recorded", protocols[0].revision, log, hash(evidence), digest];
const runs = read(`${folder}/discovery.jsonl`)
  .trimEnd()
  .split("\n")
  .map(JSON.parse);
const collision = runs
  .find((r) => r.size === 7 && r.target === "direct" && !r.augmented)
  .steps.find((s) => s.differences?.length === 0);
const rows = collision.bits.map((bits) => {
  const { features, answers } = evaluate(7, bits);
  return [
    "reading",
    bits,
    ["quote", features],
    ["quote", answers[0]],
    answers[0].includes("checkout_svc"),
    answers[0].includes("rel_24"),
  ];
});
const facts = ["fact", basis, ...rows];
const proof = JSON.parse(read(`${folder}.lion.json`));
deepStrictEqual(
  proof.find((x) => x[0] === "fact"),
  facts
);
const result = evalLionSync(proof);
deepStrictEqual(result, {
  proved: true,
  valid: true,
  vacuous: false,
  missing: false,
  changedAnswer: false,
  changedKey: false,
  stale: false,
});
console.log({
  predictions: answers.length,
  contradictions: answers.filter((r) => r.actual !== r.predicted),
  result,
});
