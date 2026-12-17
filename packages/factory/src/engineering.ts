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
import { applicationFacts } from "./application.ts";
import {
  lastObservation,
  type Observation,
  parseEvidenceLine,
} from "./engineering-parse.ts";
import type { LiveFactoryTask, LiveStageRun } from "./factory-types.ts";
import { openIntentDatabase } from "./intent-db.ts";
import {
  allocate,
  hash,
  instruction,
  type JudgmentContext,
  policy,
  policyDigest,
  predictionChecks,
} from "./judgment.ts";
import { verifyTraceProof } from "./lion-journal.ts";
import { loadFactoryDb, queryDb, quoteFactExpr } from "./lion-runtime.ts";
import { isRecord } from "./ofs-emit.ts";
import { DEFAULT_FACTORY_LIMITS } from "./ofs-loader.ts";
import { promptProjection } from "./project.ts";

export { collectEvidence, trialAnswers } from "./engineering-parse.ts";

const runFacts = (t: string, n: number, r: LiveStageRun) => {
  const ok =
    r.ok === true &&
    r.finishedAt !== null &&
    (r.stage !== "review" || r.reviewVerdict === "approved") &&
    (r.stage !== "verify" || r.acceptedSha === r.headSha);
  const facts: unknown[][] = [
    ["attempt", t, n, r.stage, r.headSha, r.methodRevision ?? "", ok],
  ];
  facts.push(...applicationFacts(t, n, r));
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
    const row = parseEvidenceLine(line.slice("EVIDENCE ".length));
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
  path && existsSync(path)
    ? hash(promptProjection(readFileSync(path, "utf8")))
    : "absent";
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
    verifyTraceProof(proof)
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

export const engineeringProgram = (
  tasks: readonly LiveFactoryTask[],
  digest: string,
  intents: readonly string[],
  observation?: Observation
) => [
  ...policy,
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
  ].map(quoteFactExpr),
];

/** Explicit practice components use the same active, non-secret intents as the gate. */
export const practiceIntents = async (path?: string) => {
  if (!(path && existsSync(path))) {
    return [];
  }
  const rows = await (await openIntentDatabase(path)).queryIntents([
    "and",
    ["active_intent", "?source", "?_", "?_", "?polarity", "?_", "?_"],
    ["intent_applies_to", "?source", "?component"],
    [
      "when",
      [
        "if",
        ["=", "?polarity", ["quote", "must"]],
        true,
        ["=", "?polarity", ["quote", "must_not"]],
      ],
    ],
    ["when", ["str/starts-with?", "?component", ["quote", "practice/"]]],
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
  const db = loadFactoryDb([...policy, ...facts.map(quoteFactExpr)], {
    limits: DEFAULT_FACTORY_LIMITS,
  });
  const result = {
    forecast:
      stage === "verify"
        ? queryDb(db, [
            "and",
            ["supported", "?_", ["quote", "forecast"], "?n"],
            [
              "measurement",
              "?_",
              "?n",
              ["quote", "forecast"],
              "?metric",
              "?target",
              "?baseline",
            ],
          ])
        : [],
    open:
      stage === "review"
        ? []
        : (queryDb(db, ["follow_up", "?_", "?id", "?owner", "?_", "?_"]) as {
            id: string;
            owner: string;
          }[]),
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
const evaluateReport = (program: unknown[]) => {
  const db = loadFactoryDb(program, { limits: DEFAULT_FACTORY_LIMITS });
  return {
    audits: queryDb(db, [
      "practice_audit",
      "?task",
      "?attempt",
      "?id",
      "?finding",
    ]) as { task: string; attempt: number; id: string; finding: string }[],
    concerns: queryDb(db, ["concern", "?task", "?id", "?reason"]) as {
      task: string;
      id: string;
      reason: string;
    }[],
    ready: queryDb(db, ["follow_up", "?task", "?id", "?stage", "?_", "?_"]) as {
      task: string;
      id: string;
      stage: string;
    }[],
    blocked: queryDb(db, ["blocked_by", "?task", "?id", "?earlier"]) as {
      task: string;
      id: string;
      earlier: string;
    }[],
    recurring: queryDb(db, [
      "recurring",
      "?id",
      "?tasks",
    ]) as unknown as EngineeringCount[],
    counts: queryDb(db, [
      "concern_count",
      "?id",
      "?tasks",
    ]) as unknown as EngineeringCount[],
    comparisons: queryDb(db, [
      "comparison",
      "?task",
      "?metric",
      "?baseline",
      "?target",
      "?actual",
    ]) as {
      task: string;
      metric: string;
      baseline: number;
      target: number;
      actual: number;
    }[],
    reminders: queryDb(db, ["reminder", "?key", "?id", "?action"]) as {
      key: string;
      id: string;
      action: string;
    }[],
    matchedReports: queryDb(db, ["matched_report", "?task", "?head"]) as {
      task: string;
      head: string;
    }[],
  };
};
type Report = ReturnType<typeof evaluateReport>;

// All joins except recurrence are local to a task. Keep the complete history of a task together.
// Only a slot overflow admits subdivision. A single oversized task still fails the observation.
const slotOverflow = (err: unknown): boolean =>
  isRecord(err) && err._tag === "ResourceLimitError" && err.limit === "slots";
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
    r.counts.map((c) => quoteFactExpr(["part_count", i + 1, c.id, c.tasks]))
  );
  const combinedDb = loadFactoryDb([...policy, ...counts], {
    limits: DEFAULT_FACTORY_LIMITS,
  });
  const combined = {
    recurring: queryDb(combinedDb, [
      "recurring",
      "?id",
      "?tasks",
    ]) as unknown as EngineeringCount[],
    counts: queryDb(combinedDb, [
      "concern_count",
      "?id",
      "?tasks",
    ]) as unknown as EngineeringCount[],
  };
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
  const predictions = predictionChecks(directory, program);
  const file = join(directory, "engineering.json");
  const tmp = `${file}.${randomUUID()}`;
  writeFileSync(tmp, JSON.stringify(program), { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
  return { ...report, predictions };
};
