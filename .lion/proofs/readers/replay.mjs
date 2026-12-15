// Run from the root with bun .lion/proofs/readers/replay.mjs. For fresh
// measurements run bench.mjs. For TypeScript checks run variants.mjs.
import {
  deepStrictEqual as equal,
  ok,
  strictEqual,
  throws,
} from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { evalLion, evalLionSync } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";
import { aggregate } from "./bench.mjs";
import {
  basis,
  bench,
  cases,
  folder,
  local,
  matrix,
  mismatches,
  observations,
  read,
  revision,
  runs,
  samples,
} from "./evidence.mjs";
import { sha, withCopy } from "./variants.mjs";

const summary = JSON.parse(local("summary.json"));
equal(summary.observations, observations);
equal(summary.matrix, matrix);
equal(summary.contradictions, mismatches);
equal(summary.cost.median, bench.median);
equal(summary.revision, revision);
equal(await aggregate(samples), bench);
const receipt = JSON.parse(read(`${folder}.lion.json`));
equal(
  receipt.find((x) => x[0] === "fact"),
  ["fact", [...basis, sha(local("summary.json"))], ...cases]
);
const proof = evalLionSync(receipt);
equal(proof, {
  proved: true,
  valid: true,
  vacuous: false,
  missing: false,
  substituted: false,
  changedState: false,
  wrongDecision: false,
  stale: false,
});
const example = JSON.parse(local("example.lion.json"));
equal(evalLionSync(example), {
  initial: [{ v: 1 }],
  committed: [{ n: 3 }],
  derived: [{ v: 1 }],
  fromHistory: 2,
});
for (const mode of ["published", "candidate"]) {
  const actual = withCopy(mode, (temp) =>
    JSON.parse(
      execFileSync(
        "bun",
        [
          "-e",
          `import {evalLionSync} from "${temp}/src/index.ts"
 try{console.log(JSON.stringify(evalLionSync(${JSON.stringify(example)})))}catch(e){console.log(JSON.stringify({tag:e._tag,message:e.message}))}`,
        ],
        { encoding: "utf8" }
      )
    )
  );
  if (mode === "published") {
    equal(actual, {
      initial: [{ v: 1 }],
      committed: [{ n: 3 }],
      derived: [{ v: 2 }],
      fromHistory: 2,
    });
  } else {
    strictEqual(actual.tag, "LogicError");
    ok(/invariant/i.test(actual.message));
  }
}
const database = await openProjectDatabase("factory/project.json");
const { predictions, answers, claims, links, sources, undefinedIds } =
  await evalLion(
    {
      predictions: [
        "query",
        [
          "and",
          ["predicts", "?id", "?q", "?predicted"],
          ["string/startsWith", "?id", "READER."],
        ],
      ],
      answers: [
        "query",
        [
          "and",
          ["answer", "?q", "?actual", "?source"],
          ["string/startsWith", "?source", "reader_test_"],
        ],
      ],
      claims: [
        "query",
        ["claim", "?source", "reader_readings", "?excerpt", "?detail"],
      ],
      links: [
        "query",
        ["project_link", "?kind", "?from", ["quote", "research"], "?to"],
      ],
      sources: [
        "query",
        [
          "and",
          ["source", "?id", "?file", "?_", "?_", "?_", "?_"],
          ["string/startsWith", "?id", "reader_"],
        ],
      ],
      undefinedIds: ["query", ["project_undefined", "?any"]],
    },
    { database }
  );
equal(undefinedIds, []);
const linked = (from, to, kind = "research") =>
  ok(
    links.some(
      (row) => row.from === from && row.to === to && row.kind === kind
    ),
    `${from} -> ${to}`
  );
linked("OBS.1", "READER.result", "goal");
linked("READER.result", "src_observation_study");
linked("READER.candidate", "reader_example");
const studies = [
  "result",
  "publication",
  "cost",
  "dispatch",
  "selective",
  "dependents",
  "candidate",
  "next",
].map((s) => `READER.${s}`);
const sourceFile = (id, file) =>
  equal(
    sources.filter((r) => r.id === id),
    [{ id, file: `${folder}/${file}` }]
  );
sourceFile("reader_example", "example.lion.json");
sourceFile("reader_readings", "summary.json");
sourceFile("reader_time", "bench.jsonl");
sourceFile("reader_log", "transcript.jsonl");
strictEqual(claims.length, runs.length);
strictEqual(predictions.length, 56);
strictEqual(answers.length, 56);
for (const [i, { protocol: p, actual, name }] of runs.entries()) {
  const source = `reader_test_${i + 1}`;
  const forecast = `reader_design_${i + 1}`;
  linked(i === 0 ? "TRACE.next" : studies[i - 1], studies[i]);
  linked(studies[i], source);
  linked(source, forecast);
  sourceFile(forecast, `${name}.json`);
  linked(source, name === "cost" ? "reader_time" : "reader_log");
  const [excerpt, detail] = observations[i];
  equal(
    claims.filter((t) => t.source === source),
    [{ source, excerpt, detail }]
  );
  equal(Object.keys(actual).sort(), Object.keys(p.predictions).sort());
  for (const [metric, predicted] of Object.entries(p.predictions)) {
    const q = { experiment: p.study, metric };
    equal(
      predictions.filter(
        (t) => t.id === `READER.${i + 1}` && t.q.metric === metric
      ),
      [{ id: `READER.${i + 1}`, q, predicted }]
    );
    equal(
      answers.filter((t) => t.source === source && t.q.metric === metric),
      [{ source, q, actual: actual[metric] }]
    );
  }
}
linked("READER.candidate", "READER.next");
equal(
  mismatches.map((m) => m.metric),
  ["lazyWarmCorrect", "refusalLeaks"]
);
const baseline = matrix[0],
  candidate = matrix.at(-1);
strictEqual(baseline.constantProofErrors, 262);
strictEqual(baseline.focusedErrors, 41);
const pass = (row) => {
  for (const key of [
    "focusedErrors",
    "constantProofErrors",
    "indirectProofErrors",
    "historyErrors",
    "refusalsChangingAnswer",
    "graphOrDeltaCasesWithErrors",
    "wrongDecisions",
    "decisionOrStateErrors",
    "earlyServiceReads",
  ]) {
    strictEqual(row[key], 0, key);
  }
  strictEqual(row.retained, true);
  strictEqual(row.incrementalReports, 6);
};
pass(candidate);
for (const treatment of matrix.slice(0, -1)) {
  throws(() => pass(treatment));
}
console.log({
  proof,
  forecasts: predictions.length,
  mismatches,
  variants: matrix.length,
});
const rerun = execFileSync("bun", [`${folder}/check.mjs`], {
  encoding: "utf8",
});
strictEqual(sha(rerun), sha(local("transcript.jsonl")));
console.log(
  "Reproduced the transcript and checked the archived benchmark arithmetic."
);
