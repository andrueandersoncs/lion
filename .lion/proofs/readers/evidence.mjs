import { readdirSync, readFileSync } from "node:fs";
import { options, root, sha } from "./variants.mjs";
export const folder = ".lion/proofs/readers";
export const read = (p) => readFileSync(p, "utf8");
export const local = (file) => read(`${folder}/${file}`);
const rows = (name) => local(name).trimEnd().split("\n").map(JSON.parse);
export const [bench, system, ...samples] = rows("bench.jsonl");
const [metrics, inventory, ...records] = rows("transcript.jsonl");
export const runs = [
  "protocol",
  "publication",
  "cost",
  "dispatch",
  "selective",
  "dependents",
  "candidate",
].map((name) => ({
  name,
  protocol: JSON.parse(local(`${name}.json`)),
  log: name === "cost" ? "bench.jsonl" : "transcript.jsonl",
  actual: name === "cost" ? bench.cost : metrics[name],
}));
export const mismatches = runs.flatMap(({ name, protocol, actual }) =>
  Object.entries(protocol.predictions).flatMap(([metric, predicted]) =>
    predicted === actual[metric]
      ? []
      : [{ name, metric, predicted, measured: actual[metric] }]
  )
);
export const revision = runs[0].protocol.revision;
const events = (mode) => records.find((r) => r.mode === mode && r.graph);
const checks = (mode) => records.find((r) => r.mode === mode && r.replay);
const count = (mode, f) =>
  records.filter((r) => r.mode === mode && f(r)).length;
export const matrix = options.map((mode) => {
  const row = checks(mode);
  const { decisions, graph } = events(mode);
  const { deltaTokens, deltaLines, touched } = bench.code.totals.find(
    (t) => t.mode === mode
  );
  return {
    mode,
    focusedErrors: row.disagreements,
    constantProofErrors: row.replay.accepted + row.replay.rejected,
    indirectProofErrors: row.replay.indirect,
    historyErrors: row.historyDisagreements,
    refusalsChangingAnswer: count(
      mode,
      (r) => r.failure && !r.failure.unchanged
    ),
    graphOrDeltaCasesWithErrors: graph.filter((t) => t.errors.length).length,
    incrementalReports: graph.filter((t) => t.incremental).length,
    wrongDecisions: decisions.filter((t) => t.accepted !== t.expected).length,
    decisionOrStateErrors: decisions.filter((t) => !t.correct).length,
    retained: row.controls.retained,
    earlyServiceReads:
      (row.phase["proof composing"] ?? 0) +
      (row.phase["db composing"] ?? 0) +
      (row.phase["planning/native composing"] ?? 0),
    touched,
    deltaLines,
    deltaTokens,
  };
});
const [
  base,
  localWait,
  shared,
  dispatch,
  lazy,
  full,
  selective,
  marker,
  computed,
  joint,
  candidate,
] = matrix;
export const observations = [
  [
    `Of 180 checks, the current implementation missed ${base.focusedErrors}, waiting for proof verification alone missed ${localWait.focusedErrors} and a shared rule for reading the active database missed ${shared.focusedErrors}.`,
    {
      names: inventory.inventory.length,
      original: base.constantProofErrors,
      local: localWait.constantProofErrors,
      shared: shared.constantProofErrors,
    },
  ],
  [
    `A rejected change left the facts and history alone but changed a derived answer in ${metrics.publication.refusalLeaks} of six tests.`,
    {
      shared: shared.historyErrors,
      lazy: lazy.historyErrors,
      after: full.historyErrors,
    },
  ],
  [
    `The shared rule added ${shared.deltaTokens} tokens. The last test added ${candidate.deltaTokens} tokens over the current implementation.`,
    {
      local: localWait.touched,
      shared: shared.touched,
      last: candidate.touched,
      lost: bench.median[3].replaced,
    },
  ],
  [
    `Waiting for the proof specification or callback cut the remaining errors from ${shared.focusedErrors} to ${dispatch.focusedErrors}.`,
    {
      newErrors: metrics.dispatch.newDispatchErrors,
      after: full.focusedErrors,
    },
  ],
  [
    "Removing the groups that may read other data and the groups that depend on them retained an independent result. Removing the whole model lost it.",
    {
      retained: selective.retained,
      all: full.retained,
      errors: selective.historyErrors,
    },
  ],
  [
    `The rule gave the expected rows while the graph and the change report were wrong in all ${selective.graphOrDeltaCasesWithErrors} tests.`,
    {
      first: marker.graphOrDeltaCasesWithErrors,
      second: computed.graphOrDeltaCasesWithErrors,
      both: joint.graphOrDeltaCasesWithErrors,
    },
  ],
  [
    `Even after removing the whole model, ${full.wrongDecisions} of four decisions about changes were wrong. Building the new history before checking the change gave ${candidate.wrongDecisions} wrong decisions.`,
    {
      history: candidate.historyErrors,
      other: candidate.graphOrDeltaCasesWithErrors,
      incremental: candidate.incrementalReports,
      checks: candidate.focusedErrors,
    },
  ],
];
const inputs = [
  "bun.lock",
  "packages/core/tsconfig.json",
  "docs-model/pages/reference/logic-guarantees.json",
  ".lion/proofs/derivations/context.jsonl",
  ...readdirSync(root, { recursive: true })
    .filter((p) => !p.split("/").includes("tests") && /\.(json|ts)$/.test(p))
    .map((p) => `${root}/${p}`),
  ...readdirSync(folder)
    .filter((p) => p !== "summary.json" && /\.(mjs|json|jsonl)$/.test(p))
    .map((p) => `${folder}/${p}`),
].sort();
export const basis = [
  "recorded",
  revision,
  `${folder}/transcript.jsonl`,
  sha(local("transcript.jsonl")),
  sha(JSON.stringify(inputs.map((p) => [p, sha(read(p))]))),
];
export const cases = ["shared", "candidate"].map((mode) => {
  const row = records.find((r) => r.mode === mode && r.forced && r.consumer);
  const [, before, after] = row.states;
  return [
    "sample",
    mode,
    before.v,
    before.n,
    before.warm[0][0].n,
    after.warm[0][0].n,
    row.failure.sameBase,
  ];
});
for (const mode of ["published", "candidate"]) {
  const [d] = events(mode).decisions;
  cases.push([
    "decision",
    mode,
    d.before.log,
    d.forbidden,
    d.expected,
    d.accepted,
    d.after.log,
  ]);
}
