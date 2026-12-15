import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { authority } from "./authority.mjs";
export const folder = ".lion/proofs/actions";
export const read = (p) => readFileSync(p, "utf8");
export const local = (name) => read(`${folder}/${name}`);
export const sha = (s) => createHash("sha256").update(s).digest("hex");
const log = (file) =>
  local(`${file}.jsonl`).trimEnd().split("\n").map(JSON.parse);
export const check = log("check"),
  controls = log("controls"),
  composition = log("composition"),
  bench = log("bench");
export const ids = [
  "result",
  "permissions",
  "workflows",
  "weak",
  "cost",
  "guard",
  "closure",
  "composition",
  "next",
];
export const runs = [
  "protocol",
  "permissions",
  "workflows",
  "weak",
  "cost",
  "guard",
  "closure",
  "composition",
].map((name, i) => {
  const [log, metrics] =
    i < 4
      ? ["check", check]
      : i === 4
        ? ["bench", bench]
        : i < 7
          ? ["controls", controls]
          : ["composition", composition];
  return {
    name,
    log,
    protocol: JSON.parse(local(`${name}.json`)),
    actual: metrics[0][name],
  };
});
export const contradictions = runs.flatMap(({ name, protocol, actual }) =>
  Object.entries(protocol.predictions).flatMap(([metric, predicted]) =>
    predicted === actual[metric]
      ? []
      : [{ name, metric, predicted, actual: actual[metric] }]
  )
);
export const revision = runs[0].protocol.revision;
const [, t, examples] = check;
const machines = check.filter((r) => r.depths);
const [all, revoke, report, guard, deploy, , , , handoff] = machines;
const [, witness, { views }, permission, ...workflows] = composition;
const roles = workflows.at(-1);
const closure = controls.filter((row) => row.stable);
const costs = bench[0].result;
export const observations = [
  [
    `Across ${machines.length} interfaces the Lion rules and two independent checks agreed on ${t.pairs} pairs. Of these, ${t.indistinguishable} had no difference under any sequence of requests.`,
    {
      states: t.states,
      requests: t.edges,
      traces: t.nativeTraces,
      equal: t.indistinguishable,
    },
  ],
  [
    `The same 64 inputs gave ${all.classes} groups with all changes and ${revoke.classes} with removal alone. Reporting whether the removal changed anything gave ${report.classes} groups.`,
    { answers: all.current, guard: guard.classes, refused: guard.refusals },
  ],
  [
    `The deployment example gave ${deploy.classes} groups for ${deploy.states} states. The approval example with two roles gave ${handoff.classes} groups for ${handoff.states} states.`,
    {
      deployment: deploy.refusals,
      roles: handoff.refusals,
      depth: handoff.sizes.length - 1,
    },
  ],
  [
    `Checking only requests allowed on both sides missed ${t.commonMisses} differences. Ignoring the response missed ${t.silentMisses}.`,
    {
      failure: check[0].weak.nonTransitiveInFixtures,
      control: check[0].weak.nonTransitiveControl,
    },
  ],
  [
    `For removal alone the table went from ${costs[1].entries} entries to ${costs[1].reducedEntries}. The smaller table did not always take less time.`,
    {
      before: costs[1].bytes,
      after: costs[1].reducedBytes,
      samples: bench[0].rounds,
    },
  ],
  [
    `A condition on one request changed the number of groups from ${controls[0].guard.openClasses} to ${controls[0].guard.guardedClasses}. Even when the response was hidden a later query could show the difference.`,
    {
      visible: guard.classes,
      hidden: controls[0].guard.silentGuardClasses,
      probe: controls[0].guard.silentProbeClasses,
    },
  ],
  [
    `The second check accepted keeping every state separate in all ${closure.length} tests even though ${closure.filter((c) => c.excess).length} allowed a reduction.`,
    {
      partial: closure.filter((c) => c.partial).length,
      empty: closure.filter((c) => c.empty).length,
    },
  ],
  [
    `Checking two sets of requests separately lost differences in ${permission.failures} of ${permission.splits} ways to split the permission requests and ${roles.failures} of ${roles.splits} in the approval example with two roles.`,
    {
      questions: views.length,
      errors: composition[0].composition.observerIntersectionErrors,
      remaining: composition[0].composition.refinementErrors,
    },
  ],
];
export const detail = {
  counts: t,
  machines: machines.map(
    ({
      name,
      states,
      actions,
      sizes,
      withReplies,
      refusals,
      indistinguishable,
      depths,
    }) => ({
      name,
      states,
      actions,
      sizes,
      withReplies,
      refusals,
      indistinguishable,
      depths,
    })
  ),
  comparison: examples.handoff,
  guard: controls[1],
  witness,
  alternation: [permission, ...workflows],
  costs,
};
const core = "packages/core/src";
const paths = [
  "bun.lock",
  "packages/examples/bisimulation-cofix.json",
  "packages/factory/src/lion/deployment.json",
  "packages/factory/src/lion/plan-model.json",
  ".lion/proofs/conditions/example.lion.json",
  ".lion/proofs/conditions/transcript.jsonl",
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
  `${folder}/composition.jsonl`,
  sha(local("composition.jsonl")),
  sha(JSON.stringify(paths.map((p) => [p, sha(read(p))]))),
];
const workflow = authority().find((m) => m.name === roles.name);
const { left, right, starts, word } = roles.example;
export const pair = starts;
export const requests = word;
export const facts = [
  ...["left", "right", "joint"].map((s) => ["scope", s]),
  ...[
    ["left", left],
    ["right", right],
    ["joint", workflow.actions],
  ].flatMap(([scope, actions]) =>
    actions.map((action) => ["offers", scope, action])
  ),
  ...workflow.states.flatMap((s) => [
    ["shows", s.id, ["quote", s.view]],
    ...s.edges.map((edge, i) => [
      "step",
      s.id,
      workflow.actions[i],
      edge.out,
      workflow.states[edge.to].id,
    ]),
  ]),
];
