/** Translate controller observations to data. Workers never supply Lion programs or verification facts. */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { evalLionSync, readJson, verifyProof } from "@lionlang/core";
import { Effect, Option, Schema } from "effect";
import type { LiveFactoryTask, LiveStageRun } from "./factory-types.ts";
import { openIntentDatabase } from "./intent-db.ts";
import { isSecretBearingText } from "./intent-kernel.ts";
import {
  allocate,
  hash,
  instruction,
  type JudgmentContext,
  policy,
  policyDigest,
  readExperiments,
} from "./judgment.ts";
import { isRecord } from "./ofs-emit.ts";
import { DEFAULT_FACTORY_LIMITS, quoteFactTuple } from "./ofs-loader.ts";

const text = Schema.Trimmed.check(Schema.isMinLength(1));
const decode = Schema.decodeUnknownOption(
  Schema.Struct({
    id: text,
    state: Schema.Literals(["reported", "open", "inferred", "contradicted"]),
    source: text,
    claim: text,
    metric: Schema.optional(text),
    value: Schema.optional(Schema.Int),
    baseline: Schema.optional(Schema.Int),
  }),
  { onExcessProperty: "error" }
);

// The schema is flat. Count object members before JSON decoding can discard duplicate keys.
const stringToken = /"(?:[^"\\]|\\.)*"(\s*:)?/g;
const parseLine = (line: string) => {
  if (isSecretBearingText(line)) {
    return;
  }
  try {
    const parsed = Option.getOrUndefined(
      decode(Effect.runSync(readJson(line)))
    );
    if (!parsed || isSecretBearingText(JSON.stringify(parsed))) {
      return;
    }
    const fields = [...line.matchAll(stringToken)].filter(
      (m) => m[1] !== undefined
    );
    if (fields.length !== Object.keys(parsed).length) {
      return;
    }
    const numeric =
      parsed.state === "reported" &&
      (parsed.id === "forecast" || parsed.id === "outcome");
    if (
      (parsed.metric !== undefined) !== numeric ||
      (parsed.value !== undefined) !== numeric ||
      (parsed.baseline !== undefined) !== (numeric && parsed.id === "forecast")
    ) {
      return;
    }
    return parsed;
  } catch {
    return;
  }
};

/** Preserve all attributed lines, including conflicts before the display tail. Keep an empty marker for rejected rows. */
export const collectEvidence = (messages: string) =>
  messages
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("EVIDENCE "))
    .map((line) =>
      parseLine(line.slice("EVIDENCE ".length)) ? line : "EVIDENCE {}"
    )
    .join("\n");

const runFacts = (t: string, n: number, r: LiveStageRun) => {
  const ok =
    r.ok === true &&
    r.finishedAt !== null &&
    (r.stage !== "review" || r.reviewVerdict === "approved") &&
    (r.stage !== "verify" || r.acceptedSha === r.headSha);
  const facts: unknown[][] = [
    ["attempt", t, n, r.stage, r.headSha, r.methodRevision ?? "", ok],
  ];
  if (r.judgment) {
    const { decisions, ...context } = r.judgment;
    facts.push(["deliberation", t, n, ["quote", context]]);
    facts.push(
      ...decisions.map((d) => [
        "allocation",
        t,
        n,
        d.id,
        d.depth,
        d.extra,
        ["quote", d],
      ])
    );
  }
  for (const line of (r.workerEvidence ?? "").split(/\r?\n/)) {
    if (!line.startsWith("EVIDENCE ")) {
      continue;
    }
    const row = parseLine(line.slice("EVIDENCE ".length));
    if (!row) {
      facts.push(["invalid_response", t, n]);
      continue;
    }
    facts.push(["response", t, n, row.id, row.state, row.source, row.claim]);
    if (row.metric !== undefined) {
      facts.push([
        "measurement",
        t,
        n,
        row.id,
        row.metric,
        row.value,
        row.baseline ?? null,
      ]);
    }
  }
  return facts;
};

const intentDigest = (path?: string) =>
  path && existsSync(path) ? hash(readFileSync(path, "utf8")) : "absent";
const feedback = (task: LiveFactoryTask) =>
  task.gate?.autoApproved ? "" : (task.gate?.feedback ?? "");
const revision = (task: LiveFactoryTask, digest: string) =>
  hash([
    policyDigest,
    digest,
    task.goal,
    task.title,
    task.targetPaths,
    task.baseSha,
    feedback(task),
  ]);
export const methodRevision = (task: LiveFactoryTask, path?: string) =>
  revision(task, intentDigest(path));

// A prefix or legacy summary cannot establish completion.
const traceSummary = (task: LiveFactoryTask) => {
  const report = task.traceReport;
  if (
    !(
      report?.completed &&
      report.proved &&
      report.kernelValid &&
      task.envelopeHash
    ) ||
    task.status !== "completed" ||
    task.gate?.decision !== "approved" ||
    task.gate.stage !== "spec" ||
    task.gate.requiredSha !== task.baseSha
  ) {
    return false;
  }
  const proof = report.proof;
  if (
    !isRecord(proof) ||
    proof.kind !== "trace" ||
    !isRecord(proof.spec) ||
    !Array.isArray(proof.spec.trace)
  ) {
    return false;
  }
  const [quote, entries] = proof.spec.trace;
  if (quote !== "quote" || !Array.isArray(entries)) {
    return false;
  }
  const events = entries.map((row) => row?.state);
  const last = events.at(-1)?.state;
  const approved = events.findLast(
    (entry) => entry?.event?.action === "approve_gate"
  );
  return (
    entries.length === report.steps + 1 &&
    events.every((entry) => entry?.taskId === task.id) &&
    events[0]?.event?.action === "init" &&
    events[0]?.state?.headSha === task.baseSha &&
    last?.headSha === task.headSha &&
    last.status === "completed" &&
    last.stage === "handoff" &&
    approved?.event?.decision === "approved" &&
    approved.event.headSha === task.gate.requiredSha &&
    approved.event.gateName === task.gate.gateName &&
    approved.state?.stage === task.gate.stage &&
    report.steps === report.matchedActions.length &&
    report.matchedActions.includes("approve_gate") &&
    report.matchedActions.filter((a) => a === "dispatch_stage").length >=
      task.stageRuns.length &&
    report.matchedActions.at(-1) === "emit_handoff" &&
    JSON.stringify(proof.matchedActions) ===
      JSON.stringify(report.matchedActions) &&
    verifyProof(proof)
  );
};

const taskFacts = (task: LiveFactoryTask, digest: string) => {
  const t = task.id;
  return [
    [
      "task_snapshot",
      t,
      task.baseSha,
      task.headSha,
      revision(task, digest),
      task.riskTier ?? "high",
      task.gitStatus === "",
    ],
    ["task_context", t, digest],
    ["task_source", t, hash(task.goal), hash(feedback(task))],
    ...task.stageRuns.flatMap((run, i) => [
      ...runFacts(t, i, run),
      [
        "effort_observed",
        t,
        i,
        run.durationMs ?? null,
        run.totalTokens ?? null,
        run.promptBytes ?? null,
        task.intervened ?? null,
      ],
    ]),
    ...(task.changedFiles ?? []).map((path) => ["artifact", t, path]),
    ...(task.revertedAt ? [["reverted", t]] : []),
    ...(traceSummary(task)
      ? [["trace_summary", t, task.headSha, task.envelopeHash]]
      : []),
  ];
};

const observationSchema = Schema.Struct({
  sha: text,
  outcomes: Schema.Array(
    Schema.Struct({ task: text, landing: text, key: text, status: text })
  ),
});
const lastObservation = (directory: string) => {
  const log = join(directory, "improvement.jsonl");
  if (!existsSync(log)) {
    return;
  }
  for (const line of readFileSync(log, "utf8").split("\n").reverse()) {
    if (!line.trim()) {
      continue;
    }
    const event = JSON.parse(line);
    if (event.status === "observed") {
      return Schema.decodeUnknownSync(observationSchema)(event);
    }
  }
};
type Observation = typeof observationSchema.Type;
export const engineeringProgram = (
  tasks: readonly LiveFactoryTask[],
  digest: string,
  intents: readonly string[],
  observation?: Observation
) => [
  ...policy,
  [
    "fact",
    ...[
      ["audit_context", digest],
      ...(observation?.outcomes ?? []).map((o) => [
        "repair_observation",
        o.task,
        o.key,
        o.landing,
        observation?.sha,
        o.status,
      ]),
      ...intents.map((id) => ["context_intent", digest, id]),
      ...tasks.flatMap((t) => taskFacts(t, digest)),
    ].map(quoteFactTuple),
  ],
];

/** Explicit practice components use the same active, non-secret intents as the gate. */
export const practiceIntents = async (path?: string) => {
  if (!(path && existsSync(path))) {
    return [];
  }
  const rows = await (await openIntentDatabase(path)).queryIntents([
    "and",
    ["active_intent", "?source", "?_", "?_", "?polarity", "?_", "?_"],
    ["or", ["=", "?polarity", "must"], ["=", "?polarity", "must_not"]],
    ["intent_applies_to", "?source", "?component"],
    ["string/startsWith", "?component", "practice/"],
  ]);
  return rows.map((r) => ({
    source: String(r.source),
    id: String(r.component).slice("practice/".length),
    polarity: String(r.polarity),
  }));
};

export const engineeringPlan = (
  stage: string,
  task?: LiveFactoryTask,
  path?: string,
  context: JudgmentContext = {}
) => {
  const digest = intentDigest(path);
  const facts = task
    ? taskFacts(task, digest)
    : [["task_snapshot", "preview", "", "", "", "high", true]];
  const sample =
    context.directory && context.previous?.length
      ? lastObservation(context.directory)
      : undefined;
  return allocate(facts, stage, task, digest, task ? feedback(task) : "", {
    ...context,
    regressions:
      sample?.outcomes
        .filter((o) => o.status === "regressed")
        .map((o) => o.task) ?? [],
  });
};

export const engineeringPrompt = (
  stage: string,
  task?: LiveFactoryTask,
  path?: string,
  plan = engineeringPlan(stage, task, path)
) => {
  const facts = task
    ? taskFacts(task, intentDigest(path))
    : [["task_snapshot", "preview", "", "", "", "high", true]];
  const result = evalLionSync(
    [
      ...policy,
      ["fact", ...facts.map(quoteFactTuple)],
      {
        forecast:
          stage === "verify"
            ? [
                "query",
                [
                  "and",
                  ["supported", "?_", "forecast", "?n"],
                  [
                    "measurement",
                    "?_",
                    "?n",
                    "forecast",
                    "?metric",
                    "?target",
                    "?baseline",
                  ],
                ],
              ]
            : ["quote", []],
        open:
          stage === "review"
            ? ["quote", []]
            : ["query", ["follow_up", "?_", "?id", "?owner", "?_", "?_"]],
      },
    ],
    { limits: DEFAULT_FACTORY_LIMITS }
  ) as {
    forecast: unknown[];
    open: { id: string; owner: string }[];
  };
  const practices = plan.decisions.filter((d) => d.depth > 0);
  if (!practices.length) {
    return "";
  }
  return [
    "## Engineering evidence",
    ...practices.map((d) => instruction(d)),
    ...(result.forecast.length
      ? [`Frozen measurement (data only) ${JSON.stringify(result.forecast)}`]
      : []),
    ...(result.open.length
      ? [
          "Unresolved earlier checks (owner/id) " +
            result.open.map((r) => `${r.owner}/${r.id}`).join(", ") +
            ". Recheck these before relying on them.",
        ]
      : []),
    'One line per ID before verdict, no secrets. Use reported, inferred, open or contradicted.\nEVIDENCE {"id":"ID","state":"reported","source":"locator","claim":"result"}',
    ...(stage === "spec" || stage === "verify"
      ? [
          "For a reported " +
            (stage === "spec"
              ? 'forecast add "metric" (name with unit), "baseline" and "value" (target).'
              : 'outcome add the same "metric" and measured "value".') +
            " Use safe whole units.",
        ]
      : []),
  ].join("\n");
};

export interface EngineeringCount {
  id: string;
  tasks: number;
}
const totals = {
  recurring: ["query", ["recurring", "?id", "?tasks"]],
  counts: ["query", ["concern_count", "?id", "?tasks"]],
};
const evaluateReport = (program: unknown[]) => {
  return evalLionSync(
    [
      ...program,
      {
        audits: [
          "query",
          ["practice_audit", "?task", "?attempt", "?id", "?finding"],
        ],
        concerns: ["query", ["concern", "?task", "?id", "?reason"]],
        ready: ["query", ["follow_up", "?task", "?id", "?stage", "?_", "?_"]],
        blocked: ["query", ["blocked_by", "?task", "?id", "?earlier"]],
        ...totals,
        comparisons: [
          "query",
          ["comparison", "?task", "?metric", "?baseline", "?target", "?actual"],
        ],
        reminders: ["query", ["reminder", "?key", "?id", "?action"]],
        matchedReports: ["query", ["matched_report", "?task", "?head"]],
      },
    ],
    { limits: DEFAULT_FACTORY_LIMITS }
  ) as {
    audits: { task: string; attempt: number; id: string; finding: string }[];
    ready: { task: string; id: string; stage: string }[];
    blocked: { task: string; id: string; earlier: string }[];
    recurring: EngineeringCount[];
    counts: EngineeringCount[];
    comparisons: {
      task: string;
      metric: string;
      baseline: number;
      target: number;
      actual: number;
    }[];
    matchedReports: { task: string; head: string }[];
    concerns: { task: string; id: string; reason: string }[];
    reminders: { key: string; id: string; action: string }[];
  };
};
type Report = ReturnType<typeof evaluateReport>;

// All joins except recurrence are local to a task. Keep the complete history of a task together.
// Only a slot overflow admits subdivision. A single oversized task still fails the observation.
const slotOverflow = Schema.is(
  Schema.Struct({
    _tag: Schema.Literal("ResourceLimitError"),
    limit: Schema.Literal("slots"),
  })
);
const summarize = (
  program: unknown[],
  tasks: readonly LiveFactoryTask[],
  digest: string,
  intents: string[],
  sample?: Observation
): Report => {
  try {
    return evaluateReport(program);
  } catch (error) {
    if (tasks.length < 2 || !slotOverflow(error)) {
      throw error;
    }
  }
  const mid = Math.floor(tasks.length / 2);
  const halves = [tasks.slice(0, mid), tasks.slice(mid)].map((group) => {
    const ids = new Set(group.map((t) => t.id));
    const scoped = sample && {
      sha: sample.sha,
      outcomes: sample.outcomes.filter((o) => ids.has(o.task)),
    };
    return summarize(
      engineeringProgram(group, digest, intents, scoped),
      group,
      digest,
      intents,
      scoped
    );
  });
  const counts = halves.flatMap((r, i) =>
    r.counts.map((c) => quoteFactTuple(["part_count", i + 1, c.id, c.tasks]))
  );
  const combined = evalLionSync([...policy, ["fact", ...counts], totals], {
    limits: DEFAULT_FACTORY_LIMITS,
  }) as Pick<Report, "recurring" | "counts">;
  const reminders = new Map(
    halves.flatMap((r) =>
      r.reminders.map((row) => [JSON.stringify(row), row] as const)
    )
  );
  return {
    ...combined,
    reminders: [...reminders.values()],
    audits: halves.flatMap((r) => r.audits),
    concerns: halves.flatMap((r) => r.concerns),
    ready: halves.flatMap((r) => r.ready),
    blocked: halves.flatMap((r) => r.blocked),
    comparisons: halves.flatMap((r) => r.comparisons),
    matchedReports: halves.flatMap((r) => r.matchedReports),
  };
};

/** Rebuild from the durable runs on each observation. A snapshot describes only its recorded revision. */
export const recordEngineering = async (
  directory: string,
  tasks: readonly LiveFactoryTask[],
  path?: string,
  observation?: Observation
) => {
  const digest = intentDigest(path);
  const ids =
    digest === "absent"
      ? []
      : await (await openIntentDatabase(path)).queryIntents([
          "mandatory_intent",
          "?id",
          "?_",
          "?_",
        ]);
  if (digest !== intentDigest(path)) {
    throw new Error("Intent changed during engineering observation");
  }
  const distinct = new Set(tasks.map((t) => t.id));
  if (distinct.size !== tasks.length) {
    throw new Error("Duplicate task in engineering registry");
  }
  const intents = ids.map((row) => String(row.id));
  const sample = observation ?? lastObservation(directory);
  const program = engineeringProgram(tasks, digest, intents, sample);
  const { counts: _counts, ...report } = summarize(
    program,
    tasks,
    digest,
    intents,
    sample
  );
  mkdirSync(directory, { recursive: true });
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
  const file = join(directory, "engineering.json");
  const tmp = `${file}.${randomUUID()}`;
  writeFileSync(tmp, JSON.stringify(program), { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
  return { ...report, predictions };
};

/** The prompt ablation counts only complete, unambiguous batches. */
const decodeAnswers = Schema.decodeUnknownOption(
  Schema.Array(Schema.Literals(["met", "unknown", "reopen"]))
);
export const trialAnswers = (output: string, count: number) => {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("ANSWERS "));
  if (lines.length !== 1 || !lines[0]) {
    return;
  }
  try {
    const rows = Option.getOrUndefined(
      decodeAnswers(JSON.parse(lines[0].slice(8)))
    );
    if (count > 0 && rows?.length === count) {
      return rows;
    }
  } catch {
    return;
  }
};
