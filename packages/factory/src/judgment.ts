/** Controller inputs to the Lion planner. Never evaluate a saved program or worker-supplied text. */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import type { AcpSettings } from "./acp-client.ts";
import type { LiveFactoryTask } from "./factory-types.ts";
import { DEFAULT_FACTORY_LIMITS, quoteFactTuple } from "./ofs-loader.ts";

const program = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, "lion", `${name}.json`), "utf8")
  ) as unknown[];
export const policy = program("engineering");
const rules = program("judgment");
const planner = program("judgment-plan");
export const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const policyDigest = hash([policy, rules, planner]);

interface Portfolio {
  cost: number;
  ids: string[];
  net: number;
}
export interface Decision {
  action: string;
  attention: number;
  benefit: number;
  calibration: {
    pairs: number;
    totalTokenDelta: number;
    totalMsDelta: number;
    netPasses: number;
  } | null;
  check: string;
  compute: number;
  cost: number;
  counterfactual: Portfolio | null;
  depth: number;
  extra: boolean;
  features: string[];
  id: string;
  inputs: string;
  mandatory: boolean;
  metric: string;
  mitigation: string;
  opportunity: number;
  prerequisites: string[];
  prior: number;
  reasons: string[];
  requiredBy: string[];
  state: string;
  target: string;
  trap: string;
}
type Route = Pick<AcpSettings, "provider" | "reasoningLevel">;
export interface Judgment {
  basis: Route & {
    policy: string;
    intent: string;
    stage: string;
    model: string | null;
    controller: string;
    feedback: string;
  };
  best: Portfolio;
  budget: number;
  decisions: Decision[];
  directives: { source: string; id: string; polarity: string }[];
  epoch: string;
  errors: string[];
  evidence: string[];
  history: { task: string; source: string }[];
  inputs: string;
  options: number;
  signals: { feature: string; source: string }[];
  valid: boolean;
}

const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const natural = Schema.Int.check(Schema.isGreaterThan(0));
const arm = Schema.Struct({
  candidate: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/)),
  prompt: digest,
  passed: Schema.Boolean,
  completed: Schema.Boolean,
  tokens: Schema.NullOr(natural),
  ms: natural,
  bytes: natural,
});
const experiment = Schema.Struct({
  epoch: digest,
  basis: Schema.Struct({
    policy: digest,
    intent: Schema.String,
    stage: Schema.String,
    model: Schema.NullOr(Schema.String),
    provider: Schema.optionalKey(Schema.Literals(["antigravity", "codex"])),
    reasoningLevel: Schema.optionalKey(Schema.String),
    controller: Schema.String,
    feedback: digest,
  }),
  subject: digest,
  test: digest,
  id: Schema.String,
  features: Schema.Array(Schema.String),
  mandatory: Schema.Boolean,
  predicted: Schema.Boolean,
  base: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/)),
  split: Schema.Literals(["train", "holdout"]),
  first: Schema.Literals(["control", "method"]),
  control: arm,
  method: arm,
});
export type Experiment = typeof experiment.Type;
const parse = Schema.decodeUnknownSync(experiment, {
  onExcessProperty: "error",
});
const decode = (raw: unknown) => {
  const row = parse(raw);
  if (row.epoch !== hash(row.basis)) {
    throw new Error("Mismatched experiment context");
  }
  return row;
};
const log = (directory: string) => join(directory, "judgment.jsonl");
export const readExperiments = (directory: string) => {
  const file = log(directory);
  return existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => decode(JSON.parse(line)))
    : [];
};
export const recordExperiment = (directory: string, pair: Experiment) => {
  mkdirSync(directory, { recursive: true });
  appendFileSync(log(directory), `${JSON.stringify(decode(pair))}\n`, {
    mode: 0o600,
  });
};

export interface JudgmentContext extends Route {
  directives?: Judgment["directives"];
  directory?: string;
  model?: string;
  pressure?: boolean;
  previous?: readonly LiveFactoryTask[];
  regressions?: readonly string[];
}

const scopes = (t: LiveFactoryTask) => [
  ...(t.findingKey && t.detectorDigest
    ? [["detector", hash([t.findingKey, t.detectorDigest])]]
    : []),
  ...[...new Set([...(t.changedFiles ?? []), ...(t.targetPaths ?? [])])].map(
    (path) => ["path", hash(path)]
  ),
];
const trialFacts = (directory: string, epoch: string) =>
  readExperiments(directory)
    .filter((p) => p.epoch === epoch)
    .map((p) => ["experiment", hash(p), ["quote", p]]);

export const allocate = (
  facts: unknown[][],
  stage: string,
  task: LiveFactoryTask | undefined,
  intent: string,
  feedback: string,
  context: JudgmentContext
): Judgment => {
  const {
    directory,
    model,
    pressure = false,
    previous = [],
    regressions = [],
  } = context;
  const basis = {
    policy: policyDigest,
    intent,
    stage,
    model: model ?? null,
    ...(model ? { provider: context.provider ?? "antigravity" } : {}),
    ...(context.reasoningLevel
      ? { reasoningLevel: context.reasoningLevel }
      : {}),
    controller: task?.baseSha ?? "",
    feedback: hash(feedback),
  };
  const epoch = hash(basis);
  const added =
    task?.gitDiff
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
      .map((line) => line.slice(1))
      .join("\n") ?? "";
  const sources = [
    ...(context.directives ?? []).map((d) => [
      "directive",
      d.source,
      d.id,
      d.polarity,
    ]),
    ["scope", task?.id ?? "preview", stage, pressure],
    ["material", "goal", task?.goal ?? ""],
    ["material", "title", task?.title ?? ""],
    ["material", "feedback", feedback],
    ["material", "added code", added],
    ...[...(task?.targetPaths ?? []), ...(task?.changedFiles ?? [])].map(
      (path) => ["material", "path", path]
    ),
    ...(task ? scopes(task).map((key) => ["scope_key", ...key]) : []),
    ...previous
      .filter(
        (t) =>
          t.id !== task?.id &&
          (t.revertedAt ||
            t.status === "failed" ||
            regressions.includes(t.id) ||
            t.stageRuns.some(
              (r) => r.ok === false && r.faultKind !== "harness"
            ))
      )
      .flatMap((t) => scopes(t).map((key) => ["past_failure", t.id, ...key])),
    ...(directory && model ? trialFacts(directory, epoch) : []),
  ];
  const result = evalLionSync(
    [
      ...policy,
      ...rules.slice(1),
      ["fact", ...[...facts, ...sources].map(quoteFactTuple)],
      ...planner.slice(1),
    ],
    { limits: DEFAULT_FACTORY_LIMITS }
  ) as Judgment;
  if (!result.valid || result.errors.length) {
    throw new Error(
      `Unverified practice allocation ${JSON.stringify(result.errors)}`
    );
  }
  return { ...result, epoch, basis, inputs: hash([facts, sources]) };
};

export const instruction = (d: Decision) => {
  const focus = d.features.length
    ? d.features.join(", ")
    : "independent comparison";
  return (
    `- ${d.id} — ${d.action}` +
    (d.extra
      ? ` Focus on ${focus}. ${d.check} Stop at this target or report the gap. ${d.target} ${d.mitigation}`
      : "")
  );
};

export const predictionChecks = (directory: string, program: unknown[]) => {
  const experiments = readExperiments(directory);
  const predictions: {
    digest: string;
    id: string;
    split: string;
    effect: string;
    verdict: string;
  }[] = [];
  if (experiments.length) {
    const rows = [
      "fact",
      ...experiments.map((pair) => ["experiment", hash(pair), ["quote", pair]]),
    ];
    program.push(rows);
    const result = evalLionSync(
      [
        ...policy,
        rows,
        [
          "query",
          [
            "prediction_check",
            "?digest",
            "?id",
            "?split",
            "?effect",
            "?verdict",
          ],
        ],
      ],
      { limits: DEFAULT_FACTORY_LIMITS }
    ) as typeof predictions;
    predictions.push(...result);
  }
  return predictions;
};
