/** Controller inputs to the Lion planner. Never evaluate a saved program or worker-supplied text. */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AcpSettings } from "./acp-client.ts";
import type { LiveFactoryTask } from "./factory-types.ts";
import {
  evalLionSync,
  loadFactoryDb,
  queryDb,
  quoteFactExpr,
} from "./lion-runtime.ts";
import { DEFAULT_FACTORY_LIMITS } from "./ofs-loader.ts";
import { requireCondition, strict } from "./plan-world.ts";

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

const DIGEST_RE = /^[0-9a-f]{64}$/;
const SHA_RE = /^[0-9a-f]{40}$/;

export interface ExperimentArm {
  readonly bytes: number;
  readonly candidate: string;
  readonly completed: boolean;
  readonly ms: number;
  readonly passed: boolean;
  readonly prompt: string;
  readonly tokens: number | null;
}

export interface Experiment {
  readonly base: string;
  readonly basis: {
    readonly controller: string;
    readonly feedback: string;
    readonly intent: string;
    readonly model: string | null;
    readonly policy: string;
    readonly provider?: "antigravity" | "codex";
    readonly reasoningLevel?: string;
    readonly stage: string;
  };
  readonly control: ExperimentArm;
  readonly epoch: string;
  readonly features: readonly string[];
  readonly first: "control" | "method";
  readonly id: string;
  readonly mandatory: boolean;
  readonly method: ExperimentArm;
  readonly predicted: boolean;
  readonly split: "train" | "holdout";
  readonly subject: string;
  readonly test: string;
}

const reqNatural = (v: unknown, label: string): number => {
  requireCondition(
    typeof v === "number" && Number.isSafeInteger(v) && v > 0,
    `Invalid ${label}`
  );
  return v;
};

const reqDigest = (v: unknown, label: string): string => {
  requireCondition(
    typeof v === "string" && DIGEST_RE.test(v),
    `Invalid ${label}`
  );
  return v;
};

const reqSha = (v: unknown, label: string): string => {
  requireCondition(typeof v === "string" && SHA_RE.test(v), `Invalid ${label}`);
  return v;
};

const reqStr = (v: unknown, label: string): string => {
  requireCondition(typeof v === "string", `Invalid ${label}`);
  return v;
};

const reqBool = (v: unknown, label: string): boolean => {
  requireCondition(typeof v === "boolean", `Invalid ${label}`);
  return v;
};

const decodeArm = (raw: unknown, label: string): ExperimentArm => {
  strict(raw, [
    "candidate",
    "prompt",
    "passed",
    "completed",
    "tokens",
    "ms",
    "bytes",
  ]);
  const r = raw as Record<string, unknown>;
  const tokens =
    r.tokens === null ? null : reqNatural(r.tokens, `${label}.tokens`);
  return {
    bytes: reqNatural(r.bytes, `${label}.bytes`),
    candidate: reqSha(r.candidate, `${label}.candidate`),
    completed: reqBool(r.completed, `${label}.completed`),
    ms: reqNatural(r.ms, `${label}.ms`),
    passed: reqBool(r.passed, `${label}.passed`),
    prompt: reqDigest(r.prompt, `${label}.prompt`),
    tokens,
  };
};

const BASIS_ALLOWED = new Set([
  "policy",
  "intent",
  "stage",
  "model",
  "provider",
  "reasoningLevel",
  "controller",
  "feedback",
]);

const decodeBasis = (raw: unknown): Experiment["basis"] => {
  requireCondition(
    typeof raw === "object" && raw !== null && !Array.isArray(raw),
    "Invalid basis"
  );
  const r = raw as Record<string, unknown>;
  for (const k of Object.keys(r)) {
    requireCondition(BASIS_ALLOWED.has(k), `Unexpected basis key ${k}`);
  }
  requireCondition(
    r.model === null || typeof r.model === "string",
    "Invalid basis.model"
  );
  if (r.provider !== undefined) {
    requireCondition(
      r.provider === "antigravity" || r.provider === "codex",
      "Invalid basis.provider"
    );
  }
  if (r.reasoningLevel !== undefined) {
    requireCondition(
      typeof r.reasoningLevel === "string",
      "Invalid basis.reasoningLevel"
    );
  }
  return {
    policy: reqDigest(r.policy, "basis.policy"),
    intent: reqStr(r.intent, "basis.intent"),
    stage: reqStr(r.stage, "basis.stage"),
    model: r.model as string | null,
    ...(r.provider === undefined
      ? {}
      : { provider: r.provider as "antigravity" | "codex" }),
    ...(r.reasoningLevel === undefined
      ? {}
      : { reasoningLevel: r.reasoningLevel as string }),
    controller: reqStr(r.controller, "basis.controller"),
    feedback: reqDigest(r.feedback, "basis.feedback"),
  };
};

const parse = (raw: unknown): Experiment => {
  strict(raw, [
    "epoch",
    "basis",
    "subject",
    "test",
    "id",
    "features",
    "mandatory",
    "predicted",
    "base",
    "split",
    "first",
    "control",
    "method",
  ]);
  const r = raw as Record<string, unknown>;
  requireCondition(
    Array.isArray(r.features) && r.features.every((f) => typeof f === "string"),
    "Invalid features"
  );
  requireCondition(
    r.split === "train" || r.split === "holdout",
    "Invalid split"
  );
  requireCondition(
    r.first === "control" || r.first === "method",
    "Invalid first"
  );
  return {
    base: reqSha(r.base, "base"),
    basis: decodeBasis(r.basis),
    control: decodeArm(r.control, "control"),
    epoch: reqDigest(r.epoch, "epoch"),
    features: r.features as string[],
    first: r.first,
    id: reqStr(r.id, "id"),
    mandatory: reqBool(r.mandatory, "mandatory"),
    method: decodeArm(r.method, "method"),
    predicted: reqBool(r.predicted, "predicted"),
    split: r.split,
    subject: reqDigest(r.subject, "subject"),
    test: reqDigest(r.test, "test"),
  };
};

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
      ...[...facts, ...sources].map(quoteFactExpr),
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
    const rows = experiments.map((pair) => [
      "fact",
      "experiment",
      ["quote", hash(pair)],
      ["quote", pair],
    ]);
    program.push(...rows);
    const db = loadFactoryDb([...policy, ...rows], {
      limits: DEFAULT_FACTORY_LIMITS,
    });
    const result = queryDb(db, [
      "prediction_check",
      "?digest",
      "?id",
      "?split",
      "?effect",
      "?verdict",
    ]) as typeof predictions;
    predictions.push(...result);
  }
  return predictions;
};
