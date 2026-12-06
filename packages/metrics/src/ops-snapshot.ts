// Generated from specs/metrics/ops-snapshot.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Read-only unified Mission Control snapshot collector aggregating Lion's shared SQLite WAL work queue, worker run reports, MAP-Elites research frontier, spend ledger, inbox, roadmap, and local git branches without fencing active writers.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { readCoordSnapshot } from "../../cli/src/agent-coord-sqlite.ts";
import { auditMemorySurface } from "../../cli/src/mcp-memory-tools.ts";
import { gitExec, isLocalPidAlive } from "./hot-reload.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { openSharedQueueSession, queryQueueStatus, queryWallClockExpiredLeaseTaskIds, type SharedQueueSessionHandle } from "./queue-cli.ts";
import { inspectResearchBranchDetail, type ResearchBranchDetail } from "./research-land.ts";
import { defaultResearchLedgerPath, readResearchLedgerSnapshot } from "./research-ledger.ts";
import { loadResearchRoadmap, type RoadmapCandidateItem } from "./research-promote.ts";
import { extractVerdictExcerpt } from "./research-quality-kernel.ts";
import { loadResearchCharter, todayCompactUtc } from "./research-runner.ts";
import { resolveSharedResearchRunsDir } from "./research-self-review.ts";
import { REPOSITORY } from "./sources.ts";
import { compareClaimableTasksFifo, dedupeMergeItemsByBranch, extractTaskIdFromMergeItem, queryBoardPosts, queryChildApprovalDecisions, queryPendingChildApprovals, queryRows, queryVerificationGates, queryWorkBriefs, queryWorkMilestones, type WorkBoardPostRow, type WorkBriefRow, type WorkChildApprovalDecisionRow, type WorkChildApprovalPendingRow, type WorkMilestoneRow, type WorkStalledTaskRow, type WorkVerificationGateRow } from "./work-queue.ts";
import type { BoardSnapshot } from "../../agent/src/board.ts";
import { collectOpsBoardFromSession } from "./ops-board.ts";
import { resolveSharedWorkerRunsDir, sanitizeBranchSegment } from "./worker-cli.ts";
import { type LiveFleetStateSnapshot, readLiveFleetSnapshot } from "./worker-fleet-live.ts";
import { classifyTaskQaSurfacePreview, collectOpsAlignmentSnapshot, type OpsAlignmentSummary } from "./ops-alignment.ts";
import { loadOpsEvalStatus, type OpsConductorStatus, type OpsDbHealth, type OpsSelfEvalStatus, readFrontierMatrix, readOpsConductorStatus, readOpsDbHealth } from "./ops-conductor.ts";
import { classifyWorkTaskLane, opsQueueDisplayGroup, type OpsTaskLane, workTaskLaneLabel } from "./ops-kernel.ts";

export { isLocalPidAlive } from "./hot-reload.ts";
export { readResearchExplorerHtml } from "./research-self-review.ts";

export interface OpsTaskItem {
  readonly blockedBy: readonly string[];
  readonly createdAt: number;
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

export interface OpsWorkerRunReport {
  readonly afi: number;
  readonly agentId: string;
  readonly blogUrls: readonly string[];
  readonly branch: string;
  readonly changedFiles: readonly string[];
  readonly costUsd: number;
  readonly epoch: number;
  readonly error: string | undefined;
  readonly finalText: string;
  readonly id: string;
  readonly magnitude: string;
  readonly missingDeliverables: readonly string[];
  readonly ok: boolean;
  readonly resumedFromBranch: string | undefined;
  readonly selfRepairs?: number | undefined;
  readonly taskId: string;
  readonly taskTitle: string | undefined;
  readonly tokens: number;
  readonly turns: number;
  readonly wipSaved: boolean;
}

export interface OpsManagedProcess {
  readonly command: string;
  readonly exitCode: number | null;
  readonly id: string;
  readonly kind: "digest" | "merge-queue" | "research" | "scout" | "worker";
  readonly logLines: readonly string[];
  readonly pid: number | undefined;
  readonly startedAt: string;
  readonly status: "exited" | "running" | "stopped";
}

export interface OpsInboxItem {
  readonly addedAt: string;
  readonly branchName?: string | undefined;
  readonly domain: string;
  readonly id: string;
  readonly level: string;
  readonly notes: string;
  readonly qualityScore?: string | undefined;
  readonly relatedUrls?: readonly string[] | undefined;
  readonly runId?: string | undefined;
  readonly status?: string | undefined;
  readonly title: string;
  readonly url: string;
}

export interface OpsResearchRunReport {
  readonly autoPromotedCount?: number | undefined;
  readonly branchDeleted?: boolean | undefined;
  readonly branchName: string;
  readonly candidatesCount: number;
  readonly changedFiles: readonly string[];
  readonly closedObligationsCount: number;
  readonly commitSha: string;
  readonly completedAt: string;
  readonly costCents: number;
  readonly costUsd: number;
  readonly criticApplied?: boolean | undefined;
  readonly domain: string;
  readonly error: string | undefined;
  readonly explorerAvailable?: boolean | undefined;
  readonly externalPublishersCount: number;
  readonly failingGates: readonly string[];
  readonly id: string;
  readonly landedOnMain?: boolean | undefined;
  readonly leadId: string;
  readonly level: string;
  readonly liveCapProbesCount: number;
  readonly merged?: boolean | undefined;
  readonly mergedSha?: string | undefined;
  readonly ok: boolean;
  readonly passedCount: number;
  readonly phase?: string | undefined;
  readonly promotedTaskIds?: readonly string[] | undefined;
  readonly relatedUrls?: readonly string[] | undefined;
  readonly repairAttempted: boolean;
  readonly reportMarkdown: string;
  readonly selfReviewApproved?: boolean | undefined;
  readonly selfReviewDepthScore?: number | undefined;
  readonly selfReviewSummary?: string | undefined;
  readonly selfReviewVerdict?: string | undefined;
  readonly slug: string;
  readonly title: string;
  readonly tokens: number;
  readonly totalCount: number;
  readonly turns: number;
  readonly url: string;
  readonly verdictSummary: string;
  readonly wipSaved: boolean;
}

export interface OpsScoutLeadItem {
  readonly domain: string;
  readonly id: string;
  readonly level: string;
  readonly source: string;
  readonly title: string;
  readonly url: string;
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

export interface OpsResearchBudget {
  readonly dailyCapCents: number;
  readonly dateCompact: string;
  readonly spentTodayCents: number;
  readonly spentWeekCents: number;
  readonly weeklyCapCents: number;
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

export interface OpsLiveWorkerItem {
  readonly agentId: string;
  readonly alive: boolean;
  readonly branch: string;
  readonly epoch: number;
  readonly logTail: readonly string[];
  readonly phase: string;
  readonly pid: number | undefined;
  readonly source: "heartbeat" | "lease";
  readonly taskId: string;
  readonly updatedAtMs: number;
}

export interface OpsPendingProposalItem {
  readonly id: string;
  readonly kind: string;
  readonly proposalKey: string;
  readonly status: string;
}

export interface OpsTraceMemorySummary {
  readonly attestationCount: number;
  readonly cleanPassCount: number;
  readonly compiledWorkflowCount: number;
  readonly contaminatedPassCount: number;
  readonly guardrailCount: number;
  readonly pendingProposalCount: number;
  readonly pendingProposals: readonly OpsPendingProposalItem[];
  readonly proceduralCount: number;
  readonly semanticCount: number;
  readonly traceCount: number;
}

export interface OpsSnapshot {
  readonly alignment?: OpsAlignmentSummary | undefined;
  readonly board?: BoardSnapshot | undefined;
  readonly boardPosts?: readonly WorkBoardPostRow[] | undefined;
  readonly branches: OpsBranchSummary;
  readonly budget: OpsResearchBudget;
  readonly childApprovalDecisions?: readonly WorkChildApprovalDecisionRow[] | undefined;
  readonly claimableCount: number;
  readonly conductor?: OpsConductorStatus | undefined;
  readonly dbHealth?: OpsDbHealth | undefined;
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

const readWorkerRunReports = (repoRoot: string, storePath: string | undefined = undefined): readonly OpsWorkerRunReport[] => {
  const sharedDir = resolveSharedWorkerRunsDir(repoRoot, storePath);
  const legacyDir = join(repoRoot, ".cache/worker-runs");
  const dirs = sharedDir === legacyDir ? [sharedDir] : [sharedDir, legacyDir];
  const seenIds = new Set<string>();
  const out = [] as OpsWorkerRunReport[];
  for (const dir of dirs) {
    {
      if (!(existsSync(dir))) {
        continue;
      }
      const files = ((readdirSync(dir)).filter(((f: string) => f.endsWith(".json") && (f !== "fleet-state.json")))).sort();
      for (const f of (files.slice(-25)).reverse()) {
        try {
          {
            const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, unknown>;
            const tid = String((raw["taskId"] ?? f));
            const ep = Number((raw["epoch"] ?? 1));
            const rid = `${tid}-e${ep}`;
            if (seenIds.has(rid)) {
              continue;
            }
            seenIds.add(rid);
            out.push({ "afi": Number((raw["afi"] ?? 0)), "agentId": String((raw["agentId"] ?? "worker")), "blogUrls": (Array.isArray(raw["blogUrls"]) ? ((raw["blogUrls"] as unknown[])).map(((x: unknown) => String(x))) : []), "branch": String((raw["branch"] ?? "")), "changedFiles": (Array.isArray(raw["changedFiles"]) ? ((raw["changedFiles"] as unknown[])).map(((x: unknown) => String(x))) : []), "costUsd": Number((raw["costUsd"] ?? 0)), "epoch": ep, "error": ((typeof raw["error"]) === "string" ? (raw["error"] as string) : undefined), "finalText": String((raw["finalText"] ?? "")), "id": rid, "magnitude": String((raw["magnitude"] ?? "S")), "missingDeliverables": (Array.isArray(raw["missingDeliverables"]) ? ((raw["missingDeliverables"] as unknown[])).map(((x: unknown) => String(x))) : []), "ok": (raw["ok"] === true), "resumedFromBranch": ((typeof raw["resumedFromBranch"]) === "string" ? (raw["resumedFromBranch"] as string) : undefined), "selfRepairs": Number((raw["selfRepairs"] ?? 0)), "taskId": tid, "taskTitle": ((typeof raw["taskTitle"]) === "string" ? (raw["taskTitle"] as string) : undefined), "tokens": Number((raw["tokens"] ?? 0)), "turns": Number((raw["turns"] ?? 0)), "wipSaved": (raw["wipSaved"] === true) });
          }
        } catch (parseErr) {
          undefined;
        }
      }
    }
  }
  return out.slice(0, 25);
};

const readResearchRunReports = (repoRoot: string, storePath: string | undefined = undefined): readonly OpsResearchRunReport[] => {
  const sharedDir = resolveSharedResearchRunsDir(repoRoot, storePath);
  const legacyDir = join(repoRoot, ".cache/research-runs");
  const dirs = sharedDir === legacyDir ? [sharedDir] : [sharedDir, legacyDir];
  const seenIds = new Set<string>();
  const out = [] as OpsResearchRunReport[];
  for (const dir of dirs) {
    {
      if (!(existsSync(dir))) {
        continue;
      }
      const files = ((readdirSync(dir)).filter(((f: string) => f.endsWith(".json")))).sort();
      for (const f of (files.slice(-20)).reverse()) {
        try {
          {
            const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, unknown>;
            const runIdVal = String((raw["id"] ?? f));
            if (seenIds.has(runIdVal)) {
              continue;
            }
            seenIds.add(runIdVal);
            const audit = (raw["audit"] ?? {  }) as Record<string, unknown>;
            const metrics = (raw["metrics"] ?? {  }) as Record<string, unknown>;
            const sc = (audit["scorecard"] ?? (raw["scorecard"] ?? {  })) as Record<string, unknown>;
            const scGates = Array.isArray(sc["gates"]) ? (sc["gates"] as readonly Record<string, unknown>[]) : [];
            const gatePassedCount = (scGates.filter(((g: Record<string, unknown>) => g["passed"] === true))).length;
            const gateFailingList = (scGates.filter(((g: Record<string, unknown>) => g["passed"] !== true))).map(((g: Record<string, unknown>) => String((g["id"] ?? ""))));
            const repMd = String((raw["reportMarkdown"] ?? ""));
            const rawVerdict = String((raw["verdictSummary"] ?? ""));
            const cleanVerdict = repMd.length > 0 ? extractVerdictExcerpt(repMd) : rawVerdict;
            const expOnDisk = existsSync(join(dir, `${runIdVal}.explorer.html`));
            const srObj = ((typeof raw["selfReview"]) === "object") && (raw["selfReview"] !== null) ? (raw["selfReview"] as Record<string, unknown>) : undefined;
            out.push({ "autoPromotedCount": Number((raw["autoPromotedCount"] ?? 0)), "branchDeleted": (raw["branchDeleted"] === true), "branchName": String((raw["branchName"] ?? "")), "candidatesCount": Number((audit["candidatesCount"] ?? (metrics["candidateCount"] ?? 0))), "changedFiles": (Array.isArray(raw["changedFiles"]) ? ((raw["changedFiles"] as unknown[])).map(((x: unknown) => String(x))) : []), "closedObligationsCount": Number((audit["closedObligationsCount"] ?? (metrics["closedObligations"] ?? 0))), "commitSha": String((raw["commitSha"] ?? "")), "completedAt": String((raw["completedAt"] ?? (raw["finishedAt"] ?? ""))), "costCents": Number((raw["costCents"] ?? 0)), "costUsd": Number((raw["costUsd"] ?? 0)), "criticApplied": (raw["criticApplied"] === true), "domain": String((raw["domain"] ?? "")), "error": ((typeof raw["error"]) === "string" ? (raw["error"] as string) : undefined), "explorerAvailable": ((raw["explorerAvailable"] === true) || expOnDisk), "externalPublishersCount": Number((audit["externalPublishersCount"] ?? (metrics["distinctPublishers"] ?? 0))), "failingGates": (Array.isArray(sc["failingGates"]) ? ((sc["failingGates"] as unknown[])).map(((x: unknown) => String(x))) : gateFailingList), "id": runIdVal, "landedOnMain": ((raw["landedOnMain"] === true) || (raw["phase"] === "landed")), "leadId": String((raw["leadId"] ?? "")), "level": String((raw["level"] ?? "system")), "liveCapProbesCount": Number((audit["liveCapProbesCount"] ?? (metrics["liveProbeCount"] ?? 0))), "merged": ((raw["merged"] === true) || (raw["landedOnMain"] === true) || (raw["phase"] === "merged") || (raw["phase"] === "landed")), "mergedSha": ((typeof raw["mergedSha"]) === "string" ? (raw["mergedSha"] as string) : undefined), "ok": (raw["ok"] === true), "passedCount": Number((sc["passedCount"] ?? (scGates.length > 0 ? gatePassedCount : 0))), "phase": ((typeof raw["phase"]) === "string" ? (((raw["phase"] as string)).startsWith("staged") ? "staged" : (raw["phase"] as string)) : (raw["ok"] === true ? "landed" : "failed")), "promotedTaskIds": (Array.isArray(raw["promotedTaskIds"]) ? ((raw["promotedTaskIds"] as unknown[])).map(((x: unknown) => String(x))) : []), "relatedUrls": (Array.isArray(raw["relatedUrls"]) ? ((raw["relatedUrls"] as unknown[])).map(((x: unknown) => String(x))) : []), "repairAttempted": ((raw["repairAttempted"] === true) || (Number((raw["repairAttempts"] ?? 0)) > 0)), "reportMarkdown": repMd, "selfReviewApproved": ((typeof raw["selfReviewApproved"]) === "boolean" ? (raw["selfReviewApproved"] as boolean) : (srObj !== undefined ? (srObj["approved"] === true) : undefined)), "selfReviewDepthScore": ((typeof raw["selfReviewDepthScore"]) === "number" ? (raw["selfReviewDepthScore"] as number) : ((srObj !== undefined) && ((typeof srObj["depthScore"]) === "number") ? (srObj["depthScore"] as number) : undefined)), "selfReviewSummary": ((typeof raw["selfReviewSummary"]) === "string" ? (raw["selfReviewSummary"] as string) : ((srObj !== undefined) && ((typeof srObj["summary"]) === "string") ? (srObj["summary"] as string) : undefined)), "selfReviewVerdict": ((typeof raw["selfReviewVerdict"]) === "string" ? (raw["selfReviewVerdict"] as string) : ((srObj !== undefined) && ((typeof srObj["verdict"]) === "string") ? (srObj["verdict"] as string) : undefined)), "slug": String((raw["slug"] ?? "")), "title": String((raw["title"] ?? "")), "tokens": Number((raw["tokens"] ?? 0)), "totalCount": Number((sc["totalCount"] ?? (scGates.length > 0 ? scGates.length : 12))), "turns": Number((raw["turns"] ?? 0)), "url": String((raw["url"] ?? "")), "verdictSummary": cleanVerdict, "wipSaved": (raw["wipSaved"] === true) });
          }
        } catch (parseErr) {
          undefined;
        }
      }
    }
  }
  return out;
};

/** Reads persisted harvested leads from .cache/research-scout/latest-harvest.json written by bun run research-scout harvest. */
export const readLatestScoutLeads = (repoRoot: string): readonly OpsScoutLeadItem[] => {
  const harvestPath = join(repoRoot, ".cache/research-scout/latest-harvest.json");
  if (!(existsSync(harvestPath))) {
    return [];
  }
  const out = [] as OpsScoutLeadItem[];
  try {
    {
      const parsed = JSON.parse(readFileSync(harvestPath, "utf8")) as { readonly leads?: readonly Record<string, unknown>[] };
      for (const raw of parsed.leads ?? []) {
        out.push({ "domain": String((raw["domain"] ?? "pl_compilers")), "id": String((raw["id"] ?? "lead")), "level": String((raw["level"] ?? "system")), "source": String((raw["channel"] ?? "scout")), "title": String((raw["title"] ?? "")), "url": String((raw["url"] ?? "")) });
      }
    }
  } catch (scoutErr) {
    undefined;
  }
  return out;
};

/** Reads research/inbox.json entries cleanly, returning an empty list when absent. */
export const readResearchInbox = (repoRoot: string): readonly OpsInboxItem[] => {
  const inboxPath = join(repoRoot, "research/inbox.json");
  if (!(existsSync(inboxPath))) {
    return [];
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(inboxPath, "utf8")) as { readonly items?: readonly Record<string, unknown>[] };
      const rawItems = parsed.items ?? [];
      const out = [] as OpsInboxItem[];
      let idx: number = 0;
      for (const item of rawItems) {
        {
          idx += 1;
          out.push({ "addedAt": String((item["addedAt"] ?? "")), "branchName": ((typeof item["branchName"]) === "string" ? (item["branchName"] as string) : undefined), "domain": String((item["domain"] ?? "pl_compilers")), "id": String((item["id"] ?? `inbox-${idx}`)), "level": String((item["level"] ?? "system")), "notes": String(((item["notes"] ?? item["note"]) ?? "")), "qualityScore": ((typeof item["qualityScore"]) === "string" ? (item["qualityScore"] as string) : undefined), "relatedUrls": (Array.isArray(item["relatedUrls"]) ? ((item["relatedUrls"] as unknown[])).map(((x: unknown) => String(x))) : undefined), "runId": ((typeof item["runId"]) === "string" ? (item["runId"] as string) : undefined), "status": ((typeof item["status"]) === "string" ? (item["status"] as string) : undefined), "title": String(((item["title"] ?? item["url"]) ?? "Untitled lead")), "url": String((item["url"] ?? "")) });
        }
      }
      return out;
    }
  } catch (err) {
    return [];
  }
};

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
      const cdRes = gitExec(repoRoot, ["rev-parse", "--git-common-dir"]);
      const gd = gdRes.ok && (gdRes.stdout.length > 0) ? gdRes.stdout : join(repoRoot, ".git");
      const rawCd = cdRes.ok && (cdRes.stdout.length > 0) ? cdRes.stdout : gd;
      const cd = rawCd.startsWith("/") ? rawCd : join(repoRoot, rawCd);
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
    if ((mi.status === "queued") || (mi.status === "testing")) {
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
            const st = (activeBranches.has(b) ? "active-lease" : (queuedBranches.has(b) ? "queued-merge" : "orphan")) as "active-lease" | "orphan" | "queued-merge";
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

const readResearchBudget = (repoRoot: string): OpsResearchBudget => {
  const dateCompact = todayCompactUtc();
  let dailyCapCents: number = 1200;
  let weeklyCapCents: number = 10_000;
  let spentTodayCents: number = 0;
  let spentWeekCents: number = 0;
  try {
    {
      const charter = loadResearchCharter(repoRoot);
      dailyCapCents = charter.budget.dailyMaxCents;
      weeklyCapCents = charter.budget.weeklyMaxCents;
      const snap = readResearchLedgerSnapshot(defaultResearchLedgerPath(repoRoot), dateCompact, charter.budget.circuitBreakerWindow);
      spentTodayCents = snap.spentTodayCents;
      spentWeekCents = snap.spentWeekCents;
    }
  } catch (budgetErr) {
    undefined;
  }
  return { dailyCapCents, dateCompact, spentTodayCents, spentWeekCents, weeklyCapCents };
};

/** Reads the last maxLines lines from shared <git-common-dir>/lion-worker-runs/<sanitized-task>-e<epoch>.log (falling back to legacy .cache/worker-runs/) so Mission Control streams live logs across every linked git worktree. */
export const readWorkerLogTail = (repoRoot: string, taskId: string, epoch: number, maxLines: number = 80, storePath: string | undefined = undefined): readonly string[] => {
  const safeId = ((taskId.toLowerCase()).replace(/[^a-z0-9._-]+/g, "-")).replace(/^-+|-+$/g, "");
  const slug = safeId.length > 0 ? safeId : "task";
  const logFile = `${slug}-e${epoch}.log`;
  const sharedLogPath = join(resolveSharedWorkerRunsDir(repoRoot, storePath), logFile);
  const legacyLogPath = join(repoRoot, ".cache/worker-runs", logFile);
  const logPath = existsSync(sharedLogPath) ? sharedLogPath : legacyLogPath;
  if (!(existsSync(logPath))) {
    return [];
  }
  try {
    {
      const lines = ((readFileSync(logPath, "utf8")).split("\n")).filter(((ln: string) => (ln.trim()).length > 0));
      const lim = maxLines > 0 ? maxLines : 80;
      return lines.length > lim ? lines.slice((lines.length - lim)) : lines;
    }
  } catch (tailErr) {
    return [];
  }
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
  let traceMemory: OpsTraceMemorySummary = { "attestationCount": 0, "cleanPassCount": 0, "compiledWorkflowCount": 0, "contaminatedPassCount": 0, "guardrailCount": 0, "pendingProposalCount": 0, "pendingProposals": [], "proceduralCount": 0, "semanticCount": 0, "traceCount": 0 };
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
      if (handle.session.database.relations.has("work/worker_heartbeat")) {
        {
          const rawHbs = await queryRows(handle.session, ["query", ["work/worker_heartbeat", "?agent", "?task", "?epoch", "?pid", "?branch", "?phase", "?updated_at"]]);
          for (const hbr of rawHbs) {
            hbRows.push(hbr);
          }
        }
      }
      if (handle.session.database.relations.has("work/board_post")) {
        {
          const rawPosts = await queryBoardPosts(handle.session);
          for (const bp of rawPosts.slice(0, 25)) {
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
          for (const brf of rawBriefs.slice(0, 20)) {
            workBriefs.push(brf);
          }
        }
      }
      if (handle.session.database.relations.has("work/verification_gate")) {
        {
          const rawGates = await queryVerificationGates(handle.session);
          for (const vg of rawGates.slice(0, 20)) {
            verificationGates.push(vg);
          }
        }
      }
      if (handle.session.database.relations.has("work/milestone")) {
        {
          const rawMs = await queryWorkMilestones(handle.session);
          for (const ms of rawMs.slice(0, 20)) {
            milestones.push(ms);
          }
        }
      }
      if (handle.session.database.relations.has("work/child_approval_pending")) {
        {
          const rawPendingAppr = await queryPendingChildApprovals(handle.session);
          for (const pa of rawPendingAppr.slice(0, 20)) {
            pendingChildApprovals.push(pa);
          }
        }
      }
      if (handle.session.database.relations.has("work/child_approval_decision")) {
        {
          const rawApprDecs = await queryChildApprovalDecisions(handle.session);
          for (const ad of rawApprDecs.slice(0, 20)) {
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
          traceMemory = { "attestationCount": Number((memAudit["attestationCount"] ?? 0)), "cleanPassCount": Number((memAudit["cleanPassCount"] ?? 0)), "compiledWorkflowCount": Number((memAudit["compiledWorkflowCount"] ?? 0)), "contaminatedPassCount": Number((memAudit["contaminatedPassCount"] ?? 0)), "guardrailCount": Number((memAudit["guardrailCount"] ?? 0)), "pendingProposalCount": Number((memAudit["pendingProposalCount"] ?? 0)), "pendingProposals": pendingProps, "proceduralCount": Number((memAudit["proceduralCount"] ?? 0)), "semanticCount": Number((memAudit["semanticCount"] ?? 0)), "traceCount": Number((memAudit["traceCount"] ?? 0)) };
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
      const claimableOrderById = new Map<string, number>();
      let claimableRankIdx = 0;
      for (const c of qSnap.claimable) {
        {
          claimableRankIdx += 1;
          claimableSet.add(c.taskId);
          claimableOrderById.set(c.taskId, claimableRankIdx);
        }
      }
      claimableCount = qSnap.claimable.length;
      const leaseByTask = new Map<string, { readonly agent: string; readonly epoch: number }>();
      for (const l of qSnap.liveLeases) {
        leaseByTask.set(String((l["task_id"] ?? "")), { "agent": String((l["agent_id"] ?? "")), "epoch": Number((l["epoch"] ?? 0)) });
      }
      const expiredSet = new Set<string>();
      for (const wt of await queryWallClockExpiredLeaseTaskIds(handle.session)) {
        expiredSet.add(wt);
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
          tasks.push({ "blockedBy": (depsByTask.get(tid) ?? []), "createdAt": Number((t["created_at"] ?? 0)), "hasExpiredLease": ((st === "claimed") && expiredSet.has(tid)), "id": tid, "isBlocked": blockedSet.has(tid), "isClaimable": claimableSet.has(tid), "leaseAgent": (lease !== undefined ? lease.agent : undefined), "leaseEpoch": (lease !== undefined ? lease.epoch : undefined), "magnitude": String((t["magnitude"] ?? "S")), "status": st, "qaSurface": (classifyTaskQaSurfacePreview(String((t["title"] ?? tid)), [])).surface, "requiresManualQa": (classifyTaskQaSurfacePreview(String((t["title"] ?? tid)), [])).requiresManualQa, "scheduleLane": workTaskLaneLabel(classifyWorkTaskLane(tid)), "scheduleOrder": claimableOrderById.get(tid), "title": String((t["title"] ?? tid)) });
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
        alignmentSnapshot = await collectOpsAlignmentSnapshot(handle.session, tasks, workBriefs, childApprovalDecisions);
      } catch (alErr) {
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
          const diag = rejByBranch.get(mi.branch);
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
              const frMatch = frictionEvents.find(((fr: OpsFrictionItem) => ((fr.category === "task-reopened") || (fr.category === "task-quarantined")) && (fr.summary.includes(mbr) || ((tid !== undefined) && ((fr.id === `fr-reopen-${tid}-e${mi.epoch}`) || (fr.id === `fr-quarantine-${tid}-e${mi.epoch}`))))));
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
      }
      enrichedMergeItems.push({ "baseSha": mi.baseSha, "branch": mbr, "branchExists": bExists, "commitsAhead": cAhead, "conflictedFiles": mi.conflictedFiles, "epoch": mi.epoch, "headSha": mi.headSha, "id": mi.id, reason, "rejectionReason": mi.rejectionReason, "status": mi.status, "supersededByMerged": superseded });
    }
  }
  const liveWorkers = [] as OpsLiveWorkerItem[];
  const seenWorkerTasks = new Set<string>();
  const deadHbEpochByTask = new Map<string, number>();
  for (const hbr of hbRows) {
    {
      const ph = String((hbr["phase"] ?? "stopped"));
      const tid = String((hbr["task"] ?? ""));
      const hbEpoch = Number((hbr["epoch"] ?? 1));
      const rawPid = Number((hbr["pid"] ?? 0));
      const pidOpt = rawPid > 0 ? rawPid : undefined;
      const alive = pidOpt !== undefined ? isLocalPidAlive(pidOpt) : true;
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
      if ((tst === "done") || (taskExpiredById.get(tid) === true)) {
        continue;
      }
      seenWorkerTasks.add(tid);
      liveWorkers.push({ "agentId": String((hbr["agent"] ?? "worker")), "alive": true, "branch": String((hbr["branch"] ?? "")), "epoch": hbEpoch, "logTail": readWorkerLogTail(repoRoot, tid, hbEpoch, 80, resolvedStore), "phase": ph, "pid": pidOpt, "source": "heartbeat", "taskId": tid, "updatedAtMs": Number((hbr["updated_at"] ?? 0)) });
    }
  }
  for (const ti of tasks) {
    if ((ti.status === "claimed") && !(ti.hasExpiredLease) && (ti.leaseAgent !== undefined) && !(seenWorkerTasks.has(ti.id)) && ((deadHbEpochByTask.get(ti.id) ?? -1) < (ti.leaseEpoch ?? 1))) {
      {
        const ep = ti.leaseEpoch ?? 1;
        const matchedBranch = branches.workerBranches.find(((b: string) => b.includes(ti.id)));
        seenWorkerTasks.add(ti.id);
        liveWorkers.push({ "agentId": ti.leaseAgent, "alive": true, "branch": (matchedBranch ?? `worker/${ti.id}-e${ep}`), "epoch": ep, "logTail": readWorkerLogTail(repoRoot, ti.id, ep, 80, resolvedStore), "phase": "running", "pid": undefined, "source": "lease", "taskId": ti.id, "updatedAtMs": ti.createdAt });
      }
    }
  }
  liveWorkers.sort(((a: OpsLiveWorkerItem, b: OpsLiveWorkerItem) => (`${a.agentId}:${a.taskId}`).localeCompare(`${b.agentId}:${b.taskId}`)));
  const dbRevision = options.handle !== undefined ? options.handle.session.revision : 0;
  return { "alignment": alignmentSnapshot, boardPosts, branches, "budget": readResearchBudget(repoRoot), childApprovalDecisions, claimableCount, "fleetState": readLiveFleetSnapshot(repoRoot, resolvedStore), frictionEvents, "frontier": readFrontierMatrix(repoRoot), "inboxItems": readResearchInbox(repoRoot), liveWorkers, "mergeItems": enrichedMergeItems, milestones, pendingChildApprovals, "processes": (options.processes ?? []), "researchRuns": (readResearchRunReports(repoRoot, resolvedStore)).map(((r: OpsResearchRunReport) => r.ok && (r.phase !== "merged") && (r.phase !== "landed") && mergedBranchSet.has(r.branchName) && !(resBranchSet.has(r.branchName)) ? { ...(r), "landedOnMain": true, "merged": true, "phase": "merged" } : r)), roadmap, roadmapLoaded, scopeLocks, "scoutLeads": readLatestScoutLeads(repoRoot), stalledTasks, "storePath": resolvedStore, tasks, telemetry, traceMemory, "updatedAt": (new Date()).toISOString(), verificationGates, workBriefs, "workerRuns": readWorkerRunReports(repoRoot, resolvedStore), "board": boardSnapshot, "conductor": readOpsConductorStatus(repoRoot, resolvedStore), "selfEval": loadOpsEvalStatus(repoRoot, resolvedStore), "dbHealth": readOpsDbHealth(repoRoot, resolvedStore, dbRevision) };
};
