import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
export const folder = ".lion/proofs/conditions";
export const read = (p) => readFileSync(p, "utf8");
export const local = (name) => read(`${folder}/${name}`);
export const sha = (s) => createHash("sha256").update(s).digest("hex");
export const logs = ["transcript", "joint", "edits"].map((file) =>
  local(`${file}.jsonl`).trimEnd().split("\n").map(JSON.parse)
);
const [
  [metrics, { totals: t }, witness, controls, { cases: incomplete }],
  [joint, { totals: j }, collision],
  [future, comparison, ...edits],
] = logs;
export const ids = [
  "result",
  "holes",
  "control",
  "compatible",
  "calibration",
  "joint",
  "edits",
  "next",
];
export const runs = [
  "protocol",
  "holes",
  "control",
  "compatible",
  "calibration",
  "joint",
  "edits",
].map((name) => ({
  name,
  log: `${name === "edits" || name === "joint" ? name : "transcript"}.jsonl`,
  protocol: JSON.parse(local(`${name}.json`)),
  actual: { ...metrics, ...joint, ...future }[name],
}));
export const contradictions = runs.flatMap(({ name, protocol, actual }) =>
  Object.entries(protocol.predictions).flatMap(([metric, predicted]) =>
    predicted === actual[metric]
      ? []
      : [{ name, metric, predicted, actual: actual[metric] }]
  )
);
export const revision = runs[0].protocol.revision;
export const observed = [
  [
    `In ${t.partials} questions with complete or partial inputs, ${t.ready} had a single possible answer. Waiting for every input used by one run missed ${t["readiness.early.missed"]} of them.`,
    {
      states: t.worlds,
      full: t.nativeCalls,
      transfers: t.transfers,
      reuse: t.unchanged,
      missed: t["reuse.old.missed"],
      unsafe: t["reuse.positive.unsafe"],
    },
  ],
  [
    `The count was fixed in ${incomplete.filter((r) => r.narrow.count.length === 1).length} of 8 cases. In both it matched the preview. A proof using the preview could still give the wrong answer about a set of size one.`,
    {
      fixed: incomplete.filter((t) => t.narrow.single.length === 1).length,
      complete: metrics.holes.completedPartials,
      changed: metrics.holes.domainChangeInvalidates,
    },
  ],
  [
    `With 8 inputs one question needed ${controls.wide[0].terms} minimal conditions and another needed ${controls.wide[1].terms}.`,
    {
      all: metrics.control.noSinglePath,
      omitted: metrics.control.omissionRejected,
      changed: metrics.control.mutantDetected,
    },
  ],
  [
    `The Lion function matched the possible answers in all ${t.partials} tests. An old answer could be rejected before the new one was known in ${t.earlyNo} comparisons.`,
    {
      paths: t.paths,
      conditions: t.terms,
      missed: t["reuse.compatible.missed"],
      errors: t.setErrors,
    },
  ],
  [
    `The initial check reported no missed answers even though it gave only ${t["readiness.early.accepted"]} of ${t.ready} definite answers. The corrected check found ${t["readiness.early.missed"]} misses.`,
    {
      errors: metrics.calibration.balanceErrors,
      repeated: metrics.calibration.onlyCountersChanged,
    },
  ],
  [
    `Combining separate sets of answers gave extra pairs in ${j.invented} of ${j.pairs} comparisons. Keeping both answers in the same state gave ${j.joinedErrors} errors.`,
    { checks: j.oldChecks, missed: j.missedNo, wrong: j.invalidReuse },
  ],
  [
    `Of ${comparison.pairs} pairs of states, ${comparison.splits} agreed on all current answers and gave different answers after a later change or sequence of changes.`,
    {
      checks: comparison.compared,
      live: comparison.liveChecks,
      errors: future.edits.stablePartitionErrors,
    },
  ],
];
export const detail = {
  queries: logs[0].flatMap((row) => row.summary ?? []).length,
  readiness: ["whole", "static", "early", "paths", "combined"].map((k) => [
    k,
    ...["accepted", "unsafe", "missed"].map((v) => t[`readiness.${k}.${v}`]),
  ]),
  reuse: ["whole", "static", "old", "positive", "combined", "compatible"].map(
    (k) => [
      k,
      ...["accepted", "unsafe", "missed"].map((v) => t[`reuse.${k}.${v}`]),
    ]
  ),
  counts: {
    termLiterals: t.termLiterals,
    pathLiterals: t.pathLiterals,
    early: t["tests.early"],
    combined: t["tests.combined"],
    compatible: t["tests.compatible"],
  },
  incomplete: incomplete.find((t) => t.key === "001??"),
  collision,
  history: witness.history,
  refusal: witness.refused,
  future: edits.map((r) => ({
    name: r.name,
    fields: r.fields,
    states: r.answers,
    classes: r.classes,
    depths: r.depths,
    nodes: r.nodes,
  })),
  permission: edits[0].examples.find((r) => r.depth === 2),
};
const core = "packages/core/src";
const paths = [
  "bun.lock",
  "specs/factory/runtime-kernel.lion.json",
  "packages/factory/src/runtime-kernel.ts",
  "packages/factory/src/factory-exec.ts",
  "packages/factory/src/factory-metrics.ts",
  ...readdirSync(core, { recursive: true })
    .filter((p) => !p.split("/").includes("tests") && /\.(json|ts)$/.test(p))
    .map((p) => `${core}/${p}`),
  ...readdirSync(folder)
    .filter((p) => p !== "summary.json" && /\.(mjs|json|jsonl)$/.test(p))
    .map((p) => `${folder}/${p}`),
].sort();
export const basis = [
  "recorded",
  revision,
  `${folder}/edits.jsonl`,
  sha(local("edits.jsonl")),
  sha(JSON.stringify(paths.map((p) => [p, sha(read(p))]))),
];
const rights = detail.permission.from.map((id) =>
  logs[0].find((r) => r.name === "rules" && r.id === id)
);
export const samples = rights.flatMap(({ id, answers }, i) => {
  const { after } = detail.permission;
  const at = (key) =>
    logs[0].find((r) => r.name === "rules" && r.id === key).answers;
  return [answers, at(`1${id.slice(1)}`), at(after[i])].map((a, k) => [
    "observed",
    id,
    k,
    a.allowed,
    a.count,
    a.reason,
  ]);
});
