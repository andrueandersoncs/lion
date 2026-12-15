// Run with bun .lion/proofs/observation-study/replay.mjs from the repo root.
// Checks the archived observations and current project links. This does not
// run the historical prototypes or evaluate the proposed comparison.
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { evalLion, evalLionSync } from "@lionlang/core";
import { openProjectDatabase } from "@lionlang/factory";

const base = ".lion/proofs/observation-study";
const read = (path) => readFileSync(path, "utf8");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const revision = "081721ec48e9253b2f1f0053904eb6c1df39e9e1";
const evidence = read(`${base}/evidence.jsonl`);
const archive = evidence.trimEnd().split("\n").map(JSON.parse);
const select = (kind, phase) =>
  archive.filter((r) => r.kind === kind && (!phase || r.phase === phase));
const results = (key) =>
  select("observation")
    .filter((r) => r.log === key)
    .map((r) => r.result);
const totals = {
  requests: select("request").length,
  phases: select("study").length,
  logs: select("log").length,
  beliefs: 0,
  predictions: 0,
  observations: 0,
  unpaired: 0,
};
for (const study of select("study")) {
  strictEqual(study.revision, revision);
  strictEqual(study.receiptChecked, true);
  const hypotheses = select("hypothesis", study.name);
  const predictions = hypotheses.flatMap((h) => h.recordedExpectations);
  const notes = select("note", study.name);
  const paired = new Set();
  for (const { question, value } of predictions) {
    const matches = notes.filter(
      (n) => JSON.stringify(n.question) === JSON.stringify(question)
    );
    strictEqual(matches.length, 1);
    deepStrictEqual(matches[0].value, value);
    paired.add(matches[0]);
  }
  strictEqual(paired.size, study.matching);
  const sizes = {
    beliefs: hypotheses.length,
    predictions: predictions.length,
    observations: notes.length,
    unpaired: notes.length - paired.size,
  };
  for (const [k, v] of Object.entries(sizes)) {
    strictEqual(v, k === "unpaired" ? study.unpredicted : study[k]);
    totals[k] += v;
  }
}
for (const log of select("log")) {
  const rows = results(log.path.split("/").pop().slice(0, -4));
  const full = [
    `$ ${log.command}`,
    ...rows.map((r) => JSON.stringify(r)),
    "[exit status 0]",
    "",
  ].join("\n");
  strictEqual(sha(full), log.sha256);
  for (const note of select("note", log.phase).filter(
    (n) => n.path === log.path
  )) {
    strictEqual(note.logHash, log.sha256);
    for (const quote of [note.excerpt].flat()) {
      ok(full.includes(quote));
    }
  }
}
const [pairs] = results("causes");
deepStrictEqual(
  [pairs.worlds, pairs.pairs, pairs.sameWhy, pairs.editsDiff, pairs.costDiff],
  [15, 105, 35, 35, 28]
);
const [policy, , closure] = results("cases");
deepStrictEqual(
  [policy.uniformCost, policy.adaptiveCost, closure.checks, closure.mismatches],
  [2, 1, 3072, 0]
);
const [keys] = results("representatives");
deepStrictEqual(
  [keys.trials, keys.firstMisses, keys.canonicalMisses],
  [720, 0, 600]
);
const partial = results("logic-probes").find(
  (row) => row.name === "partial cardinality"
).result;
deepStrictEqual(
  [
    partial.complete,
    partial.named,
    partial.inline,
    partial.completed[0].proved,
  ],
  [false, true, "incomplete", false]
);
const [, deps, sales, cyclic, wal] = results("compare");
deepStrictEqual(
  [deps.graphs, sales.splits, cyclic.pairChecks, wal.walChecks],
  [26, 72, 2352, 24]
);
deepStrictEqual(
  [
    deps.graphMismatches,
    sales.salesMismatches,
    cyclic.cyclicMismatches,
    wal.walMismatches,
    wal.hiddenSkip,
  ],
  [0, 0, 0, 0, true]
);

const path = "factory/project.json";
const database = await openProjectDatabase(path);
const q = (...body) => ["query", ["and", ...body]];
const { items, links, checks, missing } = await evalLion(
  {
    items: q(
      ["project_item", "?k", "?id", "?_", "?_", "?_", "?_"],
      ["string/startsWith", "?id", "OBS."]
    ),
    links: q(
      [
        "project_link",
        ["quote", "research"],
        "OBS.1",
        ["quote", "research"],
        "?id",
      ],
      ["string/startsWith", "?id", "OBS."]
    ),
    checks: ["query", ["predicts", "OBS.test", "?q", "?v"]],
    missing: ["query", ["project_undefined", "?id"]],
  },
  { database }
);
const ids = [
  "OBS.equal",
  "OBS.holes",
  "OBS.programs",
  "OBS.repair",
  "OBS.states",
  "OBS.test",
];
deepStrictEqual(items.map((row) => `${row.k}/${row.id}`).sort(), [
  "goal/OBS.1",
  "research/OBS.1",
  ...ids.map((id) => `research/${id}`),
]);
deepStrictEqual(links.map((row) => row.id).sort(), ids);
deepStrictEqual(missing, []);
strictEqual(checks.filter((row) => row.v === 0).length, 6);
strictEqual(checks.filter((row) => row.v === true).length, 1);
totals.targets = checks.length;
// Pin the original study block. Later trials add links to OBS.test in
// their own blocks and verify their results against the frozen predictions.
const facts = JSON.parse(read(path))
  .filter(
    (x) =>
      x[0] === "fact" && x.some((r) => r[0] === "goal" && r[1]?.[1] === "OBS.1")
  )
  .flatMap((x) => x.slice(1))
  .filter((x) => /OBS\.|src_observation_/.test(JSON.stringify(x)));
const transcript = `${[
  {
    revision,
    evidence: sha(evidence),
    studyFacts: sha(JSON.stringify(facts)),
  },
  totals,
]
  .map((x) => JSON.stringify(x))
  .join("\n")}\n`;
const record = [
  "recorded",
  revision,
  `${base}/transcript.jsonl`,
  sha(transcript),
];
const tallies = Object.entries(totals).map(([k, v]) => ["tally", k, v]);
const proof = JSON.parse(read(`${base}.lion.json`));
strictEqual(read(`${base}/transcript.jsonl`), transcript);
deepStrictEqual(
  proof.find((row) => row[0] === "fact"),
  ["fact", record, ...tallies]
);
const result = evalLionSync(proof);
deepStrictEqual(result, {
  proved: true,
  valid: true,
  vacuous: false,
  omitted: false,
  substituted: false,
  contradiction: false,
  stale: false,
});
console.log({ totals, result });
