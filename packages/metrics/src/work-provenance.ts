import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { Effect } from "effect";
import {
  isCompleteTaskProvenance,
  shouldBackfillQueueTaskProvenance,
  shouldBackfillTaskProvenance,
} from "./ops-autonomy-kernel.ts";
import { qStr, queryRows } from "./work-queue-hitl.ts";

export interface WorkTaskProvenanceInput {
  readonly enqueuedBy: string;
  readonly goalId?: string | undefined;
  readonly originKind: WorkTaskOriginKind;
  readonly originRef: string;
  readonly rationale: string;
  readonly recordedMs?: number | undefined;
}

export interface WorkTaskProvenanceRow {
  readonly enqueuedBy: string;
  readonly goalId: string;
  readonly originKind: WorkTaskOriginKind;
  readonly originRef: string;
  readonly rationale: string;
  readonly recordedMs: number;
  readonly taskId: string;
}

export interface WorkGoalInput {
  readonly direction: WorkGoalDirection;
  readonly goalId: string;
  readonly kind: string;
  readonly metricName: string;
  readonly status?: WorkGoalStatus | undefined;
  readonly targetValue: number;
  readonly title: string;
  readonly updatedMs?: number | undefined;
}

export interface WorkGoalRow {
  readonly direction: WorkGoalDirection;
  readonly goalId: string;
  readonly kind: string;
  readonly metricName: string;
  readonly status: WorkGoalStatus;
  readonly targetValue: number;
  readonly title: string;
  readonly updatedMs: number;
}

export interface WorkMetricSampleInput {
  readonly metricName: string;
  readonly recordedMs?: number | undefined;
  readonly sampleId: string;
  readonly source: string;
  readonly unit: string;
  readonly value: number;
}

export interface WorkMetricSampleRow {
  readonly metricName: string;
  readonly recordedMs: number;
  readonly sampleId: string;
  readonly source: string;
  readonly unit: string;
  readonly value: number;
}

export interface WorkGoalFeedbackInput {
  readonly action: WorkGoalFeedbackAction;
  readonly feedbackId?: string | undefined;
  readonly goalId: string;
  readonly note: string;
  readonly recordedMs?: number | undefined;
  readonly targetOverride?: number | undefined;
  readonly weightDelta?: number | undefined;
}

export interface WorkGoalFeedbackRow {
  readonly action: WorkGoalFeedbackAction;
  readonly feedbackId: string;
  readonly goalId: string;
  readonly note: string;
  readonly recordedMs: number;
  readonly targetOverride: number;
  readonly weightDelta: number;
}

export interface WorkQaArtifactInput {
  readonly artifactId: string;
  readonly commitSha: string;
  readonly createdMs?: number | undefined;
  readonly epoch: number;
  readonly kind: WorkQaArtifactKind;
  readonly passed: boolean;
  readonly relFile: string;
  readonly summary: string;
  readonly taskId: string;
}

export interface WorkQaArtifactRow {
  readonly artifactId: string;
  readonly commitSha: string;
  readonly createdMs: number;
  readonly epoch: number;
  readonly kind: WorkQaArtifactKind;
  readonly passed: boolean;
  readonly relFile: string;
  readonly summary: string;
  readonly taskId: string;
}

export interface WorkFeatureWiringInput {
  readonly agentsMdWired: boolean;
  readonly area: string;
  readonly dogfoodStatus: string;
  readonly featureId: string;
  readonly opsWired: boolean;
  readonly updatedMs?: number | undefined;
}

export interface WorkFeatureWiringRow {
  readonly agentsMdWired: boolean;
  readonly area: string;
  readonly dogfoodStatus: string;
  readonly featureId: string;
  readonly opsWired: boolean;
  readonly updatedMs: number;
}

export interface WorkProvenanceBackfillReport {
  readonly backfilledCount: number;
  readonly backfilledTaskIds: readonly string[];
  readonly totalTasks: number;
}

export type WorkTaskOriginKind =
  | "alignment_eval"
  | "async_verify"
  | "cleanup"
  | "followup"
  | "goal_optimization"
  | "human"
  | "metric_hill_climb"
  | "policy_ceiling"
  | "qa_capture"
  | "qa_fix"
  | "reconcile"
  | "research"
  | "self_eval"
  | "wire_up";

export type WorkGoalDirection = "down" | "target" | "up";

export type WorkGoalStatus = "achieved" | "active" | "paused" | "retired";

export type WorkGoalFeedbackAction =
  | "adjust_target"
  | "boost_priority"
  | "endorse"
  | "pause"
  | "resume"
  | "steer_intent";

export type WorkQaArtifactKind = "poster" | "report" | "video";

export const VALID_TASK_ORIGIN_KINDS: readonly WorkTaskOriginKind[] = [
  "human",
  "research",
  "followup",
  "cleanup",
  "wire_up",
  "qa_capture",
  "qa_fix",
  "reconcile",
  "goal_optimization",
  "metric_hill_climb",
  "self_eval",
  "policy_ceiling",
  "alignment_eval",
  "async_verify",
];

export const DEFAULT_NORTH_STAR_GOAL_ID = "aligned-autonomy-100";

export const DEFAULT_AUTONOMY_GOALS: readonly WorkGoalInput[] = [
  {
    direction: "up",
    goalId: "aligned-autonomy-100",
    kind: "north_star",
    metricName: "aligned_autonomy_index_pct",
    status: "active",
    targetValue: 100,
    title: "Achieve 100% Perfectly-Aligned Autonomy",
  },
  {
    direction: "up",
    goalId: "intent-alignment-100",
    kind: "alignment",
    metricName: "intent_alignment_pct",
    status: "active",
    targetValue: 100,
    title: "100% Operator Intent Alignment Score",
  },
  {
    direction: "up",
    goalId: "first-pass-qa-100",
    kind: "quality",
    metricName: "first_pass_qa_pct",
    status: "active",
    targetValue: 100,
    title: "100% First-Pass Live QA Acceptance",
  },
  {
    direction: "up",
    goalId: "zero-prompt-closure-100",
    kind: "autonomy",
    metricName: "zero_prompt_closure_pct",
    status: "active",
    targetValue: 100,
    title: "100% Automatic Followup, Cleanup, Wire-up & QA Closure",
  },
  {
    direction: "down",
    goalId: "zero-agent-friction",
    kind: "friction",
    metricName: "agent_friction_count",
    status: "active",
    targetValue: 0,
    title: "Eliminate Structural Agent Friction Classes",
  },
  {
    direction: "up",
    goalId: "iteration-speed-fast",
    kind: "velocity",
    metricName: "iteration_speed_index_pct",
    status: "active",
    targetValue: 100,
    title:
      "Continuously Improve Iteration Speeds (Target: 100% Speed Index, Improving Trend)",
  },
  {
    direction: "down",
    goalId: "iteration-landing-latency-sla",
    kind: "velocity",
    metricName: "iteration_merge_queue_p50_sec",
    status: "active",
    targetValue: 60,
    title: "Keep Median Merge-Queue Landing Latency <= 60s",
  },
  {
    direction: "up",
    goalId: "power-density-100",
    kind: "consolidation",
    metricName: "power_density_score",
    status: "active",
    targetValue: 100,
    title:
      "Maximize Whole-Repo Power Density (Capabilities / Complexity at Zero Loss)",
  },
  {
    direction: "down",
    goalId: "zero-dead-surface",
    kind: "consolidation",
    metricName: "dead_surface_count",
    status: "active",
    targetValue: 0,
    title: "Maintain Zero Dead Surfaces and Zero UI Multi-Homing Duplications",
  },
  {
    direction: "up",
    goalId: "command-surface-parsimony-100",
    kind: "consolidation",
    metricName: "command_surface_parsimony_pct",
    status: "active",
    targetValue: 100,
    title:
      "100% Command Surface Parsimony (Minimize package.json Scripts & CLI Commands to Explicit Need)",
  },
  {
    direction: "down",
    goalId: "zero-unjustified-scripts",
    kind: "consolidation",
    metricName: "unjustified_package_scripts",
    status: "active",
    targetValue: 0,
    title:
      "Zero Unjustified package.json Scripts, CLI Bloat, and Surface Defects",
  },
  {
    direction: "up",
    goalId: "main-async-verify-100",
    kind: "quality",
    metricName: "main_async_verify_health_pct",
    status: "active",
    targetValue: 100,
    title: "100% Main Branch Async Verification Health (All 7 Checks Green)",
  },
];

const COMPANION_RELATION_DECLS: Record<string, readonly unknown[]> = {
  "work/feature_wiring": [
    "relation",
    "work/feature_wiring",
    [
      "feature_id",
      "area",
      "ops_wired",
      "agents_md_wired",
      "dogfood_status",
      "updated_ms",
    ],
    { certified: true, key: ["feature_id"] },
  ],
  "work/goal": [
    "relation",
    "work/goal",
    [
      "goal_id",
      "title",
      "kind",
      "metric_name",
      "target_value",
      "direction",
      "status",
      "updated_ms",
    ],
    { certified: true, key: ["goal_id"] },
  ],
  "work/goal_feedback": [
    "relation",
    "work/goal_feedback",
    [
      "feedback_id",
      "goal_id",
      "action",
      "target_override",
      "weight_delta",
      "note",
      "recorded_ms",
    ],
    { certified: true, key: ["feedback_id"] },
  ],
  "work/metric_sample": [
    "relation",
    "work/metric_sample",
    ["sample_id", "metric_name", "value", "unit", "source", "recorded_ms"],
    { certified: true, key: ["sample_id"] },
  ],
  "work/qa_artifact": [
    "relation",
    "work/qa_artifact",
    [
      "artifact_id",
      "task_id",
      "epoch",
      "commit_sha",
      "kind",
      "rel_file",
      "summary",
      "passed",
      "created_ms",
    ],
    { certified: true, key: ["artifact_id"] },
  ],
  "work/task_provenance": [
    "relation",
    "work/task_provenance",
    [
      "task_id",
      "origin_kind",
      "origin_ref",
      "enqueued_by",
      "rationale",
      "goal_id",
      "recorded_ms",
    ],
    { certified: true, key: ["task_id"] },
  ],
};

export const isValidTaskOriginKindValue = (
  raw: string
): raw is WorkTaskOriginKind =>
  (VALID_TASK_ORIGIN_KINDS as readonly string[]).includes(raw);

export const normalizeTaskOriginKind = (
  raw: string | undefined,
  fallback: WorkTaskOriginKind = "human"
): WorkTaskOriginKind => {
  const trimmed = (raw ?? "").trim().toLowerCase();
  return isValidTaskOriginKindValue(trimmed) ? trimmed : fallback;
};

export const inferDefaultTaskProvenance = (
  taskId: string,
  title: string
): WorkTaskProvenanceInput => {
  const lowId = taskId.toLowerCase();
  const trimmedTitle = title.trim();
  const rationale = (trimmedTitle.length > 0 ? trimmedTitle : taskId).slice(
    0,
    240
  );
  if (lowId.startsWith("qa-fix-")) {
    return {
      enqueuedBy: "qa-capture",
      goalId: "first-pass-qa-100",
      originKind: "qa_fix",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("qa-capture-")) {
    return {
      enqueuedBy: "post-landing-conductor",
      goalId: "zero-prompt-closure-100",
      originKind: "qa_capture",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("cleanup-")) {
    return {
      enqueuedBy: "post-landing-conductor",
      goalId: "zero-prompt-closure-100",
      originKind: "cleanup",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("wire-")) {
    return {
      enqueuedBy: "post-landing-conductor",
      goalId: "zero-prompt-closure-100",
      originKind: "wire_up",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("reconcile-")) {
    return {
      enqueuedBy: "merge-queue",
      goalId: DEFAULT_NORTH_STAR_GOAL_ID,
      originKind: "reconcile",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("followup-")) {
    return {
      enqueuedBy: "worker",
      goalId: "zero-prompt-closure-100",
      originKind: "followup",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("res-") || lowId.startsWith("research-")) {
    return {
      enqueuedBy: "research-promote",
      goalId: DEFAULT_NORTH_STAR_GOAL_ID,
      originKind: "research",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("fix-alignment-")) {
    return {
      enqueuedBy: "ops-alignment-conductor",
      goalId: "intent-alignment-100",
      originKind: "alignment_eval",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("fix-ceiling-")) {
    return {
      enqueuedBy: "ops-ceiling-conductor",
      goalId: "zero-agent-friction",
      originKind: "policy_ceiling",
      originRef: taskId,
      rationale,
    };
  }
  if (
    lowId.startsWith("fix-eval-") ||
    lowId.startsWith("fix-self-eval-") ||
    lowId.startsWith("self-eval-")
  ) {
    return {
      enqueuedBy: "ops-self-eval-conductor",
      goalId: DEFAULT_NORTH_STAR_GOAL_ID,
      originKind: "self_eval",
      originRef: taskId,
      rationale,
    };
  }
  if (
    lowId.startsWith("fix-async-verify-") ||
    lowId.startsWith("async-verify-") ||
    lowId.startsWith("fix-main-")
  ) {
    return {
      enqueuedBy: "ops-async-verify-conductor",
      goalId: "main-async-verify-100",
      originKind: "async_verify",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("speed-")) {
    return {
      enqueuedBy: "merge-queue-velocity-guard",
      goalId: "iteration-speed-fast",
      originKind: "metric_hill_climb",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("consolidate-")) {
    return {
      enqueuedBy: "ops-consolidator",
      goalId: "power-density-100",
      originKind: "metric_hill_climb",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("hill-")) {
    return {
      enqueuedBy: "ops-zero-click-conductor",
      goalId: DEFAULT_NORTH_STAR_GOAL_ID,
      originKind: "goal_optimization",
      originRef: taskId,
      rationale,
    };
  }
  if (lowId.startsWith("goal-")) {
    return {
      enqueuedBy: "mission-control-goal",
      goalId: DEFAULT_NORTH_STAR_GOAL_ID,
      originKind: "metric_hill_climb",
      originRef: taskId,
      rationale,
    };
  }
  return {
    enqueuedBy: "operator",
    goalId: DEFAULT_NORTH_STAR_GOAL_ID,
    originKind: "human",
    originRef: taskId,
    rationale,
  };
};

export const validateTaskProvenance = (
  taskId: string,
  title: string,
  input?: WorkTaskProvenanceInput | undefined
): WorkTaskProvenanceRow => {
  const src = input ?? inferDefaultTaskProvenance(taskId, title);
  const originKindValid = isValidTaskOriginKindValue(src.originKind);
  const originRef = src.originRef.trim();
  const enqueuedBy = src.enqueuedBy.trim();
  const rationale = src.rationale.trim();
  if (
    !isCompleteTaskProvenance(
      originKindValid,
      originRef.length > 0,
      enqueuedBy.length > 0,
      rationale.length > 0
    )
  ) {
    throw new Error(
      `Invalid work/task_provenance for ${taskId}: require valid originKind, non-empty originRef, enqueuedBy, and rationale.`
    );
  }
  const goalIdRaw = (src.goalId ?? DEFAULT_NORTH_STAR_GOAL_ID).trim();
  return {
    enqueuedBy: enqueuedBy.slice(0, 120),
    goalId:
      goalIdRaw.length > 0
        ? goalIdRaw.slice(0, 120)
        : DEFAULT_NORTH_STAR_GOAL_ID,
    originKind: src.originKind,
    originRef: originRef.slice(0, 180),
    rationale: rationale.slice(0, 400),
    recordedMs: src.recordedMs ?? Date.now(),
    taskId,
  };
};

export const buildMissingRelationDeclForm = (
  session: LionRuntimeSession,
  relationName: string
): readonly unknown[] | undefined => {
  if (session.database.relations.has(relationName)) {
    return undefined;
  }
  return COMPANION_RELATION_DECLS[relationName];
};

const commitWithRelationDecl = async (
  session: LionRuntimeSession,
  relationName: string,
  factAtoms: readonly unknown[]
): Promise<number> => {
  const forms: unknown[] = [] as unknown[];
  const decl = buildMissingRelationDeclForm(session, relationName);
  if (decl !== undefined) {
    forms.push(decl);
  }
  forms.push(["fact", ...factAtoms]);
  const res = await Effect.runPromise(
    session.commit(
      forms.length === 1
        ? (forms[0] as readonly unknown[])
        : ["begin", ...forms]
    )
  );
  return Number(res.revision ?? session.revision);
};

export const queryTaskProvenance = async (
  session: LionRuntimeSession
): Promise<readonly WorkTaskProvenanceRow[]> => {
  if (!session.database.relations.has("work/task_provenance")) {
    return [];
  }
  const rows = await queryRows(session, [
    "query",
    [
      "work/task_provenance",
      "?tid",
      "?ok",
      "?oref",
      "?by",
      "?rat",
      "?gid",
      "?ts",
    ],
  ]);
  const out: WorkTaskProvenanceRow[] = [] as WorkTaskProvenanceRow[];
  for (const r of rows) {
    out.push({
      enqueuedBy: String(r.by ?? ""),
      goalId: String(r.gid ?? DEFAULT_NORTH_STAR_GOAL_ID),
      originKind: normalizeTaskOriginKind(String(r.ok ?? "human")),
      originRef: String(r.oref ?? ""),
      rationale: String(r.rat ?? ""),
      recordedMs: Number(r.ts ?? 0),
      taskId: String(r.tid ?? ""),
    });
  }
  return out;
};

export const upsertWorkGoal = async (
  session: LionRuntimeSession,
  goal: WorkGoalInput
): Promise<number> => {
  const ts = goal.updatedMs ?? Date.now();
  const status = goal.status ?? "active";
  return commitWithRelationDecl(session, "work/goal", [
    [
      "work/goal",
      qStr(goal.goalId.trim()),
      qStr(goal.title.trim().slice(0, 200)),
      qStr(goal.kind.trim().slice(0, 60)),
      qStr(goal.metricName.trim().slice(0, 120)),
      goal.targetValue,
      qStr(goal.direction),
      qStr(status),
      ts,
    ],
  ]);
};

export const queryWorkGoals = async (
  session: LionRuntimeSession
): Promise<readonly WorkGoalRow[]> => {
  if (!session.database.relations.has("work/goal")) {
    return [];
  }
  const rows = await queryRows(session, [
    "query",
    [
      "work/goal",
      "?gid",
      "?title",
      "?kind",
      "?metric",
      "?target",
      "?dir",
      "?status",
      "?ts",
    ],
  ]);
  const out: WorkGoalRow[] = [] as WorkGoalRow[];
  for (const r of rows) {
    const dirRaw = String(r.dir ?? "up");
    const direction: WorkGoalDirection =
      dirRaw === "down" || dirRaw === "target" ? dirRaw : "up";
    const stRaw = String(r.status ?? "active");
    const status: WorkGoalStatus =
      stRaw === "achieved" || stRaw === "paused" || stRaw === "retired"
        ? stRaw
        : "active";
    out.push({
      direction,
      goalId: String(r.gid ?? ""),
      kind: String(r.kind ?? "metric"),
      metricName: String(r.metric ?? ""),
      status,
      targetValue: Number(r.target ?? 100),
      title: String(r.title ?? ""),
      updatedMs: Number(r.ts ?? 0),
    });
  }
  out.sort((a, b) => a.goalId.localeCompare(b.goalId));
  return out;
};

export const ensureDefaultAutonomyGoals = async (
  session: LionRuntimeSession
): Promise<number> => {
  const existing = await queryWorkGoals(session);
  const existingIds = new Set(existing.map((g) => g.goalId));
  const missingAtoms: unknown[] = [] as unknown[];
  const nowMs = Date.now();
  for (const g of DEFAULT_AUTONOMY_GOALS) {
    if (!existingIds.has(g.goalId)) {
      missingAtoms.push([
        "work/goal",
        qStr(g.goalId),
        qStr(g.title),
        qStr(g.kind),
        qStr(g.metricName),
        g.targetValue,
        qStr(g.direction),
        qStr(g.status ?? "active"),
        nowMs,
      ]);
    }
  }
  if (missingAtoms.length === 0) {
    return session.revision;
  }
  return commitWithRelationDecl(session, "work/goal", missingAtoms);
};

export const recordWorkMetricSample = async (
  session: LionRuntimeSession,
  sample: WorkMetricSampleInput
): Promise<number> =>
  commitWithRelationDecl(session, "work/metric_sample", [
    [
      "work/metric_sample",
      qStr(sample.sampleId),
      qStr(sample.metricName),
      sample.value,
      qStr(sample.unit),
      qStr(sample.source),
      sample.recordedMs ?? Date.now(),
    ],
  ]);

export const queryWorkMetricSamples = async (
  session: LionRuntimeSession
): Promise<readonly WorkMetricSampleRow[]> => {
  if (!session.database.relations.has("work/metric_sample")) {
    return [];
  }
  const rows = await queryRows(session, [
    "query",
    ["work/metric_sample", "?sid", "?metric", "?val", "?unit", "?src", "?ts"],
  ]);
  const out: WorkMetricSampleRow[] = [] as WorkMetricSampleRow[];
  for (const r of rows) {
    out.push({
      metricName: String(r.metric ?? ""),
      recordedMs: Number(r.ts ?? 0),
      sampleId: String(r.sid ?? ""),
      source: String(r.src ?? ""),
      unit: String(r.unit ?? ""),
      value: Number(r.val ?? 0),
    });
  }
  out.sort((a, b) => b.recordedMs - a.recordedMs);
  return out;
};

export const recordWorkGoalFeedback = async (
  session: LionRuntimeSession,
  fb: WorkGoalFeedbackInput
): Promise<number> => {
  const ts = fb.recordedMs ?? Date.now();
  const feedbackId = fb.feedbackId ?? `gfb-${fb.goalId}-${ts}`;
  const forms: unknown[] = [] as unknown[];
  const fbDecl = buildMissingRelationDeclForm(session, "work/goal_feedback");
  if (fbDecl !== undefined) {
    forms.push(fbDecl);
  }
  const facts: unknown[] = [
    [
      "work/goal_feedback",
      qStr(feedbackId),
      qStr(fb.goalId),
      qStr(fb.action),
      fb.targetOverride ?? -1,
      fb.weightDelta ?? 0,
      qStr(fb.note.trim().slice(0, 400)),
      ts,
    ],
  ];
  const goals = await queryWorkGoals(session);
  const targetGoal = goals.find((g) => g.goalId === fb.goalId);
  if (targetGoal !== undefined) {
    const nextStatus: WorkGoalStatus =
      fb.action === "pause"
        ? "paused"
        : fb.action === "resume"
          ? "active"
          : targetGoal.status;
    const nextTarget =
      fb.action === "adjust_target" &&
      fb.targetOverride !== undefined &&
      Number.isFinite(fb.targetOverride)
        ? fb.targetOverride
        : targetGoal.targetValue;
    if (
      nextStatus !== targetGoal.status ||
      nextTarget !== targetGoal.targetValue
    ) {
      facts.push([
        "work/goal",
        qStr(targetGoal.goalId),
        qStr(targetGoal.title),
        qStr(targetGoal.kind),
        qStr(targetGoal.metricName),
        nextTarget,
        qStr(targetGoal.direction),
        qStr(nextStatus),
        ts,
      ]);
    }
  }
  forms.push(["fact", ...facts]);
  const res = await Effect.runPromise(
    session.commit(
      forms.length === 1
        ? (forms[0] as readonly unknown[])
        : ["begin", ...forms]
    )
  );
  return Number(res.revision ?? session.revision);
};

export const queryWorkGoalFeedback = async (
  session: LionRuntimeSession
): Promise<readonly WorkGoalFeedbackRow[]> => {
  if (!session.database.relations.has("work/goal_feedback")) {
    return [];
  }
  const rows = await queryRows(session, [
    "query",
    [
      "work/goal_feedback",
      "?fid",
      "?gid",
      "?act",
      "?tov",
      "?wd",
      "?note",
      "?ts",
    ],
  ]);
  const out: WorkGoalFeedbackRow[] = [] as WorkGoalFeedbackRow[];
  for (const r of rows) {
    const actRaw = String(r.act ?? "endorse");
    const action: WorkGoalFeedbackAction =
      actRaw === "adjust_target" ||
      actRaw === "boost_priority" ||
      actRaw === "pause" ||
      actRaw === "resume" ||
      actRaw === "steer_intent"
        ? actRaw
        : "endorse";
    out.push({
      action,
      feedbackId: String(r.fid ?? ""),
      goalId: String(r.gid ?? ""),
      note: String(r.note ?? ""),
      recordedMs: Number(r.ts ?? 0),
      targetOverride: Number(r.tov ?? -1),
      weightDelta: Number(r.wd ?? 0),
    });
  }
  out.sort((a, b) => b.recordedMs - a.recordedMs);
  return out;
};

export const recordWorkQaArtifact = async (
  session: LionRuntimeSession,
  art: WorkQaArtifactInput
): Promise<number> =>
  commitWithRelationDecl(session, "work/qa_artifact", [
    [
      "work/qa_artifact",
      qStr(art.artifactId),
      qStr(art.taskId),
      art.epoch,
      qStr(art.commitSha),
      qStr(art.kind),
      qStr(art.relFile),
      qStr(art.summary.slice(0, 400)),
      art.passed ? 1 : 0,
      art.createdMs ?? Date.now(),
    ],
  ]);

export const queryWorkQaArtifacts = async (
  session: LionRuntimeSession
): Promise<readonly WorkQaArtifactRow[]> => {
  if (!session.database.relations.has("work/qa_artifact")) {
    return [];
  }
  const rows = await queryRows(session, [
    "query",
    [
      "work/qa_artifact",
      "?aid",
      "?tid",
      "?ep",
      "?sha",
      "?kind",
      "?file",
      "?sum",
      "?pass",
      "?ts",
    ],
  ]);
  const out: WorkQaArtifactRow[] = [] as WorkQaArtifactRow[];
  for (const r of rows) {
    const kindRaw = String(r.kind ?? "report");
    const kind: WorkQaArtifactKind =
      kindRaw === "video" || kindRaw === "poster" ? kindRaw : "report";
    out.push({
      artifactId: String(r.aid ?? ""),
      commitSha: String(r.sha ?? ""),
      createdMs: Number(r.ts ?? 0),
      epoch: Number(r.ep ?? 1),
      kind,
      passed: Number(r.pass ?? 0) === 1,
      relFile: String(r.file ?? ""),
      summary: String(r.sum ?? ""),
      taskId: String(r.tid ?? ""),
    });
  }
  out.sort((a, b) => b.createdMs - a.createdMs);
  return out;
};

export const recordWorkFeatureWiring = async (
  session: LionRuntimeSession,
  wiring: WorkFeatureWiringInput
): Promise<number> =>
  commitWithRelationDecl(session, "work/feature_wiring", [
    [
      "work/feature_wiring",
      qStr(wiring.featureId),
      qStr(wiring.area),
      wiring.opsWired ? 1 : 0,
      wiring.agentsMdWired ? 1 : 0,
      qStr(wiring.dogfoodStatus),
      wiring.updatedMs ?? Date.now(),
    ],
  ]);

export const queryWorkFeatureWiring = async (
  session: LionRuntimeSession
): Promise<readonly WorkFeatureWiringRow[]> => {
  if (!session.database.relations.has("work/feature_wiring")) {
    return [];
  }
  const rows = await queryRows(session, [
    "query",
    ["work/feature_wiring", "?fid", "?area", "?ops", "?amd", "?st", "?ts"],
  ]);
  const out: WorkFeatureWiringRow[] = [] as WorkFeatureWiringRow[];
  for (const r of rows) {
    out.push({
      agentsMdWired: Number(r.amd ?? 0) === 1,
      area: String(r.area ?? ""),
      dogfoodStatus: String(r.st ?? "pending"),
      featureId: String(r.fid ?? ""),
      opsWired: Number(r.ops ?? 0) === 1,
      updatedMs: Number(r.ts ?? 0),
    });
  }
  out.sort((a, b) => b.updatedMs - a.updatedMs);
  return out;
};

/** Idempotently backfills missing work/task_provenance facts in native Lion Datalog for any legacy unattributed tasks using deterministic prefix-based inferDefaultTaskProvenance. */
export const backfillMissingTaskProvenanceOnSession = async (
  session: LionRuntimeSession,
  tasks:
    | readonly {
        readonly createdAt?: number | undefined;
        readonly id: string;
        readonly title: string;
      }[]
    | undefined = undefined,
  _storePath: string | undefined = undefined
): Promise<readonly string[]> => {
  const existingProvs = await queryTaskProvenance(session);
  const existingIds = new Set<string>();
  for (const p of existingProvs) {
    existingIds.add(p.taskId);
  }
  const sourceTasks = [] as {
    readonly createdAt?: number | undefined;
    readonly id: string;
    readonly title: string;
  }[];
  if (tasks !== undefined) {
    for (const t of tasks) {
      sourceTasks.push(t);
    }
  } else if (session.database.relations.has("work/task")) {
    const rawRows = await queryRows(session, [
      "query",
      ["work/task", "?id", "?title", "?_m", "?_s", "?at"],
    ]);
    for (const r of rawRows) {
      sourceTasks.push({
        createdAt: Number(r["at"] ?? 0),
        id: String(r["id"] ?? ""),
        title: String(r["title"] ?? ""),
      });
    }
  }
  const missingAtoms = [] as unknown[];
  const backfilledIds = [] as string[];
  const seenIds = new Set<string>();
  const nowMs = Date.now();
  for (const t of sourceTasks) {
    const tid = t.id.trim();
    if (
      seenIds.has(tid) ||
      !shouldBackfillTaskProvenance(existingIds.has(tid), tid.length > 0)
    ) {
      continue;
    }
    seenIds.add(tid);
    const prov = validateTaskProvenance(tid, t.title);
    const recMs =
      t.createdAt !== undefined && t.createdAt > 0 ? t.createdAt : nowMs;
    const row = {
      enqueuedBy: prov.enqueuedBy,
      goalId: prov.goalId,
      originKind: prov.originKind,
      originRef: prov.originRef,
      rationale: prov.rationale,
      recordedMs: recMs,
      taskId: tid,
    };
    missingAtoms.push([
      "work/task_provenance",
      qStr(tid),
      qStr(row.originKind),
      qStr(row.originRef),
      qStr(row.enqueuedBy),
      qStr(row.rationale),
      qStr(row.goalId),
      recMs,
    ]);
    backfilledIds.push(tid);
  }
  if (missingAtoms.length > 0) {
    await commitWithRelationDecl(session, "work/task_provenance", missingAtoms);
  }
  return backfilledIds;
};

/** Idempotently backfills validated work/task_provenance rows in native Lion Datalog for any legacy/unattributed work/task rows in one atomic transaction, returning 0 writes once 100% attributed. */
export const backfillMissingTaskProvenance = async (
  session: LionRuntimeSession
): Promise<WorkProvenanceBackfillReport> => {
  if (!session.database.relations.has("work/task")) {
    return { backfilledCount: 0, backfilledTaskIds: [], totalTasks: 0 };
  }
  const taskRows = await queryRows(session, [
    "query",
    ["work/task", "?id", "?title", "?_m", "?_s", "?at"],
  ]);
  const totalTasks = taskRows.length;
  if (totalTasks <= 0) {
    return { backfilledCount: 0, backfilledTaskIds: [], totalTasks: 0 };
  }
  const existing = await queryTaskProvenance(session);
  const existingIds = new Set<string>();
  for (const p of existing) {
    existingIds.add(p.taskId);
  }
  const seenMissing = new Set<string>();
  const atoms = [] as unknown[];
  const backfilledTaskIds = [] as string[];
  const nowMs = Date.now();
  for (const row of taskRows) {
    const tid = String(row["id"] ?? "").trim();
    if (tid.length === 0 || existingIds.has(tid) || seenMissing.has(tid)) {
      continue;
    }
    const rawTitle = String(row["title"] ?? tid);
    const createdAt = Number(row["at"] ?? 0);
    const inferred = inferDefaultTaskProvenance(tid, rawTitle);
    const prov = validateTaskProvenance(tid, rawTitle, {
      enqueuedBy: inferred.enqueuedBy,
      goalId: inferred.goalId,
      originKind: inferred.originKind,
      originRef: inferred.originRef,
      rationale: inferred.rationale,
      recordedMs: createdAt > 0 ? createdAt : nowMs,
    });
    seenMissing.add(tid);
    backfilledTaskIds.push(tid);
    atoms.push([
      "work/task_provenance",
      qStr(prov.taskId),
      qStr(prov.originKind),
      qStr(prov.originRef),
      qStr(prov.enqueuedBy),
      qStr(prov.rationale),
      qStr(prov.goalId),
      prov.recordedMs,
    ]);
  }
  const attributedExisting = totalTasks - backfilledTaskIds.length;
  if (
    !shouldBackfillQueueTaskProvenance(totalTasks, attributedExisting) ||
    atoms.length === 0
  ) {
    return { backfilledCount: 0, backfilledTaskIds: [], totalTasks };
  }
  await commitWithRelationDecl(session, "work/task_provenance", atoms);
  return {
    backfilledCount: backfilledTaskIds.length,
    backfilledTaskIds,
    totalTasks,
  };
};
