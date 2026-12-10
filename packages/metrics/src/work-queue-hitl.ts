/**
 * HITL coordination, board messaging, stalled-task watchdog, independent verification gates, work briefs, milestone handoffs, and non-delegable child approval bubbling helpers for the shared SQLite Project DB.
 */

import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { Effect } from "effect";

export interface WorkBoardPostInput {
  readonly author: string;
  readonly body: string;
  readonly channel?: string;
  readonly createdMs?: number;
  readonly kind:
    | "alert"
    | "answer"
    | "blocker"
    | "claim"
    | "decision"
    | "handoff"
    | "human"
    | "note"
    | "proof"
    | "question"
    | "resolution"
    | "status"
    | "verifier"
    | "watchdog";
  readonly path?: string;
  readonly postId: string;
  readonly replyTo?: string;
  readonly taskId: string;
}

export interface WorkBoardPostRow {
  readonly author: string;
  readonly body: string;
  readonly createdMs: number;
  readonly kind: string;
  readonly postId: string;
  readonly taskId: string;
}

export interface WorkStalledTaskRow {
  readonly agentId: string;
  readonly epoch: number;
  readonly reason: string;
  readonly taskId: string;
}

export interface WorkVerificationGateInput {
  readonly cheatingFlags: number;
  readonly epoch: number;
  readonly evidenceHash: string;
  readonly integrityMode: "benchmark" | "standard" | "strict";
  readonly taskId: string;
  readonly verdict: "blocked_cheating" | "failed" | "passed";
  readonly verifiedMs?: number;
  readonly verifierId: string;
  readonly verifierModel: string;
}

export interface WorkVerificationGateRow {
  readonly cheatingFlags: number;
  readonly epoch: number;
  readonly evidenceHash: string;
  readonly integrityMode: string;
  readonly taskId: string;
  readonly verdict: string;
  readonly verifiedMs: number;
  readonly verifierId: string;
  readonly verifierModel: string;
}

export interface WorkBriefInput {
  readonly acceptanceCmd: string;
  readonly approvedBy?: string;
  readonly briefId: string;
  readonly scopeSummary: string;
  readonly status?: "approved" | "draft" | "rejected";
  readonly taskId: string;
  readonly updatedMs?: number;
}

export interface WorkBriefRow {
  readonly acceptanceCmd: string;
  readonly approvedBy: string;
  readonly briefId: string;
  readonly scopeSummary: string;
  readonly status: string;
  readonly taskId: string;
  readonly updatedMs: number;
}

export interface WorkMilestoneInput {
  readonly createdMs?: number;
  readonly epoch: number;
  readonly gitSha: string;
  readonly milestoneId: string;
  readonly openObligations: string;
  readonly summary: string;
  readonly taskId: string;
}

export interface WorkMilestoneRow {
  readonly createdMs: number;
  readonly epoch: number;
  readonly gitSha: string;
  readonly milestoneId: string;
  readonly openObligations: string;
  readonly summary: string;
  readonly taskId: string;
}

export interface WorkChildApprovalRequestInput {
  readonly argsJson: string;
  readonly callId: string;
  readonly childRunId: string;
  readonly requestedMs?: number;
  readonly requestId: string;
  readonly taskId: string;
  readonly toolName: string;
}

export interface WorkChildApprovalPendingRow {
  readonly argsJson: string;
  readonly callId: string;
  readonly childRunId: string;
  readonly requestedMs: number;
  readonly requestId: string;
  readonly taskId: string;
  readonly toolName: string;
}

export interface WorkChildApprovalDecisionRow {
  readonly decidedBy: string;
  readonly decidedMs: number;
  readonly decision: string;
  readonly note: string;
  readonly requestId: string;
}

export interface WorkExpediteEntry {
  readonly reason: string;
  readonly updatedAt: number;
}

export interface WorkExpediteState {
  readonly consecutiveExpedited: number;
  readonly expeditedByTask: ReadonlyMap<string, WorkExpediteEntry>;
}

export const qStr = (s: string): readonly ["quote", string] => ["quote", s];

export const queryRows = async (
  session: LionRuntimeSession,
  program: unknown
): Promise<readonly Record<string, unknown>[]> => {
  const res = await Effect.runPromise(session.evalReadOnly(program));
  return (res.value ?? []) as readonly Record<string, unknown>[];
};

/** Commits a single work/* fact expression and returns the updated database revision. */
export const commitFactRev = async (
  session: LionRuntimeSession,
  fact: readonly unknown[]
): Promise<number> => {
  const res = await Effect.runPromise(session.commit(["fact", fact]));
  return Number(res.revision ?? session.revision);
};

/** Appends a typed coordination post to the canonical board/message ontology (enforced <= 64 task-scoped messages per task by kernel invariant). */
export const postBoardMessage = async (
  session: LionRuntimeSession,
  post: WorkBoardPostInput
): Promise<number> => {
  const kind = normalizeWorkBoardKind(post.kind);
  const channel = resolveWorkBoardChannel(kind, post.channel);
  const replyTo = (post.replyTo ?? "").trim();
  const path = (post.path ?? "").trim();
  const createdMs = post.createdMs ?? Date.now();
  return await commitFactRev(session, [
    "board/message",
    qStr(post.postId),
    qStr(channel),
    qStr(post.author),
    qStr(kind),
    qStr(post.body),
    qStr(replyTo),
    qStr(post.taskId),
    qStr(path),
    createdMs,
  ]);
};

/** Queries task-scoped canonical board/message facts (plus any legacy work/board_post rows in older WALs) ordered newest-first, optionally filtered by taskId. */
export const queryBoardPosts = async (
  session: LionRuntimeSession,
  taskId?: string
): Promise<readonly WorkBoardPostRow[]> => {
  const out = [] as WorkBoardPostRow[];
  const seen = new Set<string>();
  if (session.database.relations.has("board/message")) {
    const atom =
      taskId === undefined
        ? [
            "board/message",
            "?post_id",
            "?_ch",
            "?author",
            "?kind",
            "?body",
            "?_reply",
            "?task_id",
            "?_path",
            "?created_ms",
          ]
        : [
            "board/message",
            "?post_id",
            "?_ch",
            "?author",
            "?kind",
            "?body",
            "?_reply",
            qStr(taskId),
            "?_path",
            "?created_ms",
          ];
    const rows = await queryRows(session, ["query", atom]);
    for (const r of rows) {
      const rowTaskId = taskId === undefined ? String(r.task_id ?? "") : taskId;
      if (rowTaskId !== "") {
        const postId = String(r.post_id ?? "");
        if (!seen.has(postId)) {
          seen.add(postId);
          out.push({
            author: String(r.author ?? ""),
            body: String(r.body ?? ""),
            createdMs: Number(r.created_ms ?? 0),
            kind: String(r.kind ?? "note"),
            postId,
            taskId: rowTaskId,
          });
        }
      }
    }
  }
  if (session.database.relations.has("work/board_post")) {
    const legacyAtom =
      taskId === undefined
        ? [
            "work/board_post",
            "?post_id",
            "?task_id",
            "?author",
            "?kind",
            "?body",
            "?created_ms",
          ]
        : [
            "work/board_post",
            "?post_id",
            qStr(taskId),
            "?author",
            "?kind",
            "?body",
            "?created_ms",
          ];
    const legacyRows = await queryRows(session, ["query", legacyAtom]);
    for (const r of legacyRows) {
      const postId = String(r.post_id ?? "");
      if (!seen.has(postId)) {
        seen.add(postId);
        out.push({
          author: String(r.author ?? ""),
          body: String(r.body ?? ""),
          createdMs: Number(r.created_ms ?? 0),
          kind: String(r.kind ?? "note"),
          postId,
          taskId: taskId === undefined ? String(r.task_id ?? "") : taskId,
        });
      }
    }
  }
  return out.sort((a, b) => b.createdMs - a.createdMs);
};

/** Advances work/clock and queries the zero-token deterministic Datalog work/stalled_task watchdog. */
export const queryStalledTasks = async (
  session: LionRuntimeSession,
  nowMs?: number
): Promise<readonly WorkStalledTaskRow[]> => {
  if (nowMs !== undefined) {
    await Effect.runPromise(
      session.commit(["fact", ["work/clock", qStr("now"), nowMs]])
    );
  }
  const rows = await queryRows(session, [
    "query",
    ["work/stalled_task", "?task_id", "?agent_id", "?epoch", "?reason"],
  ]);
  return rows.map((r) => ({
    agentId: String(r.agent_id ?? ""),
    epoch: Number(r.epoch ?? 0),
    reason: String(r.reason ?? ""),
    taskId: String(r.task_id ?? ""),
  }));
};

/** Records an independent post-implementation work/verification_gate fact (distinct verifier, evidence hash, cheating flags, integrity mode). */
export const recordVerificationGate = async (
  session: LionRuntimeSession,
  gate: WorkVerificationGateInput
): Promise<number> =>
  commitFactRev(session, [
    "work/verification_gate",
    qStr(gate.taskId),
    gate.epoch,
    qStr(gate.verifierId),
    qStr(gate.verifierModel),
    qStr(gate.verdict),
    qStr(gate.evidenceHash),
    gate.cheatingFlags,
    qStr(gate.integrityMode),
    gate.verifiedMs ?? Date.now(),
  ]);

/** Queries recorded work/verification_gate facts ordered newest-first, optionally filtered by taskId. */
export const queryVerificationGates = async (
  session: LionRuntimeSession,
  taskId?: string
): Promise<readonly WorkVerificationGateRow[]> => {
  const atom =
    taskId === undefined
      ? [
          "work/verification_gate",
          "?task_id",
          "?epoch",
          "?verifier_id",
          "?verifier_model",
          "?verdict",
          "?evidence_hash",
          "?cheating_flags",
          "?integrity_mode",
          "?verified_ms",
        ]
      : [
          "work/verification_gate",
          qStr(taskId),
          "?epoch",
          "?verifier_id",
          "?verifier_model",
          "?verdict",
          "?evidence_hash",
          "?cheating_flags",
          "?integrity_mode",
          "?verified_ms",
        ];
  const rows = await queryRows(session, ["query", atom]);
  return rows
    .map((r) => ({
      cheatingFlags: Number(r.cheating_flags ?? 0),
      epoch: Number(r.epoch ?? 0),
      evidenceHash: String(r.evidence_hash ?? ""),
      integrityMode: String(r.integrity_mode ?? "standard"),
      taskId: taskId === undefined ? String(r.task_id ?? "") : taskId,
      verdict: String(r.verdict ?? "failed"),
      verifiedMs: Number(r.verified_ms ?? 0),
      verifierId: String(r.verifier_id ?? ""),
      verifierModel: String(r.verifier_model ?? ""),
    }))
    .sort((a, b) => b.verifiedMs - a.verifiedMs);
};

/** Records or updates a HITL work/brief scoping artifact with objective acceptance command. */
export const recordWorkBrief = async (
  session: LionRuntimeSession,
  brief: WorkBriefInput
): Promise<number> =>
  commitFactRev(session, [
    "work/brief",
    qStr(brief.briefId),
    qStr(brief.taskId),
    qStr(brief.scopeSummary),
    qStr(brief.acceptanceCmd),
    qStr(brief.status ?? "draft"),
    qStr(brief.approvedBy ?? ""),
    brief.updatedMs ?? Date.now(),
  ]);

/** One-click HITL approval (or rejection) of an existing work/brief scoping artifact. */
export const approveWorkBrief = async (
  session: LionRuntimeSession,
  briefId: string,
  approvedBy: string,
  decision: "approved" | "rejected" = "approved"
): Promise<number> => {
  const rows = await queryRows(session, [
    "query",
    [
      "work/brief",
      qStr(briefId),
      "?task_id",
      "?scope",
      "?cmd",
      "?_st",
      "?_by",
      "?_ts",
    ],
  ]);
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`Unknown work/brief: ${briefId}`);
  }
  return await recordWorkBrief(session, {
    acceptanceCmd: String(row.cmd ?? ""),
    approvedBy,
    briefId,
    scopeSummary: String(row.scope ?? ""),
    status: decision,
    taskId: String(row.task_id ?? ""),
  });
};

/** Queries HITL work/brief records ordered newest-first, optionally filtered by taskId. */
export const queryWorkBriefs = async (
  session: LionRuntimeSession,
  taskId?: string
): Promise<readonly WorkBriefRow[]> => {
  const atom =
    taskId === undefined
      ? [
          "work/brief",
          "?brief_id",
          "?task_id",
          "?scope",
          "?cmd",
          "?status",
          "?approved_by",
          "?updated_ms",
        ]
      : [
          "work/brief",
          "?brief_id",
          qStr(taskId),
          "?scope",
          "?cmd",
          "?status",
          "?approved_by",
          "?updated_ms",
        ];
  const rows = await queryRows(session, ["query", atom]);
  return rows
    .map((r) => ({
      acceptanceCmd: String(r.cmd ?? ""),
      approvedBy: String(r.approved_by ?? ""),
      briefId: String(r.brief_id ?? ""),
      scopeSummary: String(r.scope ?? ""),
      status: String(r.status ?? "draft"),
      taskId: taskId === undefined ? String(r.task_id ?? "") : taskId,
      updatedMs: Number(r.updated_ms ?? 0),
    }))
    .sort((a, b) => b.updatedMs - a.updatedMs);
};

/** Records a structured clean-context work/milestone handoff anchored to exact git SHA and open obligations. */
export const recordWorkMilestone = async (
  session: LionRuntimeSession,
  milestone: WorkMilestoneInput
): Promise<number> =>
  commitFactRev(session, [
    "work/milestone",
    qStr(milestone.milestoneId),
    qStr(milestone.taskId),
    milestone.epoch,
    qStr(milestone.gitSha),
    qStr(milestone.summary),
    qStr(milestone.openObligations),
    milestone.createdMs ?? Date.now(),
  ]);

/** Queries structured work/milestone handoff facts ordered newest-first, optionally filtered by taskId. */
export const queryWorkMilestones = async (
  session: LionRuntimeSession,
  taskId?: string
): Promise<readonly WorkMilestoneRow[]> => {
  const atom =
    taskId === undefined
      ? [
          "work/milestone",
          "?milestone_id",
          "?task_id",
          "?epoch",
          "?git_sha",
          "?summary",
          "?open_obligations",
          "?created_ms",
        ]
      : [
          "work/milestone",
          "?milestone_id",
          qStr(taskId),
          "?epoch",
          "?git_sha",
          "?summary",
          "?open_obligations",
          "?created_ms",
        ];
  const rows = await queryRows(session, ["query", atom]);
  return rows
    .map((r) => ({
      createdMs: Number(r.created_ms ?? 0),
      epoch: Number(r.epoch ?? 0),
      gitSha: String(r.git_sha ?? ""),
      milestoneId: String(r.milestone_id ?? ""),
      openObligations: String(r.open_obligations ?? ""),
      summary: String(r.summary ?? ""),
      taskId: taskId === undefined ? String(r.task_id ?? "") : taskId,
    }))
    .sort((a, b) => b.createdMs - a.createdMs);
};

/** Builds a bounded, zero-prose-drift successor context block seeded strictly from work/brief and latest work/milestone facts. */
export const buildMilestoneHandoffContext = (
  brief: WorkBriefRow | undefined,
  milestone: WorkMilestoneRow | undefined
): string => {
  const lines = [] as string[];
  if (brief !== undefined) {
    lines.push(
      `[work/brief ${brief.briefId} status=${brief.status}] scope=${brief.scopeSummary} | acceptance=${brief.acceptanceCmd}`
    );
  }
  if (milestone !== undefined) {
    lines.push(
      `[work/milestone ${milestone.milestoneId} e${milestone.epoch} sha=${milestone.gitSha.slice(0, 12)}] ${milestone.summary} | open=${milestone.openObligations.length > 0 ? milestone.openObligations : "none"}`
    );
  }
  return lines.join("\n");
};

/** Records a bubbled child subagent approval request in work/child_approval_request for non-delegable human operator decision. */
export const recordChildApprovalRequest = async (
  session: LionRuntimeSession,
  req: WorkChildApprovalRequestInput
): Promise<number> =>
  commitFactRev(session, [
    "work/child_approval_request",
    qStr(req.requestId),
    qStr(req.taskId),
    qStr(req.childRunId),
    qStr(req.callId),
    qStr(req.toolName),
    qStr(req.argsJson),
    req.requestedMs ?? Date.now(),
  ]);

/** Records a non-delegable human operator approval or denial decision for a bubbled child approval request (rejects self-approval and unknown requests). */
export const decideWorkChildApproval = async (
  session: LionRuntimeSession,
  requestId: string,
  decision: "approve" | "deny",
  decidedBy: string,
  note = ""
): Promise<number> => {
  const reqId = requestId.trim();
  const actor = decidedBy.trim();
  if (reqId.length === 0) {
    throw new Error("Missing requestId for child approval decision.");
  }
  if (actor.length === 0) {
    throw new Error("Missing decidedBy for child approval decision.");
  }
  const rows = await queryRows(session, [
    "query",
    [
      "work/child_approval_request",
      qStr(reqId),
      "?_tid",
      "?child_run_id",
      "?_cid",
      "?_tool",
      "?_args",
      "?_ts",
    ],
  ]);
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`Unknown work/child_approval_request: ${reqId}`);
  }
  const childRunId = String(row.child_run_id ?? "");
  if (actor === childRunId) {
    throw new Error(
      `Self-approval forbidden: child ${childRunId} cannot decide its own approval request.`
    );
  }
  const ts = Date.now();
  const res = await Effect.runPromise(
    session.commit([
      "fact",
      [
        "work/child_approval_decision",
        qStr(reqId),
        qStr(decision),
        qStr(actor),
        qStr(note),
        ts,
      ],
    ])
  );
  return Number(res.revision ?? session.revision);
};

/** Queries derived work/child_approval_pending rows ordered newest-first, optionally filtered by taskId. */
export const queryPendingChildApprovals = async (
  session: LionRuntimeSession,
  taskId?: string
): Promise<readonly WorkChildApprovalPendingRow[]> => {
  const atom =
    taskId === undefined
      ? [
          "work/child_approval_pending",
          "?request_id",
          "?task_id",
          "?child_run_id",
          "?call_id",
          "?tool_name",
          "?args_json",
          "?requested_ms",
        ]
      : [
          "work/child_approval_pending",
          "?request_id",
          qStr(taskId),
          "?child_run_id",
          "?call_id",
          "?tool_name",
          "?args_json",
          "?requested_ms",
        ];
  const rows = await queryRows(session, ["query", atom]);
  return rows
    .map((r) => ({
      argsJson: String(r.args_json ?? "{}"),
      callId: String(r.call_id ?? ""),
      childRunId: String(r.child_run_id ?? ""),
      requestId: String(r.request_id ?? ""),
      requestedMs: Number(r.requested_ms ?? 0),
      taskId: taskId === undefined ? String(r.task_id ?? "") : taskId,
      toolName: String(r.tool_name ?? ""),
    }))
    .sort((a, b) => b.requestedMs - a.requestedMs);
};

/** Queries recorded work/child_approval_decision facts ordered newest-first. */
export const queryChildApprovalDecisions = async (
  session: LionRuntimeSession
): Promise<readonly WorkChildApprovalDecisionRow[]> => {
  const rows = await queryRows(session, [
    "query",
    [
      "work/child_approval_decision",
      "?request_id",
      "?decision",
      "?decided_by",
      "?note",
      "?decided_ms",
    ],
  ]);
  return rows
    .map((r) => ({
      decidedBy: String(r.decided_by ?? ""),
      decidedMs: Number(r.decided_ms ?? 0),
      decision: String(r.decision ?? ""),
      note: String(r.note ?? ""),
      requestId: String(r.request_id ?? ""),
    }))
    .sort((a, b) => b.decidedMs - a.decidedMs);
};

/** Reads active operator work/task_expedite flags and the bounded consecutive expedited-claim streak from work/expedite_streak. */
export const queryExpediteState = async (
  session: LionRuntimeSession
): Promise<WorkExpediteState> => {
  const expeditedByTask = new Map() as Map<string, WorkExpediteEntry>;
  if (session.database.relations.has("work/task_expedite")) {
    const expRows = await queryRows(session, [
      "query",
      ["work/task_expedite", "?tid", "?active", "?reason", "?ts"],
    ]);
    for (const row of expRows) {
      if (Number(row.active ?? 0) === 1) {
        expeditedByTask.set(String(row.tid ?? ""), {
          reason: String(row.reason ?? "operator"),
          updatedAt: Number(row.ts ?? 0),
        });
      }
    }
  }
  let consecutiveExpedited = 0;
  if (session.database.relations.has("work/expedite_streak")) {
    const sRows = await queryRows(session, [
      "query",
      ["work/expedite_streak", qStr("global"), "?c", "?_ts"],
    ]);
    const sRow = sRows[0];
    if (sRow !== undefined) {
      consecutiveExpedited = Math.max(0, Number(sRow.c ?? 0));
    }
  }
  return { consecutiveExpedited, expeditedByTask };
};

/** Marks an existing work/task as operator-expedited (work/task_expedite active=1) under starvation-free bounded aging. */
export const expediteWorkTask = async (
  session: LionRuntimeSession,
  taskId: string,
  reason = "operator",
  nowMs: number | undefined = undefined
): Promise<number> => {
  const tid = taskId.trim();
  if (tid.length === 0) {
    throw new Error("Task ID is required to expedite a task.");
  }
  const tRows = await queryRows(session, [
    "query",
    ["work/task", qStr(tid), "?_t", "?_m", "?status", "?_c"],
  ]);
  if (tRows.length === 0) {
    throw new Error(`Unknown work/task: ${tid}`);
  }
  const cleanReason = reason.trim().slice(0, 200);
  const finalReason = cleanReason.length > 0 ? cleanReason : "operator";
  const ts = nowMs ?? Date.now();
  const forms: unknown[] = [];
  if (!session.database.relations.has("work/task_expedite")) {
    forms.push([
      "relation",
      "work/task_expedite",
      ["task_id", "active", "reason", "updated_at"],
      { certified: true, key: ["task_id"] },
    ]);
  }
  forms.push([
    "fact",
    ["work/task_expedite", qStr(tid), 1, qStr(finalReason), ts],
  ]);
  const res = await Effect.runPromise(session.commit(["begin", ...forms]));
  return Number(res.revision ?? session.revision);
};

/** Clears operator expedite priority on a work/task (work/task_expedite active=0), returning it to standard oldest-first FIFO order. */
export const unexpediteWorkTask = async (
  session: LionRuntimeSession,
  taskId: string,
  nowMs: number | undefined = undefined
): Promise<number> => {
  const tid = taskId.trim();
  if (tid.length === 0) {
    throw new Error("Task ID is required to unexpedite a task.");
  }
  const ts = nowMs ?? Date.now();
  const forms: unknown[] = [];
  if (!session.database.relations.has("work/task_expedite")) {
    forms.push([
      "relation",
      "work/task_expedite",
      ["task_id", "active", "reason", "updated_at"],
      { certified: true, key: ["task_id"] },
    ]);
  }
  forms.push([
    "fact",
    ["work/task_expedite", qStr(tid), 0, qStr("cleared"), ts],
  ]);
  const res = await Effect.runPromise(session.commit(["begin", ...forms]));
  return Number(res.revision ?? session.revision);
};

/** Maps legacy work/board_post kinds (status, human, verifier, watchdog) and canonical board/message kinds onto the canonical board/message kind vocabulary. */
export const normalizeWorkBoardKind = (rawKind: string): string => {
  const k = rawKind.trim().toLowerCase();
  return k === "note" ||
    k === "question" ||
    k === "answer" ||
    k === "handoff" ||
    k === "claim" ||
    k === "decision" ||
    k === "blocker" ||
    k === "proof" ||
    k === "alert" ||
    k === "resolution"
    ? k
    : k === "verifier"
      ? "decision"
      : k === "watchdog"
        ? "alert"
        : "note";
};

/** Resolves the canonical board/message channel from an optional explicit channel or canonical message kind. */
export const resolveWorkBoardChannel = (
  kind: string,
  explicitChannel?: string
): string => {
  const ch = (explicitChannel ?? "").trim().toLowerCase();
  if (ch.length > 0) {
    return ch;
  }
  return kind === "blocker" || kind === "alert"
    ? "blockers"
    : kind === "handoff"
      ? "handoffs"
      : kind === "proof"
        ? "proofs"
        : "coordination";
};
