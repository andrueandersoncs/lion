/**
 * Acyclic filesystem, report, and git-branch collector helpers for Lion Mission Control snapshots (worker runs, research runs, scout leads, inbox, budget, worker log tails, and cached local branch overviews).
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gitExec, resolveGitCommonDir } from "./git-env.ts";
import {
  classifyWorkerBranchStatus,
  isActiveMergeItemStatus,
  type OpsTaskLane,
  type OpsTone,
} from "./ops-kernel.ts";
import { remainingBudgetCents } from "./research-budget-kernel.ts";
import { readMergedResearchInboxRecords } from "./research-execute-helpers.ts";
import {
  inspectResearchBranchDetail,
  type ResearchBranchDetail,
} from "./research-land.ts";
import {
  defaultResearchLedgerPath,
  readResearchLedgerSnapshot,
} from "./research-ledger.ts";
import { extractVerdictExcerpt } from "./research-quality-kernel.ts";
import { loadResearchCharter, todayCompactUtc } from "./research-runner.ts";
import {
  computeCharterYieldCooldownMs,
  computeYieldBreakerRemainingMs,
  evaluateRunnerCycleAllowance,
  resolveEffectiveResearchAllowance,
} from "./research-runner-kernel.ts";
import { resolveSharedResearchRunsDir } from "./research-self-review.ts";
import {
  resolveSharedWorkerRunsDir,
  sanitizeBranchSegment,
} from "./worker-cli.ts";

export interface OpsWorkerRunReport {
  readonly afi: number;
  readonly agentId: string;
  readonly agentLatency?:
    | {
        readonly modelMs: number;
        readonly parallelReadCalls: number;
        readonly parallelReadWaves: number;
        readonly reconcileMs: number;
        readonly toolMs: number;
        readonly totalTurns: number;
      }
    | undefined;
  readonly blogUrls: readonly string[];
  readonly branch: string;
  readonly cacheHitPct?: number | undefined;
  readonly changedFiles: readonly string[];
  readonly contrastiveDistillEligible?: boolean | undefined;
  readonly costUsd: number;
  readonly epoch: number;
  readonly error: string | undefined;
  readonly finalText: string;
  readonly finishedAt?: string | undefined;
  readonly id: string;
  readonly magnitude: string;
  readonly missingDeliverables: readonly string[];
  readonly mtimeMs?: number | undefined;
  readonly ok: boolean;
  readonly resumedFromBranch: string | undefined;
  readonly selfRepairs?: number | undefined;
  readonly taskId: string;
  readonly taskTitle: string | undefined;
  readonly tokens: number;
  readonly turns: number;
  readonly wipSaved: boolean;
}

export interface OpsInboxItem {
  readonly addedAt: string;
  readonly branchName?: string | undefined;
  readonly domain: string;
  readonly id: string;
  readonly lastAttemptAt?: string | undefined;
  readonly lastError?: string | undefined;
  readonly level: string;
  readonly notes: string;
  readonly qualityScore?: string | undefined;
  readonly relatedUrls?: readonly string[] | undefined;
  readonly retryCount?: number | undefined;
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
  readonly mtimeMs?: number | undefined;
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

export interface OpsResearchBudget {
  readonly allowance?: string | undefined;
  readonly dailyCapCents: number;
  readonly dateCompact: string;
  readonly recentPromotions?: readonly number[] | undefined;
  readonly remainingTodayCents?: number | undefined;
  readonly remainingWeekCents?: number | undefined;
  readonly runsToday?: number | undefined;
  readonly runsWeek?: number | undefined;
  readonly spentTodayCents: number;
  readonly spentWeekCents: number;
  readonly tokensToday?: number | undefined;
  readonly tokensWeek?: number | undefined;
  readonly weeklyCapCents: number;
  readonly yieldBreakerRetryInMs?: number | undefined;
  readonly yieldBreakerTripped?: boolean | undefined;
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
  readonly requiresLiveQa?: boolean | undefined;
  readonly scheduleLane?: OpsTaskLane | undefined;
  readonly scheduleLaneTone?: OpsTone | undefined;
  readonly scheduleOrder?: number | undefined;
  readonly status: string;
  readonly statusTone?: OpsTone | undefined;
  readonly title: string;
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

export const OPS_BRANCH_CACHE_TTL_MS: number = 15_000;

const GIT_DIR_INFO_CACHE: Map<
  string,
  { readonly commonDir: string; readonly gitDir: string }
> = new Map<string, { readonly commonDir: string; readonly gitDir: string }>();

const BRANCH_OVERVIEW_CACHE: Map<
  string,
  {
    readonly expiresAtMs: number;
    readonly refSig: string;
    readonly summary: OpsBranchSummary;
  }
> = new Map<
  string,
  {
    readonly expiresAtMs: number;
    readonly refSig: string;
    readonly summary: OpsBranchSummary;
  }
>();

/** Resolves the effective non-negative sort timestamp (ms) for a worker run report, preferring positive finishedAtMs over filesystem mtimeMs. */
export const resolveWorkerRunSortTimestampMs = (
  finishedAtMs: number,
  mtimeMs: number
): number => {
  if (finishedAtMs > 0) {
    return finishedAtMs;
  }
  if (mtimeMs > 0) {
    return mtimeMs;
  }
  return 0;
};

/** Total-order newest-first comparator for worker run reports: strictly prefers higher effective timestamp (finishedAtMs or mtimeMs), then lower directory rank (shared before legacy), then deterministic tieBreak. */
export const compareWorkerRunRecency = (
  aFinishedAtMs: number,
  aMtimeMs: number,
  bFinishedAtMs: number,
  bMtimeMs: number,
  aDirRank: number,
  bDirRank: number,
  tieBreak: number
): number => {
  if (
    resolveWorkerRunSortTimestampMs(aFinishedAtMs, aMtimeMs) >
    resolveWorkerRunSortTimestampMs(bFinishedAtMs, bMtimeMs)
  ) {
    return -1;
  }
  if (
    resolveWorkerRunSortTimestampMs(aFinishedAtMs, aMtimeMs) <
    resolveWorkerRunSortTimestampMs(bFinishedAtMs, bMtimeMs)
  ) {
    return 1;
  }
  if (aDirRank < bDirRank) {
    return -1;
  }
  if (aDirRank > bDirRank) {
    return 1;
  }
  if (tieBreak < 0) {
    return -1;
  }
  if (tieBreak > 0) {
    return 1;
  }
  return 0;
};

/** Parses an optional finishedAt/completedAt timestamp (epoch ms number or ISO-8601 string) into positive epoch milliseconds, returning 0 when absent or invalid. */
export const parseWorkerRunFinishedAtMs = (rawVal: unknown): number => {
  if (typeof rawVal === "number") {
    return Number.isFinite(rawVal) && (rawVal as number) > 0
      ? (rawVal as number)
      : 0;
  }
  if (typeof rawVal === "string") {
    const trimmed = (rawVal as string).trim();
    if (trimmed.length === 0) {
      return 0;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
};

export const readWorkerRunReports = (
  repoRoot: string,
  storePath: string | undefined = undefined
): readonly OpsWorkerRunReport[] => {
  const sharedDir = resolveSharedWorkerRunsDir(repoRoot, storePath);
  const legacyDir = join(repoRoot, ".cache/worker-runs");
  const dirs = sharedDir === legacyDir ? [sharedDir] : [sharedDir, legacyDir];
  const candidates = [] as {
    readonly dirRank: number;
    readonly file: string;
    readonly finishedAtMs: number;
    readonly mtimeMs: number;
    readonly report: OpsWorkerRunReport;
  }[];
  let dirRank = 0;
  for (const dir of dirs) {
    const currentDirRank = dirRank;
    dirRank += 1;
    if (!existsSync(dir)) {
      continue;
    }
    const files = readdirSync(dir).filter(
      (f: string) => f.endsWith(".json") && f !== "fleet-state.json"
    );
    for (const f of files) {
      try {
        const fullPath = join(dir, f);
        const rawMtime = statSync(fullPath).mtimeMs;
        const mtimeMs =
          Number.isFinite(rawMtime) && rawMtime > 0 ? rawMtime : 0;
        const raw = JSON.parse(readFileSync(fullPath, "utf8")) as Record<
          string,
          unknown
        >;
        const tid = String(raw["taskId"] ?? f);
        const ep = Number(raw["epoch"] ?? 1);
        const rid = `${tid}-e${ep}`;
        const rawFinished = raw["finishedAt"] ?? raw["completedAt"];
        const finishedAtMs = parseWorkerRunFinishedAtMs(rawFinished);
        const finishedAt =
          finishedAtMs > 0
            ? typeof rawFinished === "string"
              ? (rawFinished as string).trim()
              : new Date(finishedAtMs).toISOString()
            : undefined;
        candidates.push({
          dirRank: currentDirRank,
          file: f,
          finishedAtMs,
          mtimeMs,
          report: {
            afi: Number(raw["afi"] ?? 0),
            agentId: String(raw["agentId"] ?? "worker"),
            blogUrls: Array.isArray(raw["blogUrls"])
              ? (raw["blogUrls"] as unknown[]).map((x: unknown) => String(x))
              : [],
            branch: String(raw["branch"] ?? ""),
            changedFiles: Array.isArray(raw["changedFiles"])
              ? (raw["changedFiles"] as unknown[]).map((x: unknown) =>
                  String(x)
                )
              : [],
            costUsd: Number(raw["costUsd"] ?? 0),
            epoch: ep,
            error:
              typeof raw["error"] === "string"
                ? (raw["error"] as string)
                : undefined,
            finalText: String(raw["finalText"] ?? ""),
            finishedAt,
            id: rid,
            magnitude: String(raw["magnitude"] ?? "S"),
            missingDeliverables: Array.isArray(raw["missingDeliverables"])
              ? (raw["missingDeliverables"] as unknown[]).map((x: unknown) =>
                  String(x)
                )
              : [],
            mtimeMs: mtimeMs > 0 ? mtimeMs : undefined,
            ok: raw["ok"] === true,
            resumedFromBranch:
              typeof raw["resumedFromBranch"] === "string"
                ? (raw["resumedFromBranch"] as string)
                : undefined,
            selfRepairs: Number(raw["selfRepairs"] ?? 0),
            taskId: tid,
            taskTitle:
              typeof raw["taskTitle"] === "string"
                ? (raw["taskTitle"] as string)
                : undefined,
            tokens: Number(raw["tokens"] ?? 0),
            turns: Number(raw["turns"] ?? 0),
            wipSaved: raw["wipSaved"] === true,
            agentLatency:
              raw["agentLatency"] !== undefined && raw["agentLatency"] !== null
                ? (raw["agentLatency"] as {
                    readonly modelMs: number;
                    readonly parallelReadCalls: number;
                    readonly parallelReadWaves: number;
                    readonly reconcileMs: number;
                    readonly toolMs: number;
                    readonly totalTurns: number;
                  })
                : undefined,
            cacheHitPct:
              typeof raw["cacheHitPct"] === "number"
                ? (raw["cacheHitPct"] as number)
                : undefined,
            contrastiveDistillEligible:
              raw["contrastiveDistillEligible"] === true,
          },
        });
      } catch (parseErr) {
        undefined;
      }
    }
  }
  candidates.sort(
    (
      a: {
        readonly dirRank: number;
        readonly file: string;
        readonly finishedAtMs: number;
        readonly mtimeMs: number;
        readonly report: OpsWorkerRunReport;
      },
      b: {
        readonly dirRank: number;
        readonly file: string;
        readonly finishedAtMs: number;
        readonly mtimeMs: number;
        readonly report: OpsWorkerRunReport;
      }
    ) =>
      compareWorkerRunRecency(
        a.finishedAtMs,
        a.mtimeMs,
        b.finishedAtMs,
        b.mtimeMs,
        a.dirRank,
        b.dirRank,
        b.file.localeCompare(a.file)
      )
  );
  const seenIds = new Set<string>();
  const out = [] as OpsWorkerRunReport[];
  for (const cand of candidates) {
    if (seenIds.has(cand.report.id)) {
      continue;
    }
    seenIds.add(cand.report.id);
    out.push(cand.report);
  }
  return out;
};

/** Reads research run reports from shared and legacy directories, sorting newest-first by completedAt/finishedAt (falling back to mtimeMs), then directory rank, then descending filename, and deduplicating by id. */
export const readResearchRunReports = (
  repoRoot: string,
  storePath: string | undefined = undefined
): readonly OpsResearchRunReport[] => {
  const sharedDir = resolveSharedResearchRunsDir(repoRoot, storePath);
  const legacyDir = join(repoRoot, ".cache/research-runs");
  const dirs = sharedDir === legacyDir ? [sharedDir] : [sharedDir, legacyDir];
  const candidates = [] as {
    readonly completedAtMs: number;
    readonly dirRank: number;
    readonly file: string;
    readonly mtimeMs: number;
    readonly report: OpsResearchRunReport;
  }[];
  let dirRank = 0;
  for (const dir of dirs) {
    const currentDirRank = dirRank;
    dirRank += 1;
    if (!existsSync(dir)) {
      continue;
    }
    const files = readdirSync(dir).filter((f: string) => f.endsWith(".json"));
    for (const f of files) {
      try {
        const fullPath = join(dir, f);
        const rawMtime = statSync(fullPath).mtimeMs;
        const mtimeMs =
          Number.isFinite(rawMtime) && rawMtime > 0 ? rawMtime : 0;
        const raw = JSON.parse(readFileSync(fullPath, "utf8")) as Record<
          string,
          unknown
        >;
        const runIdVal = String(raw["id"] ?? f);
        const rawCompleted = raw["completedAt"] ?? raw["finishedAt"];
        const completedAtMs = parseWorkerRunFinishedAtMs(rawCompleted);
        const completedAtVal =
          completedAtMs > 0
            ? typeof rawCompleted === "string"
              ? (rawCompleted as string).trim()
              : new Date(completedAtMs).toISOString()
            : String(rawCompleted ?? "");
        const audit = (raw["audit"] ?? {}) as Record<string, unknown>;
        const metrics = (raw["metrics"] ?? {}) as Record<string, unknown>;
        const sc = (audit["scorecard"] ?? raw["scorecard"] ?? {}) as Record<
          string,
          unknown
        >;
        const scGates = Array.isArray(sc["gates"])
          ? (sc["gates"] as readonly Record<string, unknown>[])
          : [];
        const gatePassedCount = scGates.filter(
          (g: Record<string, unknown>) => g["passed"] === true
        ).length;
        const gateFailingList = scGates
          .filter((g: Record<string, unknown>) => g["passed"] !== true)
          .map((g: Record<string, unknown>) => String(g["id"] ?? ""));
        const repMd = String(raw["reportMarkdown"] ?? "");
        const rawVerdict = String(raw["verdictSummary"] ?? "");
        const cleanVerdict =
          repMd.length > 0 ? extractVerdictExcerpt(repMd) : rawVerdict;
        const expOnDisk = existsSync(join(dir, `${runIdVal}.explorer.html`));
        const srObj =
          typeof raw["selfReview"] === "object" && raw["selfReview"] !== null
            ? (raw["selfReview"] as Record<string, unknown>)
            : undefined;
        candidates.push({
          completedAtMs,
          dirRank: currentDirRank,
          file: f,
          mtimeMs,
          report: {
            autoPromotedCount: Number(raw["autoPromotedCount"] ?? 0),
            branchDeleted: raw["branchDeleted"] === true,
            branchName: String(raw["branchName"] ?? ""),
            candidatesCount: Number(
              audit["candidatesCount"] ?? metrics["candidateCount"] ?? 0
            ),
            changedFiles: Array.isArray(raw["changedFiles"])
              ? (raw["changedFiles"] as unknown[]).map((x: unknown) =>
                  String(x)
                )
              : [],
            closedObligationsCount: Number(
              audit["closedObligationsCount"] ??
                metrics["closedObligations"] ??
                0
            ),
            commitSha: String(raw["commitSha"] ?? ""),
            completedAt: completedAtVal,
            costCents: Number(raw["costCents"] ?? 0),
            costUsd: Number(raw["costUsd"] ?? 0),
            criticApplied: raw["criticApplied"] === true,
            domain: String(raw["domain"] ?? ""),
            error:
              typeof raw["error"] === "string"
                ? (raw["error"] as string)
                : undefined,
            explorerAvailable: raw["explorerAvailable"] === true || expOnDisk,
            externalPublishersCount: Number(
              audit["externalPublishersCount"] ??
                metrics["distinctPublishers"] ??
                0
            ),
            failingGates: Array.isArray(sc["failingGates"])
              ? (sc["failingGates"] as unknown[]).map((x: unknown) => String(x))
              : gateFailingList,
            id: runIdVal,
            landedOnMain:
              raw["landedOnMain"] === true || raw["phase"] === "landed",
            leadId: String(raw["leadId"] ?? ""),
            level: String(raw["level"] ?? "system"),
            liveCapProbesCount: Number(
              audit["liveCapProbesCount"] ?? metrics["liveProbeCount"] ?? 0
            ),
            merged:
              raw["merged"] === true ||
              raw["landedOnMain"] === true ||
              raw["phase"] === "merged" ||
              raw["phase"] === "landed",
            mergedSha:
              typeof raw["mergedSha"] === "string"
                ? (raw["mergedSha"] as string)
                : undefined,
            ok: raw["ok"] === true,
            passedCount: Number(
              sc["passedCount"] ?? (scGates.length > 0 ? gatePassedCount : 0)
            ),
            phase:
              typeof raw["phase"] === "string"
                ? (raw["phase"] as string).startsWith("staged")
                  ? "staged"
                  : (raw["phase"] as string)
                : raw["ok"] === true
                  ? "landed"
                  : "retrying",
            promotedTaskIds: Array.isArray(raw["promotedTaskIds"])
              ? (raw["promotedTaskIds"] as unknown[]).map((x: unknown) =>
                  String(x)
                )
              : [],
            relatedUrls: Array.isArray(raw["relatedUrls"])
              ? (raw["relatedUrls"] as unknown[]).map((x: unknown) => String(x))
              : [],
            repairAttempted:
              raw["repairAttempted"] === true ||
              Number(raw["repairAttempts"] ?? 0) > 0,
            reportMarkdown: repMd,
            selfReviewApproved:
              typeof raw["selfReviewApproved"] === "boolean"
                ? (raw["selfReviewApproved"] as boolean)
                : srObj === undefined
                  ? undefined
                  : srObj["approved"] === true,
            selfReviewDepthScore:
              typeof raw["selfReviewDepthScore"] === "number"
                ? (raw["selfReviewDepthScore"] as number)
                : srObj !== undefined && typeof srObj["depthScore"] === "number"
                  ? (srObj["depthScore"] as number)
                  : undefined,
            selfReviewSummary:
              typeof raw["selfReviewSummary"] === "string"
                ? (raw["selfReviewSummary"] as string)
                : srObj !== undefined && typeof srObj["summary"] === "string"
                  ? (srObj["summary"] as string)
                  : undefined,
            selfReviewVerdict:
              typeof raw["selfReviewVerdict"] === "string"
                ? (raw["selfReviewVerdict"] as string)
                : srObj !== undefined && typeof srObj["verdict"] === "string"
                  ? (srObj["verdict"] as string)
                  : undefined,
            slug: String(raw["slug"] ?? ""),
            title: String(raw["title"] ?? "")
              .replaceAll("&quot;", '"')
              .replaceAll("&#39;", "'")
              .replaceAll("&lt;", "<")
              .replaceAll("&gt;", ">")
              .replaceAll("&amp;", "&"),
            tokens: Number(raw["tokens"] ?? 0),
            totalCount: Number(
              sc["totalCount"] ?? (scGates.length > 0 ? scGates.length : 12)
            ),
            turns: Number(raw["turns"] ?? 0),
            url: String(raw["url"] ?? ""),
            verdictSummary: cleanVerdict,
            wipSaved: raw["wipSaved"] === true,
            mtimeMs: mtimeMs > 0 ? mtimeMs : undefined,
          },
        });
      } catch (parseErr) {
        undefined;
      }
    }
  }
  candidates.sort(
    (
      a: {
        readonly completedAtMs: number;
        readonly dirRank: number;
        readonly file: string;
        readonly mtimeMs: number;
        readonly report: OpsResearchRunReport;
      },
      b: {
        readonly completedAtMs: number;
        readonly dirRank: number;
        readonly file: string;
        readonly mtimeMs: number;
        readonly report: OpsResearchRunReport;
      }
    ) =>
      compareWorkerRunRecency(
        a.completedAtMs,
        a.mtimeMs,
        b.completedAtMs,
        b.mtimeMs,
        a.dirRank,
        b.dirRank,
        b.file.localeCompare(a.file)
      )
  );
  const seenIds = new Set<string>();
  const out = [] as OpsResearchRunReport[];
  for (const cand of candidates) {
    if (seenIds.has(cand.report.id)) {
      continue;
    }
    seenIds.add(cand.report.id);
    out.push(cand.report);
  }
  return out;
};

/** Reads persisted harvested leads from .cache/research-scout/latest-harvest.json written by bun run research-scout harvest. */
export const readLatestScoutLeads = (
  repoRoot: string
): readonly OpsScoutLeadItem[] => {
  const harvestPath = join(
    repoRoot,
    ".cache/research-scout/latest-harvest.json"
  );
  if (!existsSync(harvestPath)) {
    return [];
  }
  const out = [] as OpsScoutLeadItem[];
  try {
    const parsed = JSON.parse(readFileSync(harvestPath, "utf8")) as {
      readonly leads?: readonly Record<string, unknown>[];
    };
    for (const raw of parsed.leads ?? []) {
      out.push({
        domain: String(raw["domain"] ?? "pl_compilers"),
        id: String(raw["id"] ?? "lead"),
        level: String(raw["level"] ?? "system"),
        source: String(raw["channel"] ?? "scout"),
        title: String(raw["title"] ?? ""),
        url: String(raw["url"] ?? ""),
      });
    }
  } catch (scoutErr) {
    undefined;
  }
  return out;
};

/** Reads effective research inbox entries by merging immutable git-tracked research/inbox.json seed records with shared untracked runtime storage under <git-common-dir>/lion-research-inbox.json. */
export const readResearchInbox = (
  repoRoot: string
): readonly OpsInboxItem[] => {
  const rawItems = readMergedResearchInboxRecords(repoRoot);
  const out = [] as OpsInboxItem[];
  let idx = 0;
  for (const item of rawItems) {
    idx += 1;
    out.push({
      addedAt: String(item["addedAt"] ?? ""),
      branchName:
        typeof item["branchName"] === "string"
          ? (item["branchName"] as string)
          : undefined,
      domain: String(item["domain"] ?? "pl_compilers"),
      id: String(item["id"] ?? `inbox-${idx}`),
      level: String(item["level"] ?? "system"),
      notes: String(item["notes"] ?? item["note"] ?? ""),
      qualityScore:
        typeof item["qualityScore"] === "string"
          ? (item["qualityScore"] as string)
          : undefined,
      relatedUrls: Array.isArray(item["relatedUrls"])
        ? (item["relatedUrls"] as unknown[]).map((x: unknown) => String(x))
        : undefined,
      lastAttemptAt:
        typeof item["lastAttemptAt"] === "string"
          ? (item["lastAttemptAt"] as string)
          : undefined,
      lastError:
        typeof item["lastError"] === "string"
          ? (item["lastError"] as string)
          : undefined,
      retryCount:
        typeof item["retryCount"] === "number"
          ? (item["retryCount"] as number)
          : undefined,
      runId:
        typeof item["runId"] === "string"
          ? (item["runId"] as string)
          : undefined,
      status:
        typeof item["status"] === "string"
          ? (item["status"] as string)
          : undefined,
      title: String(item["title"] ?? item["url"] ?? "Untitled lead"),
      url: String(item["url"] ?? ""),
    });
  }
  return out;
};

export const readResearchBudget = (repoRoot: string): OpsResearchBudget => {
  const dateCompact = todayCompactUtc();
  let dailyCapCents = 0;
  let weeklyCapCents = 0;
  let runsToday = 0;
  let runsWeek = 0;
  let tokensToday = 0;
  let tokensWeek = 0;
  let spentTodayCents = 0;
  let spentWeekCents = 0;
  let allowance = "allow";
  let yieldBreakerTripped = false;
  let yieldBreakerRetryInMs = 0;
  let recentPromotions: readonly number[] = [] as readonly number[];
  try {
    const charter = loadResearchCharter(repoRoot);
    dailyCapCents = charter.budget.dailyMaxCents ?? 0;
    weeklyCapCents = charter.budget.weeklyMaxCents ?? 0;
    const snap = readResearchLedgerSnapshot(
      defaultResearchLedgerPath(repoRoot),
      dateCompact,
      charter.budget.circuitBreakerWindow
    );
    spentTodayCents = snap.spentTodayCents;
    spentWeekCents = snap.spentWeekCents;
    tokensToday = snap.tokensToday;
    tokensWeek = snap.tokensWeek;
    runsToday = snap.entries.filter(
      (e) => e.dateCompact === dateCompact
    ).length;
    runsWeek = snap.entries.filter((e) => e.weekKey === snap.weekKey).length;
    recentPromotions = snap.recentPromotions;
    const rawAllowance = evaluateRunnerCycleAllowance(
      charter.budget.tier2DeepDiveCostCents ?? 0,
      charter.budget.perRunMaxCents ?? 0,
      snap.spentTodayCents,
      charter.budget.dailyMaxCents ?? 0,
      snap.spentWeekCents,
      charter.budget.weeklyMaxCents ?? 0,
      snap.recentPromotions,
      charter.budget.circuitBreakerWindow,
      charter.budget.circuitBreakerMinPromotions
    );
    const nowMs = Date.now();
    const yieldCooldownMs = computeCharterYieldCooldownMs(
      charter.budget.circuitBreakerCooldownMin ?? -1
    );
    allowance = resolveEffectiveResearchAllowance(
      rawAllowance,
      snap.lastEntryAtMs,
      nowMs,
      yieldCooldownMs
    );
    yieldBreakerTripped = allowance === "pause_yield_circuit_breaker";
    yieldBreakerRetryInMs = computeYieldBreakerRemainingMs(
      rawAllowance,
      snap.lastEntryAtMs,
      nowMs,
      yieldCooldownMs
    );
  } catch (budgetErr) {
    undefined;
  }
  return {
    allowance,
    dailyCapCents,
    dateCompact,
    recentPromotions,
    remainingTodayCents:
      dailyCapCents > 0
        ? remainingBudgetCents(spentTodayCents, dailyCapCents)
        : -1,
    remainingWeekCents:
      weeklyCapCents > 0
        ? remainingBudgetCents(spentWeekCents, weeklyCapCents)
        : -1,
    runsToday,
    runsWeek,
    spentTodayCents,
    spentWeekCents,
    tokensToday,
    tokensWeek,
    weeklyCapCents,
    yieldBreakerRetryInMs,
    yieldBreakerTripped,
  };
};

/** Reads the last maxLines lines from shared <git-common-dir>/lion-worker-runs/<sanitized-task>-e<epoch>.log (falling back to legacy .cache/worker-runs/) so Mission Control streams live logs across every linked git worktree. */
export const readWorkerLogTail = (
  repoRoot: string,
  taskId: string,
  epoch: number,
  maxLines = 80,
  storePath: string | undefined = undefined
): readonly string[] => {
  const safeId = taskId
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const slug = safeId.length > 0 ? safeId : "task";
  const logFile = `${slug}-e${epoch}.log`;
  const sharedLogPath = join(
    resolveSharedWorkerRunsDir(repoRoot, storePath),
    logFile
  );
  const legacyLogPath = join(repoRoot, ".cache/worker-runs", logFile);
  const logPath = existsSync(sharedLogPath) ? sharedLogPath : legacyLogPath;
  if (!existsSync(logPath)) {
    return [];
  }
  try {
    const lines = readFileSync(logPath, "utf8")
      .split("\n")
      .filter((ln: string) => ln.trim().length > 0);
    const lim = maxLines > 0 ? maxLines : 80;
    return lines.length > lim ? lines.slice(lines.length - lim) : lines;
  } catch (tailErr) {
    return [];
  }
};

/** Clears the TTL + git-ref-invalidated Mission Control branch overview cache (used by tests and after explicit branch mutations). */
export const clearOpsBranchCache = (): void => {
  BRANCH_OVERVIEW_CACHE.clear();
  GIT_DIR_INFO_CACHE.clear();
};

const readGitRefSignature = (repoRoot: string): string => {
  let info:
    | { readonly commonDir: string; readonly gitDir: string }
    | undefined = GIT_DIR_INFO_CACHE.get(repoRoot);
  if (info === undefined) {
    const gdRes = gitExec(repoRoot, ["rev-parse", "--absolute-git-dir"]);
    const gd =
      gdRes.ok && gdRes.stdout.length > 0
        ? gdRes.stdout
        : join(repoRoot, ".git");
    const cd = resolveGitCommonDir(repoRoot) ?? gd;
    info = { commonDir: cd, gitDir: gd };
    GIT_DIR_INFO_CACHE.set(repoRoot, info);
  }
  const paths = [
    join(info.gitDir, "HEAD"),
    join(info.commonDir, "packed-refs"),
    join(info.commonDir, "refs/heads"),
    join(info.commonDir, "refs/heads/main"),
    join(info.commonDir, "refs/heads/worker"),
    join(info.commonDir, "refs/heads/research/auto"),
  ];
  const parts = [] as string[];
  for (const p of paths) {
    try {
      const st = statSync(p);
      parts.push(`${st.mtimeMs}:${st.size}`);
      if (st.isFile() && st.size <= 256) {
        parts.push(readFileSync(p, "utf8").trim());
      }
    } catch (stErr) {
      parts.push("-");
    }
  }
  return parts.join("|");
};

/** Reads local research/auto/* and worker/* branches with ahead counts, memoized via BRANCH_OVERVIEW_CACHE (15s TTL + git ref/HEAD + task/merge status invalidation) to avoid repeated git scans on active SSE ticks. */
export const readOpsBranches = (
  repoRoot: string,
  tasks: readonly OpsTaskItem[],
  mergeItems: readonly OpsMergeItem[]
): OpsBranchSummary => {
  const activeBranches = new Set<string>();
  for (const t of tasks) {
    if (t.leaseAgent !== undefined && t.status !== "done") {
      activeBranches.add(
        `worker/${sanitizeBranchSegment(t.id)}-e${t.leaseEpoch ?? 1}`
      );
    }
  }
  const queuedBranches = new Set<string>();
  for (const mi of mergeItems) {
    if (isActiveMergeItemStatus(mi.status)) {
      queuedBranches.add(mi.branch);
    }
  }
  const stateSig = `${readGitRefSignature(repoRoot)}##${(Array.from(activeBranches).sort()).join(",")}##${(Array.from(queuedBranches).sort()).join(",")}`;
  const nowMs = Date.now();
  const cached = BRANCH_OVERVIEW_CACHE.get(repoRoot);
  if (
    cached !== undefined &&
    cached.refSig === stateSig &&
    nowMs < cached.expiresAtMs
  ) {
    return cached.summary;
  }
  const res = gitExec(repoRoot, ["branch", "--format=%(refname:short)"]);
  const researchBranches = [] as string[];
  const researchBranchDetails = [] as ResearchBranchDetail[];
  const workerBranches = [] as string[];
  const workerBranchDetails = [] as OpsWorkerBranchDetail[];
  if (res.ok) {
    for (const line of res.stdout.split("\n")) {
      const b = line.trim();
      if (b.startsWith("research/auto/")) {
        const rd = inspectResearchBranchDetail(
          repoRoot,
          b,
          queuedBranches.has(b)
        );
        researchBranchDetails.push(rd);
        if (rd.ahead > 0) {
          researchBranches.push(b);
        }
      }
      if (b.startsWith("worker/")) {
        workerBranches.push(b);
        const cntRes = gitExec(repoRoot, ["rev-list", "--count", `main..${b}`]);
        const parsedAhead = cntRes.ok
          ? Number.parseInt(cntRes.stdout.trim(), 10)
          : 0;
        const ahead =
          Number.isFinite(parsedAhead) && parsedAhead > 0 ? parsedAhead : 0;
        const st = classifyWorkerBranchStatus(
          activeBranches.has(b),
          queuedBranches.has(b)
        );
        workerBranchDetails.push({ ahead, branch: b, status: st });
      }
    }
  }
  const summary = {
    researchBranchDetails,
    researchBranches,
    workerBranchDetails,
    workerBranches,
  };
  BRANCH_OVERVIEW_CACHE.set(repoRoot, {
    expiresAtMs: nowMs + OPS_BRANCH_CACHE_TTL_MS,
    refSig: stateSig,
    summary,
  });
  return summary;
};
