import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const folder = ".lion/proofs/derivations";
export const read = (path) => readFileSync(path, "utf8");
export const local = (name) => read(`${folder}/${name}`);
export const hash = (data) => createHash("sha256").update(data).digest("hex");
export const runs = [
  ["protocol", "check", "transcript"],
  ["controls", "controls", "controls"],
  ["guards", "guards", "guards"],
  ["context", "context", "context"],
  ["defer", "defer", "defer"],
].map(([name, script, file]) => ({
  name,
  script,
  log: `${file}.jsonl`,
  protocol: JSON.parse(local(`${name}.json`)),
  readings: local(`${file}.jsonl`).trimEnd().split("\n").map(JSON.parse),
}));
const [
  [, t],
  [c],
  [, { totals: g, rivals }],
  [w, source, ...matrix],
  [d, retest],
] = runs.map((r) => r.readings);
const [show, hide] = [true, false].map((flag) =>
  matrix.find((row) => row.from === (flag ? 8 : 0) && row.to === (flag ? 0 : 8))
);
const [i] = source.proofs.flatMap((p, j) =>
  p.facts.length === 1 && p.facts[0][2] === "C" ? [j] : []
);
export const observations = [
  [
    `The shared evaluation matched Lion in ${t.worlds} states and ${t.directedEdits} edits. Of ${t.restored} checks of old proofs after an edit, ${t.switched} failed with the conclusion still true.`,
    {
      applications: t.applications,
      retained: t.retained,
      rows: t.rows,
      positive: t.positive,
      kept: t.valid,
      lost: t.lost,
      switched: t.switched,
    },
  ],
  [
    "After the facts were restored the old proof was accepted and the old plan was rejected. A rule that gave no rows changed the reason for an absent row.",
    {
      proof: c.restoredProofAccepted,
      plan: c.restoredPlanAccepted,
      absent: c.inactiveRuleChangesAbsence,
    },
  ],
  [
    `The conditions for ${g.proofs} proofs matched ${g.checks} live checks. Using the facts alone accepted ${rivals.leaf.falseAccept} cases that failed replay. Testing only the last rule accepted ${rivals.root.falseAccept}.`,
    {
      conditions: g.requiresAbsence,
      joint: g.joint,
      errors: runs[2].readings[0].guardErrors,
    },
  ],
  [
    `Of ${w.comparisons} checks inside assuming, ${w.wrongAccept} accepted a proof the changed database rejected and ${w.wrongReject} rejected a proof it accepted.`,
    { origin: w.matchesOrigin, changed: w.deferredErrors },
  ],
  [
    `Waiting for the database changed the number of errors from ${d.baselineDisagreements} to ${d.fixedDisagreements} in ${retest.direct} checks. The ${retest.nested} nested checks had ${d.nestedDisagreements} errors.`,
    {
      top: retest.top,
      wrongClaim: d.badClaimAccepted,
      invalid: d.badProofAccepted,
    },
  ],
];
const inputPaths = [
  "packages/examples/engineering-dev-graph.json",
  "docs-model/pages/reference/logic-forms.json",
  ...[
    "compile",
    "terms",
    "model",
    "database",
    "proof",
    "proof-replay",
    "weights",
    "explain",
  ].map((n) => `packages/core/src/logic/${n}.ts`),
  ...[
    "modules/proof",
    "modules/db",
    "evaluation/asking",
    "evaluation/special-forms/function",
    "evaluation/special-forms/logic",
  ].map((n) => `packages/core/src/${n}.ts`),
  ...[
    "cases.mjs",
    "interpret.mjs",
    "fold.lion.json",
    "sealed.json",
    "transcript.jsonl",
  ].map((n) => `.lion/proofs/interpretations/${n}`),
  ...[
    ...runs.flatMap((r) => [`${r.name}.json`, `${r.script}.mjs`, r.log]),
    "capture.mjs",
    "derive.mjs",
    "boundary.mjs",
    "accepts.lion.json",
    "select.lion.json",
    "example.lion.json",
    "evidence.mjs",
  ].map((n) => `${folder}/${n}`),
];
export const basis = [
  "recorded",
  runs[0].protocol.revision,
  `${folder}/context.jsonl`,
  hash(local("context.jsonl")),
  hash(JSON.stringify(inputPaths.map((p) => [p, hash(read(p))]))),
];
export const cases = [show, hide].map(({ from, to, pairs }) => [
  "compared",
  from,
  to,
  source.readings[i][from],
  source.readings[i][to],
  ...pairs[i],
]);
