// Generated from specs/metrics/ops-snapshot.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Read-only unified Mission Control snapshot collector aggregating Lion's shared SQLite WAL work queue, worker run reports, MAP-Elites research frontier, spend ledger, inbox, roadmap, and local git branches without fencing active writers.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { gitExec, isLocalPidAlive } from "./hot-reload.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { openSharedQueueSession, queryQueueStatus, queryWallClockExpiredLeaseTaskIds, type SharedQueueSessionHandle } from "./queue-cli.ts";
import { inspectResearchBranchDetail, type ResearchBranchDetail } from "./research-land.ts";
import { loadResearchRoadmap, type RoadmapCandidateItem } from "./research-promote.ts";
import { REPOSITORY } from "./sources.ts";
import { compareClaimableTasksFifo, dedupeMergeItemsByBranch, DEFAULT_MAX_CONSECUTIVE_EXPEDITED, extractTaskIdFromMergeItem, queryBoardPosts, queryChildApprovalDecisions, queryExpediteState, queryPendingChildApprovals, queryRows, queryVerificationGates, queryWorkBriefs, queryWorkMilestones, shouldYieldExpediteLane, type WorkBoardPostRow, type WorkBriefRow, type WorkChildApprovalDecisionRow, type WorkChildApprovalPendingRow, type WorkMilestoneRow, type WorkStalledTaskRow, type WorkVerificationGateRow } from "./work-queue.ts";
import type { BoardSnapshot } from "../../agent/src/board.ts";
import { collectOpsBoardFromSession } from "./ops-board.ts";
import { collectOpsAutonomyData, type OpsAutonomySnapshotSlice } from "./ops-autonomy-data.ts";
import { sanitizeBranchSegment } from "./worker-cli.ts";
import { type LiveFleetStateSnapshot, readLiveFleetSnapshot } from "./worker-fleet-live.ts";
import { classifyTaskQaSurfacePreview, collectOpsAlignmentSnapshot, type OpsAlignmentSummary } from "./ops-alignment.ts";
import { loadOpsEvalStatus, type OpsConductorStatus, type OpsDbHealth, type OpsSelfEvalStatus, readFrontierMatrix, readOpsConductorStatus, readOpsDbHealth } from "./ops-conductor.ts";
import { classifyWorkerBranchStatus, classifyWorkTaskLane, defaultMergeItemDiagnosticReason, isActiveMergeItemStatus, opsQueueDisplayGroup, type OpsTaskLane, workTaskLaneLabel } from "./ops-kernel.ts";
import { type OpsInboxItem, type OpsResearchBudget, type OpsResearchRunReport, type OpsScoutLeadItem, type OpsWorkerRunReport, readLatestScoutLeads, readResearchBudget, readResearchInbox, readResearchRunReports, readWorkerLogTail, readWorkerRunReports } from "./ops-snapshot-readers.ts";
import { collectGuardrailUtilityRows, type GuardrailUtilityRow } from "./worker-memory-loop.ts";
import { resolveGitCommonDir } from "./git-env.ts";
import { auditMemorySurface, readCoordSnapshot } from "@lionlang/cli/runtime";
import { dedupeActiveWorkers, dedupeManagedProcesses, type OpsLiveWorkerItem, type OpsManagedProcess } from "./ops-active-workers.ts";
import { type ExternalMergeQueueLockInfo, readExternalMergeQueueLock } from "./merge-queue-cli.ts";
import { querySqliteQueueSnapshot } from "./work-queue-sqlite.ts";
import { frictionEventDedupKey, isActiveAgentFrictionEvent, parseFrictionEventTaskId } from "./ops-autonomy-kernel.ts";

export type { ExternalMergeQueueLockInfo } from "./merge-queue-cli.ts";
export { dedupeActiveWorkers, dedupeManagedProcesses, type OpsLiveWorkerItem, type OpsManagedProcess, shouldReplaceLiveWorkerEntry, shouldReplaceManagedProcess } from "./ops-active-workers.ts";
export { isLocalPidAlive } from "./hot-reload.ts";
export { readResearchExplorerHtml } from "./research-self-review.ts";
export { resolveSharedWorkerRunsDir } from "./worker-cli.ts";
export { compareWorkerRunRecency, type OpsInboxItem, type OpsResearchBudget, type OpsResearchRunReport, type OpsScoutLeadItem, type OpsWorkerRunReport, parseWorkerRunFinishedAtMs, readLatestScoutLeads, readResearchInbox, readWorkerLogTail, readWorkerRunReports, resolveWorkerRunSortTimestampMs } from "./ops-snapshot-readers.ts";

export interface OpsTaskItem {
  readonly blockedBy: readonly string[];
  readonly createdAt: number;
  readonly expedited?: boolean | undefined;
  readonly expeditedAt?: number | undefined;
  readonly hasExpiredLease: boolean;
  readonly id: string;
  readonly isBlocked: boolean;
  readonly isClaimable: boolean;
  readonly leaseAgent: string | undefined;
  readonly leaseEpoch: number | undefined;
  readonly magnitude: string;
  readonly qaSurface?: string | undefined;
  readonly requiresManualQa?: boolean | undefined;
  readonly scheduleLane?: OpsTaskLane | undefined;
  readonly scheduleOrder?: number | undefined;
  readonly status: string;
  readonly title: string;
}

export interface OpsScopeLockItem {
  readonly agentId: string;
  readonly mode: string;
  readonly pathPrefix: string;
  readonly taskId: string;
}

export interface OpsMergeItem {
  readonly baseSha: string;
  readonly branch: string;
  readonly branchExists?: boolean | undefined;
  readonly commitsAhead?: number | undefined;
  readonly conflictedFiles?: readonly string[] | undefined;
  readonly epoch: number;
  readonly headSha: string;
  readonly id: string;
  readonly reason?: string | undefined;
  readonly rejectionReason?: string | undefined;
  readonly status: string;
  readonly supersededByMerged?: boolean | undefined;
}

export interface OpsTelemetryItem {
  readonly afi: number;
  readonly agentId: string;
  readonly costUsd: number;
  readonly hfi: number;
  readonly magnitude: string;
  readonly passed: boolean;
  readonly runId: string;
  readonly tokens: number;
  readonly turns: number;
}

export interface OpsFrictionItem {
  readonly agentId: string;
  readonly category: string;
  readonly id: string;
  readonly source: string;
  readonly summary: string;
  readonly turn: number;
}

export interface OpsFrontierMatrixRow {
  readonly counts: Readonly<Record<string, number>>;
  readonly domain: string;
  readonly total: number;
}

export interface OpsFrontierSummary {
  readonly coveredNiches: number;
  readonly domains: readonly string[];
  readonly levels: readonly string[];
  readonly rows: readonly OpsFrontierMatrixRow[];
  readonly totalNiches: number;
  readonly uncoveredNiches: number;
}

export interface OpsWorkerBranchDetail {
  readonly ahead: number;
  readonly branch: string;
  readonly status: "active-lease" | "orphan" | "queued-merge";
}

export interface OpsBranchSummary {
  readonly researchBranchDetails?: readonly ResearchBranchDetail[] | undefined;
  readonly researchBranches: readonly string[];
  readonly workerBranchDetails?: readonly OpsWorkerBranchDetail[] | undefined;
  readonly workerBranches: readonly string[];
}

export interface OpsPendingProposalItem {
  readonly id: string;
  readonly kind: string;
  readonly proposalKey: string;
  readonly status: string;
}

export interface OpsTraceMemorySummary {
  readonly attestationCount: number;
  readonly avgCacheHitPct: number;
  readonly avgModelMs: number;
  readonly avgReconcileMs: number;
  readonly avgToolMs: number;
  readonly cleanPassCount: number;
  readonly compiledWorkflowCount: number;
  readonly contaminatedPassCount: number;
  readonly demotedGuardrailCount: number;
  readonly flaggedDemoteCount: number;
  readonly guardrailCount: number;
  readonly guardrailUtility: readonly GuardrailUtilityRow[];
  readonly latencySampleCount: number;
  readonly pendingProposalCount: number;
  readonly pendingProposals: readonly OpsPendingProposalItem[];
  readonly proceduralCount: number;
  readonly semanticCount: number;
  readonly totalParallelReadCalls: number;
  readonly totalParallelReadWaves: number;
  readonly traceCount: number;
}

export interface OpsSnapshot {
  readonly alignment?: OpsAlignmentSummary | undefined;
  readonly autonomyData?: OpsAutonomySnapshotSlice | undefined;
  readonly board?: BoardSnapshot | undefined;
  readonly boardPosts?: readonly WorkBoardPostRow[] | undefined;
  readonly branches: OpsBranchSummary;
  readonly budget: OpsResearchBudget;
  readonly childApprovalDecisions?: readonly WorkChildApprovalDecisionRow[] | undefined;
  readonly claimableCount: number;
  readonly conductor?: OpsConductorStatus | undefined;
  readonly dbHealth?: OpsDbHealth | undefined;
  readonly expediteMaxStreak?: number | undefined;
  readonly expediteStreak?: number | undefined;
  readonly expediteYielding?: boolean | undefined;
  readonly externalMergeLock?: ExternalMergeQueueLockInfo | undefined;
  readonly fleetState?: LiveFleetStateSnapshot | undefined;
  readonly frictionEvents: readonly OpsFrictionItem[];
  readonly frontier: OpsFrontierSummary;
  readonly inboxItems: readonly OpsInboxItem[];
  readonly liveWorkers: readonly OpsLiveWorkerItem[];
  readonly mergeItems: readonly OpsMergeItem[];
  readonly milestones?: readonly WorkMilestoneRow[] | undefined;
  readonly pendingChildApprovals?: readonly WorkChildApprovalPendingRow[] | undefined;
  readonly processes: readonly OpsManagedProcess[];
  readonly researchRuns: readonly OpsResearchRunReport[];
  readonly roadmap: readonly RoadmapCandidateItem[];
  readonly roadmapLoaded: boolean;
  readonly scopeLocks: readonly OpsScopeLockItem[];
  readonly scoutLeads: readonly OpsScoutLeadItem[];
  readonly selfEval?: OpsSelfEvalStatus | undefined;
  readonly stalledTasks?: readonly WorkStalledTaskRow[] | undefined;
  readonly storePath: string;
  readonly tasks: readonly OpsTaskItem[];
  readonly telemetry: readonly OpsTelemetryItem[];
  readonly traceMemory?: OpsTraceMemorySummary | undefined;
  readonly updatedAt: string;
  readonly verificationGates?: readonly WorkVerificationGateRow[] | undefined;
  readonly workBriefs?: readonly WorkBriefRow[] | undefined;
  readonly workerRuns: readonly OpsWorkerRunReport[];
}

export const OPS_BRANCH_CACHE_TTL_MS: number = 15_000;

const GIT_DIR_INFO_CACHE: Map<string, { readonly commonDir: string; readonly gitDir: string }> = new Map<string, { readonly commonDir: string; readonly gitDir: string }>();

const BRANCH_OVERVIEW_CACHE: Map<string, { readonly expiresAtMs: number; readonly refSig: string; readonly summary: OpsBranchSummary }> = new Map<string, { readonly expiresAtMs: number; readonly refSig: string; readonly summary: OpsBranchSummary }>();

/** Clears the TTL + git-ref-invalidated Mission Control branch overview cache (used by tests and after explicit branch mutations). */
export const clearOpsBranchCache = (): void => {
  BRANCH_OVERVIEW_CACHE.clear();
  GIT_DIR_INFO_CACHE.clear();
};

const readGitRefSignature = (repoRoot: string): string => {
  let info: { readonly commonDir: string; readonly gitDir: string } | undefined = GIT_DIR_INFO_CACHE.get(repoRoot);
  if (info === undefined) {
    {
      const gdRes = gitExec(repoRoot, ["rev-parse", "--absolute-git-dir"]);
      const gd = gdRes.ok && (gdRes.stdout.length > 0) ? gdRes.stdout : join(repoRoot, ".git");
      const cd = resolveGitCommonDir(repoRoot) ?? gd;
      info = { "commonDir": cd, "gitDir": gd };
      GIT_DIR_INFO_CACHE.set(repoRoot, info);
    }
  }
  const paths = [join(info.gitDir, "HEAD"), join(info.commonDir, "packed-refs"), join(info.commonDir, "refs/heads"), join(info.commonDir, "refs/heads/main"), join(info.commonDir, "refs/heads/worker"), join(info.commonDir, "refs/heads/research/auto")];
  const parts = [] as string[];
  for (const p of paths) {
    try {
      {
        const st = statSync(p);
        parts.push(`${st.mtimeMs}:${st.size}`);
        if (st.isFile() && (st.size <= 256)) {
          parts.push((readFileSync(p, "utf8")).trim());
        }
      }
    } catch (stErr) {
      parts.push("-");
    }
  }
  return parts.join("|");
};

/** Reads local research/auto/* and worker/* branches with ahead counts, memoized via BRANCH_OVERVIEW_CACHE (15s TTL + git ref/HEAD + task/merge status invalidation) to avoid repeated git scans on active SSE ticks. */
export const readOpsBranches = (repoRoot: string, tasks: readonly OpsTaskItem[] = [], mergeItems: readonly OpsMergeItem[] = []): OpsBranchSummary => {
  const activeBranches = new Set<string>();
  for (const t of tasks) {
    if ((t.leaseAgent !== undefined) && (t.status !== "done")) {
      activeBranches.add(`worker/${sanitizeBranchSegment(t.id)}-e${t.leaseEpoch ?? 1}`);
    }
  }
  const queuedBranches = new Set<string>();
  for (const mi of mergeItems) {
    if (isActiveMergeItemStatus(mi.status)) {
      queuedBranches.add(mi.branch);
    }
  }
  const stateSig = `${readGitRefSignature(repoRoot)}##${((Array.from(activeBranches)).sort()).join(",")}##${((Array.from(queuedBranches)).sort()).join(",")}`;
  const nowMs = Date.now();
  const cached = BRANCH_OVERVIEW_CACHE.get(repoRoot);
  if ((cached !== undefined) && (cached.refSig === stateSig) && (nowMs < cached.expiresAtMs)) {
    return cached.summary;
  }
  const res = gitExec(repoRoot, ["branch", "--format=%(refname:short)"]);
  const researchBranches = [] as string[];
  const researchBranchDetails = [] as ResearchBranchDetail[];
  const workerBranches = [] as string[];
  const workerBranchDetails = [] as OpsWorkerBranchDetail[];
  if (res.ok) {
    for (const line of res.stdout.split("\n")) {
      {
        const b = line.trim();
        if (b.startsWith("research/auto/")) {
          {
            const rd = inspectResearchBranchDetail(repoRoot, b, queuedBranches.has(b));
            researchBranchDetails.push(rd);
            if (rd.ahead > 0) {
              researchBranches.push(b);
            }
          }
        }
        if (b.startsWith("worker/")) {
          {
            workerBranches.push(b);
            const cntRes = gitExec(repoRoot, ["rev-list", "--count", `main..${b}`]);
            const parsedAhead = cntRes.ok ? Number.parseInt(cntRes.stdout.trim(), 10) : 0;
            const ahead = Number.isFinite(parsedAhead) && (parsedAhead > 0) ? parsedAhead : 0;
            const st = classifyWorkerBranchStatus(activeBranches.has(b), queuedBranches.has(b));
            workerBranchDetails.push({ ahead, "branch": b, "status": st });
          }
        }
      }
    }
  }
  const summary = { researchBranchDetails, researchBranches, workerBranchDetails, workerBranches };
  BRANCH_OVERVIEW_CACHE.set(repoRoot, { "expiresAtMs": (nowMs + OPS_BRANCH_CACHE_TTL_MS), "refSig": stateSig, summary });
  return summary;
};

/** Collects a complete read-only Mission Control snapshot of Lion's work queue, active leases, scope locks, telemetry, friction events, worker runs, MAP-Elites frontier, research budget, inbox, roadmap, branches, and managed processes. */
export const collectOpsSnapshot = async (options: {
  readonly cachedRoadmap?: readonly RoadmapCandidateItem[] | undefined;
  readonly handle?: SharedQueueSessionHandle | undefined;
  readonly includeRoadmap?: boolean | undefined;
  readonly processes?: readonly OpsManagedProcess[] | undefined;
  readonly repoRoot?: string | undefined;
  readonly storePath?: string | undefined;
} = {}): Promise<OpsSnapshot> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const resolvedStore = resolveSharedProjectDbPath(repoRoot, options.storePath);
  const tasks = [] as OpsTaskItem[];
  let expediteStreak: number = 0;
  let expediteYielding: boolean = false;
  const scopeLocks = [] as OpsScopeLockItem[];
  const mergeItems = [] as OpsMergeItem[];
  const telemetry = [] as OpsTelemetryItem[];
  const frictionEvents = [] as OpsFrictionItem[];
  const boardPosts = [] as WorkBoardPostRow[];
  const stalledTasks = [] as WorkStalledTaskRow[];
  const workBriefs = [] as WorkBriefRow[];
  const verificationGates = [] as WorkVerificationGateRow[];
  const milestones = [] as WorkMilestoneRow[];
  const pendingChildApprovals = [] as WorkChildApprovalPendingRow[];
  const childApprovalDecisions = [] as WorkChildApprovalDecisionRow[];
  const hbRows = [] as Record<string, unknown>[];
  let boardSnapshot: BoardSnapshot | undefined = undefined as BoardSnapshot | undefined;
  let alignmentSnapshot: OpsAlignmentSummary | undefined = undefined as OpsAlignmentSummary | undefined;
  let autonomyData: OpsAutonomySnapshotSlice | undefined = undefined as OpsAutonomySnapshotSlice | undefined;
  let traceMemory: OpsTraceMemorySummary = { "attestationCount": 0, "cleanPassCount": 0, "compiledWorkflowCount": 0, "contaminatedPassCount": 0, "guardrailCount": 0, "pendingProposalCount": 0, "pendingProposals": [], "proceduralCount": 0, "semanticCount": 0, "traceCount": 0, "avgCacheHitPct": 0, "avgModelMs": 0, "avgReconcileMs": 0, "avgToolMs": 0, "demotedGuardrailCount": 0, "flaggedDemoteCount": 0, "guardrailUtility": [], "latencySampleCount": 0, "totalParallelReadCalls": 0, "totalParallelReadWaves": 0 };
  let claimableCount: number = 0;
  const ownedHandle = options.handle === undefined;
  const handle = options.handle !== undefined ? options.handle : (await openSharedQueueSession(repoRoot, resolvedStore, { "readOnly": true }));
  try {
    {
      if (!(ownedHandle)) {
        await Effect.runPromise(handle.session.syncReplica());
      }
      const qSnap = await queryQueueStatus(handle.session, handle.storePath);
      const blockRows = await queryRows(handle.session, ["query", ["work/blocks", "?blocker", "?blocked"]]);
      const blockedTaskRows = await queryRows(handle.session, ["query", ["work/blocked", "?id"]]);
      const telRows = await queryRows(handle.session, ["query", ["work/telemetry", "?run_id", "?agent", "?mag", "?turns", "?tokens", "?cost", "?afi", "?hfi", "?passed"]]);
      const fricRows = await queryRows(handle.session, ["query", ["work/friction_event", "?id", "?agent", "?source", "?category", "?summary", "?turn"]]);
      {
        const sqHbSnap = querySqliteQueueSnapshot(resolvedStore, Date.now());
        if (sqHbSnap.bootstrapped) {
          for (const sqHb of sqHbSnap.heartbeats) {
            hbRows.push(sqHb);
          }
        } else if (handle.session.database.relations.has("work/worker_heartbeat")) {
          {
            const rawHbs = await queryRows(handle.session, ["query", ["work/worker_heartbeat", "?agent", "?task", "?epoch", "?pid", "?branch", "?phase", "?updated_at"]]);
            for (const hbr of rawHbs) {
              hbRows.push(hbr);
            }
          }
        }
      }
      if (handle.session.database.relations.has("work/board_post")) {
        {
          const rawPosts = await queryBoardPosts(handle.session);
          for (const bp of rawPosts) {
            boardPosts.push(bp);
          }
        }
      }
      if (handle.session.database.relations.has("work/stalled_task")) {
        {
          const rawStalled = await queryRows(handle.session, ["query", ["work/stalled_task", "?task_id", "?agent_id", "?epoch", "?reason"]]);
          for (const sr of rawStalled) {
            stalledTasks.push({ "agentId": String((sr["agent_id"] ?? "")), "epoch": Number((sr["epoch"] ?? 0)), "reason": String((sr["reason"] ?? "")), "taskId": String((sr["task_id"] ?? "")) });
          }
        }
      }
      if (handle.session.database.relations.has("work/brief")) {
        {
          const rawBriefs = await queryWorkBriefs(handle.session);
          for (const brf of rawBriefs) {
            workBriefs.push(brf);
          }
        }
      }
      if (handle.session.database.relations.has("work/verification_gate")) {
        {
          const rawGates = await queryVerificationGates(handle.session);
          for (const vg of rawGates) {
            verificationGates.push(vg);
          }
        }
      }
      if (handle.session.database.relations.has("work/milestone")) {
        {
          const rawMs = await queryWorkMilestones(handle.session);
          for (const ms of rawMs) {
            milestones.push(ms);
          }
        }
      }
      if (handle.session.database.relations.has("work/child_approval_pending")) {
        {
          const rawPendingAppr = await queryPendingChildApprovals(handle.session);
          for (const pa of rawPendingAppr) {
            pendingChildApprovals.push(pa);
          }
        }
      }
      if (handle.session.database.relations.has("work/child_approval_decision")) {
        {
          const rawApprDecs = await queryChildApprovalDecisions(handle.session);
          for (const ad of rawApprDecs) {
            childApprovalDecisions.push(ad);
          }
        }
      }
      try {
        {
          const memAudit = auditMemorySurface(handle.session.database);
          const pendingProps = [] as OpsPendingProposalItem[];
          const propRel = handle.session.database.facts.get("curation_proposal");
          if (propRel !== undefined) {
            for (const prow of propRel.values()) {
              if ((prow[5] === "pending") && (pendingProps.length < 8)) {
                pendingProps.push({ "id": String(prow[0]), "kind": String(prow[2]), "proposalKey": String(prow[1]), "status": "pending" });
              }
            }
          }
          const utilRows = collectGuardrailUtilityRows(handle.session.database);
          const flaggedCount = (utilRows.filter(((u) => u.autoFlagged && !(u.demoted)))).length;
          const demotedCount = (utilRows.filter(((u) => u.demoted))).length;
          traceMemory = { "attestationCount": Number((memAudit["attestationCount"] ?? 0)), "cleanPassCount": Number((memAudit["cleanPassCount"] ?? 0)), "compiledWorkflowCount": Number((memAudit["compiledWorkflowCount"] ?? 0)), "contaminatedPassCount": Number((memAudit["contaminatedPassCount"] ?? 0)), "guardrailCount": Number((memAudit["guardrailCount"] ?? 0)), "pendingProposalCount": Number((memAudit["pendingProposalCount"] ?? 0)), "pendingProposals": pendingProps, "proceduralCount": Number((memAudit["proceduralCount"] ?? 0)), "semanticCount": Number((memAudit["semanticCount"] ?? 0)), "traceCount": Number((memAudit["traceCount"] ?? 0)), "avgCacheHitPct": 0, "avgModelMs": 0, "avgReconcileMs": 0, "avgToolMs": 0, "demotedGuardrailCount": demotedCount, "flaggedDemoteCount": flaggedCount, "guardrailUtility": utilRows, "latencySampleCount": 0, "totalParallelReadCalls": 0, "totalParallelReadWaves": 0 };
          boardSnapshot = collectOpsBoardFromSession(handle.session, handle.storePath);
        }
      } catch (tmErr) {
        undefined;
      }
      const depsByTask = new Map<string, string[]>();
      for (const br of blockRows) {
        {
          const blk = String((br["blocked"] ?? ""));
          const dep = String((br["blocker"] ?? ""));
          const arr = depsByTask.get(blk) ?? [];
          if ((dep.length > 0) && !(arr.includes(dep))) {
            arr.push(dep);
          }
          depsByTask.set(blk, arr);
        }
      }
      const blockedSet = new Set<string>();
      for (const b of blockedTaskRows) {
        blockedSet.add(String((b["id"] ?? "")));
      }
      const claimableSet = new Set<string>();
      const expState = await queryExpediteState(handle.session);
      expediteStreak = expState.consecutiveExpedited;
      const claimableOrderById = new Map<string, number>();
      let claimableRankIdx = 0;
      let hasNormalClaimable: boolean = false;
      for (const c of qSnap.claimable) {
        {
          claimableRankIdx += 1;
          if (c.expedited !== true) {
            hasNormalClaimable = true;
          }
          claimableSet.add(c.taskId);
          claimableOrderById.set(c.taskId, claimableRankIdx);
        }
      }
      expediteYielding = shouldYieldExpediteLane(expediteStreak, DEFAULT_MAX_CONSECUTIVE_EXPEDITED, hasNormalClaimable);
      claimableCount = qSnap.claimable.length;
      const leaseByTask = new Map<string, { readonly agent: string; readonly epoch: number }>();
      for (const l of qSnap.liveLeases) {
        leaseByTask.set(String((l["task_id"] ?? "")), { "agent": String((l["agent_id"] ?? "")), "epoch": Number((l["epoch"] ?? 0)) });
      }
      const expiredSet = new Set<string>();
      for (const wt of await queryWallClockExpiredLeaseTaskIds(handle.session)) {
        if (!(leaseByTask.has(wt))) {
          expiredSet.add(wt);
        }
      }
      const expiredLeaseByTask = new Map<string, { readonly agent: string; readonly epoch: number }>();
      for (const el of qSnap.expiredLeases) {
        {
          const etid = String((el["task_id"] ?? ""));
          expiredSet.add(etid);
          expiredLeaseByTask.set(etid, { "agent": String((el["agent_id"] ?? "")), "epoch": Number((el["epoch"] ?? 0)) });
        }
      }
      for (const t of qSnap.tasks) {
        {
          const tid = String((t["id"] ?? ""));
          const st = String((t["status"] ?? "open"));
          const liveLease = leaseByTask.get(tid);
          const lease = liveLease ?? (st === "claimed" ? expiredLeaseByTask.get(tid) : undefined);
          tasks.push({ "blockedBy": (depsByTask.get(tid) ?? []), "createdAt": Number((t["created_at"] ?? 0)), "hasExpiredLease": ((st === "claimed") && expiredSet.has(tid)), "id": tid, "isBlocked": blockedSet.has(tid), "isClaimable": claimableSet.has(tid), "leaseAgent": (lease !== undefined ? lease.agent : undefined), "leaseEpoch": (lease !== undefined ? lease.epoch : undefined), "magnitude": String((t["magnitude"] ?? "S")), "status": st, "qaSurface": (classifyTaskQaSurfacePreview(String((t["title"] ?? tid)), [])).surface, "requiresManualQa": (classifyTaskQaSurfacePreview(String((t["title"] ?? tid)), [])).requiresManualQa, "scheduleLane": workTaskLaneLabel(classifyWorkTaskLane(tid)), "expedited": expState.expeditedByTask.has(tid), "expeditedAt": (expState.expeditedByTask.get(tid))?.updatedAt, "scheduleOrder": claimableOrderById.get(tid), "title": String((t["title"] ?? tid)) });
        }
      }
      tasks.sort(((a: OpsTaskItem, b: OpsTaskItem) => {
  const ga = opsQueueDisplayGroup(a.status, a.isClaimable, a.hasExpiredLease);
  const gb = opsQueueDisplayGroup(b.status, b.isClaimable, b.hasExpiredLease);
  if (ga !== gb) {
    return ga - gb;
  }
  if (ga === 1) {
    {
      const oa = a.scheduleOrder ?? 1_000_000;
      const ob = b.scheduleOrder ?? 1_000_000;
      if (oa !== ob) {
        return oa - ob;
      }
    }
  }
  return compareClaimableTasksFifo(a.createdAt, a.id, b.createdAt, b.id);
}));
      try {
        alignmentSnapshot = await collectOpsAlignmentSnapshot(handle.session, tasks, workBriefs, childApprovalDecisions, repoRoot);
      } catch (alErr) {
        undefined;
      }
      try {
        autonomyData = await collectOpsAutonomyData(handle.session, resolvedStore, { "agentFrictionCount": countActiveAgentFriction(fricRows, tasks), "completedTasks": (tasks.filter(((t) => t.status === "done"))).length, "firstPassQaPct": (alignmentSnapshot !== undefined ? (alignmentSnapshot.firstPassQaPct ?? null) : null), "intentAlignmentPct": (alignmentSnapshot !== undefined ? (alignmentSnapshot.intentAlignmentPct ?? null) : null), "totalTasks": tasks.length }, repoRoot);
      } catch (_autoErr) {
        undefined;
      }
      for (const sl of qSnap.scopeLocks) {
        scopeLocks.push({ "agentId": String((sl["agent_id"] ?? "")), "mode": String((sl["mode"] ?? "write")), "pathPrefix": String((sl["path_prefix"] ?? "")), "taskId": String((sl["task_id"] ?? "")) });
      }
      try {
        const coordSnap = readCoordSnapshot(resolvedStore);
        for (const cl of coordSnap.locks) {
          if (!(scopeLocks.some(((ex) => (ex.agentId === cl.agentId) && (ex.pathPrefix === cl.path))))) {
            scopeLocks.push({ "agentId": cl.agentId, "mode": cl.mode, "pathPrefix": cl.path, "taskId": (cl.taskId.length > 0 ? cl.taskId : `session:${cl.branch}`) });
          }
        }
      } catch (_coordLockErr) {
        {

        }
      }
      const rejByBranch = new Map<string, { readonly conflictedFiles: readonly string[]; readonly reason: string }>();
      if (handle.session.database.relations.has("work/merge_rejection")) {
        {
          const rejRows = await queryRows(handle.session, ["query", ["work/merge_rejection", "?branch", "?_iid", "?_ep", "?reason", "?cf", "?_ts"]]);
          for (const rr of rejRows) {
            {
              const rbr = String((rr["branch"] ?? ""));
              const rsn = String((rr["reason"] ?? ""));
              const cfRaw = String((rr["cf"] ?? ""));
              const cfs = (cfRaw.trim()).length > 0 ? ((cfRaw.split(",")).map(((p: string) => p.trim()))).filter(((p: string) => p.length > 0)) : [];
              if (rbr.length > 0) {
                rejByBranch.set(rbr, { "conflictedFiles": cfs, "reason": rsn });
              }
            }
          }
        }
      }
      const dedupMerge = dedupeMergeItemsByBranch(qSnap.mergeItems.map(((mi: Record<string, unknown>) => ({ "baseSha": String((mi["base_sha"] ?? "")), "branch": String((mi["branch"] ?? "")), "epoch": Number((mi["epoch"] ?? 0)), "headSha": String((mi["head_sha"] ?? "")), "id": String((mi["id"] ?? "")), "status": String((mi["status"] ?? "queued")) }))));
      for (const mi of dedupMerge) {
        {
          const diag = mi.status === "rejected" ? rejByBranch.get(mi.branch) : undefined;
          mergeItems.push({ "baseSha": mi.baseSha, "branch": mi.branch, "conflictedFiles": ((diag !== undefined) && (diag.conflictedFiles.length > 0) ? diag.conflictedFiles : undefined), "epoch": mi.epoch, "headSha": mi.headSha, "id": mi.id, "rejectionReason": ((diag !== undefined) && (diag.reason.length > 0) ? diag.reason : undefined), "status": mi.status });
        }
      }
      for (const tr of telRows) {
        telemetry.push({ "afi": Number((tr["afi"] ?? 0)), "agentId": String((tr["agent"] ?? "")), "costUsd": Number((tr["cost"] ?? 0)), "hfi": Number((tr["hfi"] ?? 0)), "magnitude": String((tr["mag"] ?? "S")), "passed": (tr["passed"] === true), "runId": String((tr["run_id"] ?? "")), "tokens": Number((tr["tokens"] ?? 0)), "turns": Number((tr["turns"] ?? 0)) });
      }
      for (const fr of fricRows) {
        frictionEvents.push({ "agentId": String((fr["agent"] ?? "")), "category": String((fr["category"] ?? "")), "id": String((fr["id"] ?? "")), "source": String((fr["source"] ?? "agent")), "summary": String((fr["summary"] ?? "")), "turn": Number((fr["turn"] ?? 0)) });
      }
      if (ownedHandle) {
        handle.close();
      }
    }
  } catch (err) {
    {
      if (ownedHandle) {
        handle.close();
      }
      throw err;
    }
  }
  let roadmap: readonly RoadmapCandidateItem[] = options.cachedRoadmap ?? [];
  let roadmapLoaded: boolean = options.cachedRoadmap !== undefined;
  if (options.includeRoadmap === true) {
    try {
      {
        const rm = loadResearchRoadmap(repoRoot);
        roadmap = rm.items;
        roadmapLoaded = true;
      }
    } catch (rmErr) {
      undefined;
    }
  }
  const branches = readOpsBranches(repoRoot, tasks, mergeItems);
  const taskStatusById = new Map<string, string>();
  const taskExpiredById = new Map<string, boolean>();
  for (const ti of tasks) {
    {
      taskStatusById.set(ti.id, ti.status);
      taskExpiredById.set(ti.id, ti.hasExpiredLease);
    }
  }
  const workerAheadMap = new Map<string, number>();
  for (const bd of branches.workerBranchDetails ?? []) {
    workerAheadMap.set(bd.branch, bd.ahead);
  }
  const resBranchSet = new Set<string>(branches.researchBranches);
  const extraAheadCache = new Map<string, { readonly ahead: number; readonly exists: boolean }>();
  const mergedBranchSet = new Set<string>();
  for (const mi of mergeItems) {
    if (mi.status === "merged") {
      mergedBranchSet.add(mi.branch);
    }
  }
  const enrichedMergeItems = [] as OpsMergeItem[];
  for (const mi of mergeItems) {
    {
      const mbr = mi.branch;
      let bExists: boolean = false;
      let cAhead: number = 0;
      if (workerAheadMap.has(mbr)) {
        {
          bExists = true;
          cAhead = workerAheadMap.get(mbr) ?? 0;
        }
      } else if (resBranchSet.has(mbr)) {
        {
          bExists = true;
          const cachedRes = extraAheadCache.get(mbr);
          if (cachedRes !== undefined) {
            cAhead = cachedRes.ahead;
          } else {
            {
              const cntR = gitExec(repoRoot, ["rev-list", "--count", `main..${mbr}`]);
              const pA = cntR.ok ? Number.parseInt(cntR.stdout.trim(), 10) : 0;
              const aVal = Number.isFinite(pA) && (pA > 0) ? pA : 0;
              extraAheadCache.set(mbr, { "ahead": aVal, "exists": true });
              cAhead = aVal;
            }
          }
        }
      } else if (!(mbr.startsWith("worker/")) && !(mbr.startsWith("research/auto/")) && (mbr.length > 0)) {
        {
          const cachedEx = extraAheadCache.get(mbr);
          if (cachedEx !== undefined) {
            {
              bExists = cachedEx.exists;
              cAhead = cachedEx.ahead;
            }
          } else {
            {
              const exOk = (gitExec(repoRoot, ["rev-parse", "--verify", `refs/heads/${mbr}`])).ok;
              let exAhead: number = 0;
              if (exOk) {
                {
                  const cntE = gitExec(repoRoot, ["rev-list", "--count", `main..${mbr}`]);
                  const pE = cntE.ok ? Number.parseInt(cntE.stdout.trim(), 10) : 0;
                  exAhead = Number.isFinite(pE) && (pE > 0) ? pE : 0;
                }
              }
              extraAheadCache.set(mbr, { "ahead": exAhead, "exists": exOk });
              bExists = exOk;
              cAhead = exAhead;
            }
          }
        }
      }
      const superseded = (mi.status === "rejected") && mergedBranchSet.has(mbr);
      let reason: string | undefined = undefined;
      if (mi.status === "rejected") {
        {
          const tid = extractTaskIdFromMergeItem(mi.id, mbr);
          const parentDone = (tid !== undefined) && (taskStatusById.get(tid) === "done");
          if (superseded) {
            reason = "Superseded — branch already landed on main";
          } else if (bExists && (cAhead <= 0)) {
            reason = "Already landed on main (0 commits ahead)";
          } else if (!(bExists)) {
            reason = parentDone ? "Already landed on main (branch deleted)" : (mbr.startsWith("worker/resolve-ok-") ? "Historical test fixture (branch deleted)" : "Branch deleted / superseded");
          } else {
            {
              const frMatch = frictionEvents.find(((fr: OpsFrictionItem) => ((fr.category === "task-reopened") || (fr.category === "task-retrying")) && (fr.summary.includes(mbr) || ((tid !== undefined) && (fr.id === `fr-reopen-${tid}-e${mi.epoch}`)))));
              if (frMatch !== undefined) {
                {
                  const cleanSum = frMatch.summary.replace(`:${mbr}`, "");
                  reason = `${cleanSum} (+${cAhead} commit${(cAhead === 1 ? ")" : "s)")}`;
                }
              } else {
                reason = `Merge/validation rejected (+${cAhead} commit${(cAhead === 1 ? ")" : "s)")}`;
              }
            }
          }
        }
      } else {
        {
          const defaultReason = defaultMergeItemDiagnosticReason(mi.status);
          if (defaultReason.length > 0) {
            reason = defaultReason;
          }
        }
      }
      enrichedMergeItems.push({ "baseSha": mi.baseSha, "branch": mbr, "branchExists": bExists, "commitsAhead": cAhead, "conflictedFiles": mi.conflictedFiles, "epoch": mi.epoch, "headSha": mi.headSha, "id": mi.id, reason, "rejectionReason": mi.rejectionReason, "status": mi.status, "supersededByMerged": superseded });
    }
  }
  const rawLiveWorkers = [] as OpsLiveWorkerItem[];
  const deadHbEpochByTask = new Map<string, number>();
  const terminalHbEpochByTask = new Map<string, number>();
  for (const hbr of hbRows) {
    {
      const ph = String((hbr["phase"] ?? "stopped"));
      const tid = String((hbr["task"] ?? ""));
      const hbEpoch = Number((hbr["epoch"] ?? 1));
      const rawPid = Number((hbr["pid"] ?? 0));
      const pidOpt = rawPid > 0 ? rawPid : undefined;
      const alive = pidOpt !== undefined ? isLocalPidAlive(pidOpt) : true;
      if (!(alive) || (ph === "stopped")) {
        if (hbEpoch > (terminalHbEpochByTask.get(tid) ?? -1)) {
          terminalHbEpochByTask.set(tid, hbEpoch);
        }
      }
      if (!(alive)) {
        {
          if (hbEpoch > (deadHbEpochByTask.get(tid) ?? -1)) {
            deadHbEpochByTask.set(tid, hbEpoch);
          }
          continue;
        }
      }
      if (ph === "stopped") {
        continue;
      }
      const tst = taskStatusById.get(tid);
      if ((tst === "done") || (tst === "awaiting_qa") || (taskExpiredById.get(tid) === true)) {
        continue;
      }
      rawLiveWorkers.push({ "agentId": String((hbr["agent"] ?? "worker")), "alive": true, "branch": String((hbr["branch"] ?? "")), "epoch": hbEpoch, "logTail": readWorkerLogTail(repoRoot, tid, hbEpoch, 80, resolvedStore), "phase": ph, "pid": pidOpt, "source": "heartbeat", "taskId": tid, "updatedAtMs": Number((hbr["updated_at"] ?? 0)) });
    }
  }
  const filteredLiveWorkers = rawLiveWorkers.filter(((w: OpsLiveWorkerItem) => w.epoch > (terminalHbEpochByTask.get(w.taskId) ?? -1)));
  for (const ti of tasks) {
    if ((ti.status === "claimed") && !(ti.hasExpiredLease) && (ti.leaseAgent !== undefined) && ((deadHbEpochByTask.get(ti.id) ?? -1) < (ti.leaseEpoch ?? 1))) {
      {
        const ep = ti.leaseEpoch ?? 1;
        const matchedBranch = branches.workerBranches.find(((b: string) => b.includes(ti.id)));
        filteredLiveWorkers.push({ "agentId": ti.leaseAgent, "alive": true, "branch": (matchedBranch ?? `worker/${ti.id}-e${ep}`), "epoch": ep, "logTail": readWorkerLogTail(repoRoot, ti.id, ep, 80, resolvedStore), "phase": "running", "pid": undefined, "source": "lease", "taskId": ti.id, "updatedAtMs": ti.createdAt });
      }
    }
  }
  const dedupedProcesses = dedupeManagedProcesses((options.processes ?? []));
  const liveWorkers = dedupeActiveWorkers(filteredLiveWorkers, dedupedProcesses);
  const dbRevision = options.handle !== undefined ? options.handle.session.revision : 0;
  const workerRuns = readWorkerRunReports(repoRoot, resolvedStore);
  {
    let latN: number = 0;
    let sumModel: number = 0;
    let sumTool: number = 0;
    let sumRec: number = 0;
    let sumCache: number = 0;
    let cacheN: number = 0;
    let sumWaves: number = 0;
    let sumCalls: number = 0;
    for (const wr of workerRuns) {
      {
        if (wr.agentLatency !== undefined) {
          {
            latN += 1;
            sumModel += (wr.agentLatency.modelMs ?? 0);
            sumTool += (wr.agentLatency.toolMs ?? 0);
            sumRec += (wr.agentLatency.reconcileMs ?? 0);
            sumWaves += (wr.agentLatency.parallelReadWaves ?? 0);
            sumCalls += (wr.agentLatency.parallelReadCalls ?? 0);
          }
        }
        if (((typeof wr.cacheHitPct) === "number") && (wr.cacheHitPct > 0)) {
          {
            cacheN += 1;
            sumCache += wr.cacheHitPct;
          }
        }
      }
    }
    if ((latN > 0) || (cacheN > 0)) {
      traceMemory = { ...(traceMemory), "avgCacheHitPct": cacheN > 0 ? (Math.round(((sumCache / cacheN) * 10)) / 10) : 0, "avgModelMs": latN > 0 ? Math.round((sumModel / latN)) : 0, "avgReconcileMs": latN > 0 ? Math.round((sumRec / latN)) : 0, "avgToolMs": latN > 0 ? Math.round((sumTool / latN)) : 0, "latencySampleCount": latN, "totalParallelReadCalls": sumCalls, "totalParallelReadWaves": sumWaves };
    }
  }
  return { "alignment": alignmentSnapshot, autonomyData, boardPosts, branches, "budget": readResearchBudget(repoRoot), childApprovalDecisions, claimableCount, "fleetState": readLiveFleetSnapshot(repoRoot, resolvedStore, (tasks.filter(((t: OpsTaskItem) => (t.status === "done") || (t.status === "awaiting_qa")))).map(((t: OpsTaskItem) => t.id))), frictionEvents, "frontier": readFrontierMatrix(repoRoot), "inboxItems": readResearchInbox(repoRoot), liveWorkers, "mergeItems": enrichedMergeItems, milestones, pendingChildApprovals, "processes": dedupedProcesses, "researchRuns": (readResearchRunReports(repoRoot, resolvedStore)).map(((r: OpsResearchRunReport) => r.ok && (r.phase !== "merged") && (r.phase !== "landed") && mergedBranchSet.has(r.branchName) && !(resBranchSet.has(r.branchName)) ? { ...(r), "landedOnMain": true, "merged": true, "phase": "merged" } : r)), roadmap, roadmapLoaded, scopeLocks, "scoutLeads": readLatestScoutLeads(repoRoot), stalledTasks, "storePath": resolvedStore, tasks, telemetry, traceMemory, "updatedAt": (new Date()).toISOString(), verificationGates, workBriefs, workerRuns, "board": boardSnapshot, "conductor": readOpsConductorStatus(repoRoot, resolvedStore), "selfEval": loadOpsEvalStatus(repoRoot, resolvedStore), "dbHealth": readOpsDbHealth(repoRoot, resolvedStore, dbRevision), "expediteMaxStreak": DEFAULT_MAX_CONSECUTIVE_EXPEDITED, expediteStreak, expediteYielding, "externalMergeLock": readExternalMergeQueueLock(repoRoot, resolvedStore) };
};

/** Counts deduplicated active unresolved agent friction events (excluding done tasks, retired non-quarantined task-quarantined rows, and duplicate reopen+failure pairs for the same task+epoch) while keeping full frictionEvents intact for audit. */
export const countActiveAgentFriction = (fricRows: readonly Record<string, unknown>[], tasks: readonly OpsTaskItem[]): number => {
  const statusById = new Map<string, string>();
  for (const t of tasks) {
    statusById.set(t.id, t.status);
  }
  const seen = new Set<string>();
  for (const fr of fricRows) {
    {
      const frId = String((fr["id"] ?? ""));
      const frSource = String((fr["source"] ?? "agent"));
      const frCat = String((fr["category"] ?? ""));
      const taskId = parseFrictionEventTaskId(frId);
      const taskStatus = taskId.length > 0 ? (statusById.get(taskId) ?? "") : "";
      if (isActiveAgentFrictionEvent(frSource, frCat, taskStatus)) {
        seen.add(frictionEventDedupKey(frId, frCat));
      }
    }
  }
  return seen.size;
};
