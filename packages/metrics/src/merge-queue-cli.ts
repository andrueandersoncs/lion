// Generated from specs/metrics/merge-queue-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Live git-worktree speculative merge-queue conductor CLI (bun run merge-queue) driving runSpeculativeMergeCycle over detached temp worktrees with atomic git update-ref compare-and-swap.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] default merge-queue regen and validation pipelines split into exact labeled gate steps (proved: true, proof/valid?: true)
 * - [invariant] merge-queue phase/gate progress protocol preserves phase and step bounds with non-silent progress monotonicity (proved: true, proof/valid?: true)
 * - [prove] external merge lock visibility predicate fails closed on absent, dead, self-owned, and non-positive PID locks (proved: true, proof/valid?: true)
 * - [prove] external merge lock holder normalization, elapsed duration clamping, and duration formatting are total and non-negative (proved: true, proof/valid?: true)
 * - [invariant] external merge lock banner visibility invariant matches isExternalMergeLockVisible and computeExternalMergeLockElapsedMs across lock lifecycle transitions (proved: true, proof/valid?: true)
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import { countActiveLabeledComputeSlots, resolveComputeSlotDir } from "./compute-slots.ts";
import { healAccidentalBareWorktreeConfig } from "./git-env.ts";
import { gitExec, isLocalPidAlive } from "./hot-reload.ts";
import { findSemanticMergeRule, mergeFrictionJson } from "./merge-driver.ts";
import { classifyStrandedTestingItem, decideMergeLockAction, MERGE_QUEUE_LOCK_STALE_MS } from "./merge-queue-lock-kernel.ts";
import { type MergeCycleResult, type MergeQueueCandidate, type ReconcileStuckMergeResult, reconcileStuckMergeStates, runSpeculativeMergeCycle } from "./merge-queue.ts";
import { advanceTargetRefCas, loadExistingMergeItemsByBranch, normalizeBranchSlug, reconcileMergedBranchesInDb, recoverStaleMergeQueueItems, tryAutoPushTargetBranch } from "./merge-queue-recovery.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { isProcessAlive, openSharedQueueSession, queryQueueStatus, releasePidLockFile, type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { reachMapStatus } from "./reach.ts";
import { classifyConflicts, generatedPathsOf, isGeneratedPath, resolveFrictionConflictsInRepo } from "./regen.ts";
import { reconcileFalsePositivePendingQa, settleMergedItemWithSelectiveQa } from "./ops-alignment.ts";
import { promoteRoadmapCandidatesToQueue } from "./research-promote.ts";
import { finalizeLandedResearchBranch } from "./research-self-review.ts";
import { REPOSITORY } from "./sources.ts";
import { dedupeMergeItemsByBranch, enqueueMergeItem, enqueueWorkTask, extractTaskIdFromMergeItem, queryRows, recordMergeRejection, settleMergeItemAndTaskAtomic, type WorkVerificationGateRow } from "./work-queue.ts";
import { type AgentRunnerKind, clampWorkerConcurrency as clampMergeWindow } from "./agent-runner.ts";
import { canEnqueueReconcile } from "./worker-procedure-kernel.ts";
import { checkMergeCandidateVerificationGate } from "./worker-verifier.ts";
import { batchKey, cleanupDetachedWorktree, emitMergeQueueProgress, formatMergeQueueProgressLine, type GitMergeCycleOptions, refreshResearchProbesAfterMerge, resolveGitSha, validateBatchInWorktree } from "./merge-queue-cli-helpers.ts";
import { readIterationSpeedSummary } from "./iteration-speed-telemetry.ts";
import { classifyQaSurfaceFromPath, mergeQaSurfaces, type OpsQaSurface, taskRequiresManualQa } from "./ops-kernel.ts";
import { enqueueVelocityBottleneckTasksOnSession, resolvePostLandingParentTaskId, runPostLandingClosureOnSession, shouldRunPostLandingClosureForLanding } from "./post-landing-closure.ts";
import { finalizeAndQueueSessionSlowestAspectOnSession } from "./session-bottleneck.ts";
import { appendCoordAgentEvent } from "@lionlang/cli/runtime";
import { hasSqliteOperationalQueueBootstrapped, querySqliteQueueSnapshot } from "./work-queue-sqlite.ts";

export { clampWorkerConcurrency as clampMergeWindow } from "./agent-runner.ts";
export { gitExec } from "./hot-reload.ts";
export { advanceTargetRefCas, findCheckedOutBranchWorktree } from "./merge-queue-recovery.ts";
export { extractFailureDiagnostic, formatRegenFailedReason, isCapabilityAtlasTriggerPath, shouldRunBatchRegen } from "./regen.ts";
export { type ConflictResolveContext, formatMergeQueueProgressLine, type GitMergeCycleOptions, labelGateCommand, refreshResearchProbesAfterMerge, resolveGitSha, resolveHandwrittenMergeConflicts, runGatePipelineInDir, splitShellGateSteps } from "./merge-queue-cli-helpers.ts";

export interface ExternalMergeQueueLockInfo {
  readonly elapsedLabel: string;
  readonly elapsedMs: number;
  readonly holder: string;
  readonly lockPath: string;
  readonly pid: number;
  readonly startedAtMs: number;
}

export interface GitMergeCycleReport {
  readonly closedReconciles?: readonly string[] | undefined;
  readonly conflictResolutions?: number | undefined;
  readonly cycle: MergeCycleResult;
  readonly dryRun: boolean;
  readonly enqueuedReconciles?: readonly string[] | undefined;
  readonly finalTargetSha: string;
  readonly initialTargetSha: string;
  readonly probesRefreshed?: boolean | undefined;
  readonly promotedTasks?: readonly string[] | undefined;
  readonly prunedBranches?: readonly string[] | undefined;
  readonly prunedPhantoms?: readonly string[] | undefined;
  readonly pushError?: string | undefined;
  readonly pushed?: boolean | undefined;
  readonly recoveredTesting?: readonly string[] | undefined;
  readonly skippedBusy?: boolean | undefined;
  readonly supersededMerged?: readonly string[] | undefined;
  readonly targetBranch: string;
}

export interface MergeQueueCliOptions {
  readonly autoPush?: boolean | undefined;
  readonly autoResolveConflicts?: boolean | undefined;
  readonly branches: readonly string[];
  readonly conflictEffort?: string | undefined;
  readonly conflictModel?: string | undefined;
  readonly conflictRunner?: AgentRunnerKind | undefined;
  readonly drainAll?: boolean | undefined;
  readonly dryRun: boolean;
  readonly help: boolean;
  readonly json: boolean;
  readonly maxConflictResolves?: number | undefined;
  readonly maxWindow: number;
  readonly minEpoch: number;
  readonly noDefaultValidate?: boolean | undefined;
  readonly noRefreshProbes?: boolean | undefined;
  readonly regenCmd?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly requireVerificationGate?: boolean | undefined;
  readonly statusOnly: boolean;
  readonly storePath?: string | undefined;
  readonly targetBranch: string;
  readonly unknownFlags: readonly string[];
  readonly validateCmd?: string | undefined;
  readonly window: number;
}

export const DEFAULT_MERGE_VALIDATE_CMD: string = "bun run extract --changed --check && bun run typecheck && bun run check";

export const DEFAULT_MERGE_REGEN_CMD: string = "bun run extract --changed && bun run docs && bun run --cwd packages/site-runtime artifacts && bun run history write";

const MERGE_QUEUE_USAGE: string = "Usage: bun run merge-queue [options]\n\nOptions:\n  --branches <b1,b2,...>      Explicit branch list (default: queued work/merge_item rows from Project DB)\n  --target <branch>           Target branch to advance atomically (default: main)\n  --window <n>                Initial AIMD batch window (1..16, default: 4)\n  --max-window <n>            Maximum AIMD batch window (1..16, default: 8)\n  --min-epoch <n>             Minimum accepted fencing epoch (default: 1)\n  --no-drain-all              Run a single speculative batch instead of draining all queued items (default: drain-all ON)\n  --no-auto-push              Skip pushing target branch to origin after successful landings (default: auto-push ON)\n  --no-auto-resolve-conflicts Skip agent conflict-rebase passes on handwritten spec conflicts (default: ON)\n  --max-conflict-resolves <n> Max handwritten conflict-resolve passes per branch per cycle (default: 3)\n  --runner <lion|agy|cmd>     Agent runner for conflict resolution (default: lion)\n  --model <id>                Model for conflict resolution (default: gemini-4-neon-high)\n  --effort <level>            Reasoning effort for conflict resolution (default: high)\n  --require-verification-gate Require a passed current-epoch work/verification_gate row before landing\n  --no-refresh-probes         Skip post-merge research/model.json capability probe refresh\n  --validate-cmd <cmd>        Shell command executed in detached worktree to validate each batch (runs AFTER regen)\n  --no-default-validate       Disable default Lion repo validation gate on passing merge batches\n  --regen-cmd <cmd>           Single-batch regen command run BEFORE validation on each batch\n  --store <path>              Override shared SQLite WAL path\n  --status                    Show queued/testing/merged/rejected work/merge_item rows\n  --dry-run                   Validate speculative batch merge without advancing target branch or mutating DB\n  --json                      Emit structured JSON output\n  --help                      Show this help message\n";

/** Monotonically advances a merge-queue phase gate counter up to total without exceeding total. */
export const advanceMergePhaseStep = (step: number, total: number): number =>
  step < total ? (step + 1) : total;

/** Returns the relative repository paths modified by branch relative to targetBranch. */
export const listBranchTouchedPaths = (repoRoot: string, targetBranch: string, branch: string): readonly string[] => {
  const res = gitExec(repoRoot, ["diff", "--name-only", `${targetBranch}...${branch}`]);
  if (!(res.ok) || (res.stdout.length === 0)) {
    return [];
  }
  const allPaths = ((res.stdout.split("\n")).map(((line) => line.trim()))).filter(((line) => line.length > 0));
  const genSet = new Set<string>(generatedPathsOf(repoRoot));
  genSet.add("packages/examples/capability-atlas.json");
  const semanticPaths = allPaths.filter(((p) => !(isGeneratedPath(p, genSet))));
  return semanticPaths.length > 0 ? semanticPaths : allPaths;
};

/** Normalizes a rejected worker, research/auto, or reconcile branch name into a canonical slug so repeated reconciliation attempts share the same bounded attempt counter. */
export const buildReconcileSlug = (branch: string): string =>
  normalizeBranchSlug(branch);

/** Auto-resolves merge conflicts in a detached merge-queue worktree when every conflicted path is a Lion generated artifact, deferring regeneration to single-batch extract/docs/history regen. */
export const resolveGeneratedMergeConflicts = (wtDir: string, branch: string, mergeStderr: string = ""): { readonly error?: string | undefined; readonly handwritten?: readonly string[] | undefined; readonly ok: boolean; readonly resolvedGenerated: number } => {
  const uRes = gitExec(wtDir, ["diff", "--name-only", "--diff-filter=U"]);
  const conflicted = uRes.ok && (uRes.stdout.length > 0) ? ((uRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0)) : ([] as string[]);
  if (conflicted.length === 0) {
    {
      gitExec(wtDir, ["merge", "--abort"]);
      return { "error": (mergeStderr.length > 0 ? `git-merge-failed:${branch}:${mergeStderr.slice(0, 200)}` : `git-merge-conflict:${branch}`), "ok": false, "resolvedGenerated": 0 };
    }
  }
  const sem = resolveFrictionConflictsInRepo(wtDir, conflicted, mergeFrictionJson);
  const wtGenSet = new Set<string>(generatedPathsOf(wtDir));
  wtGenSet.add("packages/examples/capability-atlas.json");
  const classified = classifyConflicts(sem.remaining, wtGenSet);
  const allHandwritten = [...(classified.handwritten), ...(sem.failed.map(((f: { readonly path: string }) => f.path)))];
  if (allHandwritten.length > 0) {
    {
      gitExec(wtDir, ["merge", "--abort"]);
      return { "error": `git-merge-conflict:${branch} (${(allHandwritten.slice(0, 4)).join(",")})`, "handwritten": allHandwritten, "ok": false, "resolvedGenerated": 0 };
    }
  }
  for (const genPath of classified.generated) {
    {
      const coRes = gitExec(wtDir, ["checkout", "--ours", "--", genPath]);
      if (coRes.ok) {
        gitExec(wtDir, ["add", "--", genPath]);
      } else {
        gitExec(wtDir, ["rm", "-f", "--", genPath]);
      }
    }
  }
  const commitRes = gitExec(wtDir, ["commit", "--no-verify", "--no-edit"]);
  if (!(commitRes.ok)) {
    {
      gitExec(wtDir, ["merge", "--abort"]);
      return { "error": `git-merge-commit-failed:${branch}`, "ok": false, "resolvedGenerated": 0 };
    }
  }
  return { "ok": true, "resolvedGenerated": classified.generated.length };
};

const acquireMergeQueueLock = (lockPath: string, staleMs: number = MERGE_QUEUE_LOCK_STALE_MS): boolean => {
  mkdirSync(dirname(lockPath), { "recursive": true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(lockPath, JSON.stringify({ "heartbeatAtMs": Date.now(), "holder": "merge-queue", "pid": process.pid, "startedAtMs": Date.now() }), { "encoding": "utf8", "flag": "wx" });
      return true;
    } catch (err) {
      const errCode = ((err as { readonly code?: string } | undefined))?.code;
      if (errCode !== "EEXIST") {
        throw err;
      }
      let ownerPid: number = -1;
      let startedAtMs: number = 0;
      let lockExists: boolean = true;
      try {
        const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as { readonly heartbeatAtMs?: unknown; readonly pid?: unknown; readonly startedAtMs?: unknown };
        const rawPid = Number(parsed.pid);
        const rawStart = Number((parsed.heartbeatAtMs ?? parsed.startedAtMs));
        if (Number.isInteger(rawPid)) {
          ownerPid = rawPid;
        }
        if (Number.isFinite(rawStart)) {
          startedAtMs = rawStart;
        }
      } catch (readErr) {
        if (((readErr as { readonly code?: string } | undefined))?.code === "ENOENT") {
          lockExists = false;
        }
      }
      const ageMs = startedAtMs > 0 ? Math.max(0, (Date.now() - startedAtMs)) : staleMs;
      const action = decideMergeLockAction(lockExists, isLocalPidAlive(ownerPid), ageMs, staleMs);
      if (action === "skip_busy") {
        return false;
      }
      if (action === "reclaim_stale") {
        try {
          unlinkSync(lockPath);
        } catch (unlinkErr) {
          undefined;
        }
      }
    }
  }
  return false;
};

const recoverStrandedTestingItems = async (repoRoot: string, targetBranch: string, initialTargetSha: string, storePath: string | undefined, testingRows: readonly Record<string, unknown>[], candidates: MergeQueueCandidate[], seenIds: Set<string>): Promise<readonly string[]> => {
  const recovered: string[] = [];
  for (const row of testingRows) {
    const branch = String((row.branch ?? ""));
    const id = String((row.id ?? branch));
    const baseSha = String((row.base_sha ?? initialTargetSha));
    const rawHeadSha = String((row.head_sha ?? ""));
    const epoch = Number((row.epoch ?? 1));
    const branchExists = (branch.length > 0) && (gitExec(repoRoot, ["rev-parse", "--verify", `refs/heads/${branch}`])).ok;
    let commitsAhead: number = 0;
    if (branchExists) {
      {
        const aheadRes = gitExec(repoRoot, ["rev-list", "--count", `${targetBranch}..${branch}`]);
        const parsedAhead = aheadRes.ok ? Number(aheadRes.stdout) : 0;
        commitsAhead = Number.isFinite(parsedAhead) ? parsedAhead : 0;
      }
    }
    const decision = classifyStrandedTestingItem(branchExists, commitsAhead);
    if (decision === "mark_rejected") {
      {
        await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await settleMergeItemAndTaskAtomic(h.session, { "agentId": "merge-queue", baseSha, branch, epoch, "headSha": rawHeadSha, id, "outcome": "rejected", "reason": `stranded-branch-missing:${branch}` })));
        recovered.push(`${id}:rejected`);
      }
    } else if (decision === "mark_merged") {
      {
        await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await settleMergedItemWithSelectiveQa(h.session, repoRoot, { baseSha, branch, epoch, "headSha": rawHeadSha, id })));
        recovered.push(`${id}:merged`);
      }
    } else {
      {
        const liveHeadSha = rawHeadSha.length > 0 ? rawHeadSha : resolveGitSha(repoRoot, branch);
        await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, branch, epoch, "headSha": liveHeadSha, id, "status": "queued" })));
        recovered.push(`${id}:requeued`);
        if (!(seenIds.has(id))) {
          {
            seenIds.add(id);
            candidates.push({ baseSha, branch, epoch, "headSha": liveHeadSha, id, "touchedPaths": listBranchTouchedPaths(repoRoot, targetBranch, branch) });
          }
        }
      }
    }
  }
  return recovered;
};

const runGitSpeculativeMergeCycleBody = async (options: GitMergeCycleOptions, repoRoot: string, targetBranch: string, dryRun: boolean, useDb: boolean, initialTargetSha: string): Promise<GitMergeCycleReport> => {
  const cycleStartMs = Date.now();
  let currentTargetSha = initialTargetSha;
  const repoGeneratedTargets = generatedPathsOf(repoRoot);
  const slotDir = options.slotDir ?? resolveComputeSlotDir(((reachMapStatus(repoRoot)).shared)?.path, repoRoot);
  let recoveredTesting: readonly string[] = [];
  const candidates: MergeQueueCandidate[] = [];
  const seenIds = new Set<string>();
  const explicitBranches = options.branches ?? [];
  let prunedPhantoms: readonly string[] = [] as readonly string[];
  let prunedBranches: string[] = [] as string[];
  let supersededMerged: string[] = [] as string[];
  let closedReconciles: string[] = [] as string[];
  if (useDb && !(dryRun) && (explicitBranches.length === 0)) {
    {
      const recRep = await recoverStaleMergeQueueItems(repoRoot, targetBranch, options.storePath, true);
      recoveredTesting = [...(recoveredTesting), ...(recRep.recoveredTesting)];
      prunedPhantoms = recRep.prunedPhantoms;
      prunedBranches = [...((recRep.prunedBranches ?? []))];
      supersededMerged = [...(recRep.supersededMerged)];
      closedReconciles = [...(recRep.closedReconciles)];
    }
  }
  if (useDb && !(dryRun)) {
    {
      const recRes = await reconcileMergeQueueInRepo(repoRoot, options.storePath, targetBranch, slotDir);
      recoveredTesting = recoveredTesting.concat(recRes.settledRejectedItems.map(((rid) => `${rid}:rejected`)), recRes.settledMergedItems.map(((rid) => `${rid}:merged`)), recRes.requeuedItems.map(((rid) => `${rid}:requeued`)));
      if (recRes.settledRejectedItems.length > 0) {
        prunedPhantoms = prunedPhantoms.concat(recRes.settledRejectedItems);
      }
    }
  }
  if (explicitBranches.length > 0) {
    {
      const existingMergeByBranch = useDb ? (await loadExistingMergeItemsByBranch(repoRoot, options.storePath)) : new Map<string, { readonly epoch: number; readonly id: string; readonly status: string }>();
      for (const branch of explicitBranches) {
        const headSha = resolveGitSha(repoRoot, branch);
        const reused = existingMergeByBranch.get(branch);
        const candId = reused !== undefined ? reused.id : `branch:${branch}`;
        const candEpoch = Math.max((options.minEpoch ?? 1), (reused !== undefined ? reused.epoch : 1));
        candidates.push({ "baseSha": initialTargetSha, branch, "epoch": candEpoch, headSha, "id": candId, "touchedPaths": listBranchTouchedPaths(repoRoot, targetBranch, branch) });
      }
    }
  } else if (useDb) {
    {
      let testingRows: readonly Record<string, unknown>[] = [];
      const readHandle = await openSharedQueueSession(repoRoot, options.storePath, { "readOnly": true });
      try {
        let rows: readonly Record<string, unknown>[] = (((await Effect.runPromise(readHandle.session.evalReadOnly(["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", ["quote", "queued"]]])))).value ?? []) as readonly Record<string, unknown>[];
        testingRows = (((await Effect.runPromise(readHandle.session.evalReadOnly(["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", ["quote", "testing"]]])))).value ?? []) as readonly Record<string, unknown>[];
        const gateRows = (((await Effect.runPromise(readHandle.session.evalReadOnly(["query", ["work/verification_gate", "?task_id", "?epoch", "?verifier_id", "?verifier_model", "?verdict", "?evidence_hash", "?cheating_flags", "?integrity_mode", "?verified_ms"]])))).value ?? []) as readonly Record<string, unknown>[];
        let leaseRows: readonly Record<string, unknown>[] = (((await Effect.runPromise(readHandle.session.evalReadOnly(["query", ["work/lease", "?task_id", "?agent_id", "?epoch", "?_exp"]])))).value ?? []) as readonly Record<string, unknown>[];
        const gates = gateRows.map(((g) => ({ "cheatingFlags": Number((g.cheating_flags ?? 0)), "epoch": Number((g.epoch ?? 0)), "evidenceHash": String((g.evidence_hash ?? "")), "integrityMode": String((g.integrity_mode ?? "standard")), "taskId": String((g.task_id ?? "")), "verdict": String((g.verdict ?? "failed")), "verifiedMs": Number((g.verified_ms ?? 0)), "verifierId": String((g.verifier_id ?? "")), "verifierModel": String((g.verifier_model ?? "")) }))) as readonly WorkVerificationGateRow[];
        readHandle.close();
        const sqCandStore = resolveSharedProjectDbPath(repoRoot, options.storePath);
        if (hasSqliteOperationalQueueBootstrapped(sqCandStore)) {
          {
            const sqCandSnap = querySqliteQueueSnapshot(sqCandStore);
            const sqSeenIds = new Set<string>();
            const mergedQueued = [] as Record<string, unknown>[];
            const mergedTesting = [] as Record<string, unknown>[];
            for (const sm of sqCandSnap.mergeItems) {
              {
                const smId = String((sm.id ?? ""));
                const smSt = String((sm.status ?? ""));
                if (smId.length > 0) {
                  sqSeenIds.add(smId);
                }
                if (smSt === "queued") {
                  mergedQueued.push(sm);
                } else if (smSt === "testing") {
                  mergedTesting.push(sm);
                }
              }
            }
            for (const dm of rows) {
              if (!(sqSeenIds.has(String((dm.id ?? ""))))) {
                mergedQueued.push(dm);
              }
            }
            for (const dt of testingRows) {
              if (!(sqSeenIds.has(String((dt.id ?? ""))))) {
                mergedTesting.push(dt);
              }
            }
            rows = mergedQueued;
            testingRows = mergedTesting;
            leaseRows = [...(sqCandSnap.liveLeases), ...(leaseRows)];
          }
        }
        const dedupRows = dedupeMergeItemsByBranch(rows.map(((row: Record<string, unknown>) => ({ "baseSha": String((row.base_sha ?? initialTargetSha)), "branch": String((row.branch ?? "")), "epoch": Number((row.epoch ?? 1)), "headSha": String((row.head_sha ?? "")), "id": String((row.id ?? "")), "status": "queued" }))));
        for (const drow of dedupRows) {
          const branch = drow.branch;
          const itemId = drow.id.length > 0 ? drow.id : branch;
          const itemEpoch = drow.epoch;
          const taskId = extractTaskIdFromMergeItem(itemId, branch);
          const leaseMatch = taskId === undefined ? undefined : leaseRows.find(((lr) => (String((lr.task_id ?? "")) === taskId) && (Number((lr.epoch ?? 0)) === itemEpoch)));
          const workerId = leaseMatch === undefined ? undefined : String((leaseMatch.agent_id ?? ""));
          if (taskId !== undefined) {
            {
              const vgCheck = checkMergeCandidateVerificationGate(gates, taskId, itemEpoch, workerId, (options.requireVerificationGate === true));
              if (!(vgCheck.admitted)) {
                continue;
              }
            }
          }
          seenIds.add(itemId);
          candidates.push({ "baseSha": drow.baseSha, branch, "epoch": itemEpoch, "headSha": drow.headSha, "id": itemId, "touchedPaths": listBranchTouchedPaths(repoRoot, targetBranch, branch) });
        }
      } catch (readErr) {
        {
          readHandle.close();
          throw readErr;
        }
      }
      if (!(dryRun) && (testingRows.length > 0)) {
        recoveredTesting = [...(recoveredTesting), ...((await recoverStrandedTestingItems(repoRoot, targetBranch, initialTargetSha, options.storePath, testingRows, candidates, seenIds)))];
      }
    }
  }
  const validatedShas = new Map<string, { readonly expectedBase: string; readonly mergedSha: string }>();
  const resolveStats = { "attemptsByBranch": new Map<string, number>(), "conflictedFilesByBranch": new Map<string, readonly string[]>(), "count": 0 };
  if (candidates.length > 0) {
    emitMergeQueueProgress(options, formatMergeQueueProgressLine("cycle", `${candidates.length} candidate(s) targeting ${targetBranch}`, 0, 0, "running", -1));
  }
  const cycle = await runSpeculativeMergeCycle(candidates, (async (batch: readonly MergeQueueCandidate[]) => {
  const wtDir = mkdtempSync(join(tmpdir(), "lion-mq-wt-"));
  const baseSha = currentTargetSha;
  try {
    const res = await validateBatchInWorktree(resolveGeneratedMergeConflicts, DEFAULT_MERGE_REGEN_CMD, DEFAULT_MERGE_VALIDATE_CMD, repoRoot, wtDir, baseSha, batch, options, validatedShas, resolveStats);
    cleanupDetachedWorktree(repoRoot, wtDir);
    return res;
  } catch (err) {
    {
      cleanupDetachedWorktree(repoRoot, wtDir);
      return { "error": String(err), "ok": false };
    }
  }
}), { "atomicSettlement": true, "currentWindow": clampMergeWindow((options.window ?? 4)), "drainAll": (options.drainAll === true), "isIgnoredPath": ((p: string) => isGeneratedPath(p, repoGeneratedTargets) || (findSemanticMergeRule(p) !== undefined)), "maxWindow": clampMergeWindow((options.maxWindow ?? 8)), "minEpoch": (options.minEpoch ?? 1), "onBatchMerged": (async (batch: readonly MergeQueueCandidate[]) => {
  if (dryRun) {
    return;
  }
  const entry = validatedShas.get(batchKey(batch));
  if (entry !== undefined) {
    {
      let shaToLand: string = entry.mergedSha;
      let expectedBase: string = entry.expectedBase;
      let casTries: number = 0;
      while (true) {
        {
          const liveTargetSha = resolveGitSha(repoRoot, targetBranch);
          if (liveTargetSha === expectedBase) {
            try {
              {
                advanceTargetRefCas(repoRoot, targetBranch, shaToLand, expectedBase);
                break;
              }
            } catch (updErr) {
              if ((resolveGitSha(repoRoot, targetBranch) === expectedBase) || (casTries >= 3)) {
                throw updErr;
              }
            }
          }
          if (casTries >= 3) {
            throw new Error(`CAS-race retry budget exhausted (3) for ${targetBranch}`);
          }
          casTries += 1;
          emitMergeQueueProgress(options, formatMergeQueueProgressLine("cas-retry", `${targetBranch} moved, re-validating attempt ${casTries}/3`, 0, 0, "running", -1));
          const retryWt = mkdtempSync(join(tmpdir(), "lion-mq-cas-"));
          try {
            const retryRes = await validateBatchInWorktree(resolveGeneratedMergeConflicts, DEFAULT_MERGE_REGEN_CMD, DEFAULT_MERGE_VALIDATE_CMD, repoRoot, retryWt, resolveGitSha(repoRoot, targetBranch), batch, options, validatedShas, resolveStats, casTries);
            cleanupDetachedWorktree(repoRoot, retryWt);
            if (!(retryRes.ok)) {
              throw new Error(`CAS-race re-validation failed for ${targetBranch}: ${retryRes.error ?? "unknown"}`);
            }
            const nextEntry = validatedShas.get(batchKey(batch));
            if (nextEntry !== undefined) {
              {
                shaToLand = nextEntry.mergedSha;
                expectedBase = nextEntry.expectedBase;
              }
            }
          } catch (casErr) {
            {
              cleanupDetachedWorktree(repoRoot, retryWt);
              throw casErr;
            }
          }
        }
      }
      currentTargetSha = shaToLand;
      emitMergeQueueProgress(options, formatMergeQueueProgressLine("landed", `${(batch.map(((b) => b.branch))).join(", ")} -> ${shaToLand.slice(0, 7)} on ${targetBranch}`, 0, 0, "ok", -1));
    }
  }
  if (useDb) {
    await withSharedQueueRetry(repoRoot, options.storePath, (async (h: SharedQueueSessionHandle) => {
  for (const mergedItem of batch) {
    await settleMergedItemWithSelectiveQa(h.session, repoRoot, { "agentId": "merge-queue", "baseSha": mergedItem.baseSha, "branch": mergedItem.branch, "epoch": mergedItem.epoch, "headSha": mergedItem.headSha, "id": mergedItem.id, "touchedPaths": mergedItem.touchedPaths });
  }
}));
  }
}), "onItemRejected": (async (item: MergeQueueCandidate, reason: string) => {
  emitMergeQueueProgress(options, formatMergeQueueProgressLine("rejected", `${item.branch}: ${reason.slice(0, 120)}`, 0, 0, "failed", -1));
  if (useDb && !(dryRun)) {
    {
      const confFiles = resolveStats.conflictedFilesByBranch.get(item.branch) ?? [];
      await withSharedQueueRetry(repoRoot, options.storePath, (async (h: SharedQueueSessionHandle) => {
  await recordMergeRejection(h.session, { "branch": item.branch, "conflictedFiles": confFiles, "epoch": item.epoch, "itemId": item.id, reason });
  await settleMergeItemAndTaskAtomic(h.session, { "agentId": "merge-queue", "baseSha": item.baseSha, "branch": item.branch, "epoch": item.epoch, "headSha": item.headSha, "id": item.id, "outcome": "rejected", reason });
}));
    }
  }
}), "recordStatusOverride": (async (item: MergeQueueCandidate, status: "bisected" | "merged" | "queued" | "rejected" | "testing") => {
  if (useDb && !(dryRun)) {
    await withSharedQueueRetry(repoRoot, options.storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { "baseSha": item.baseSha, "branch": item.branch, "epoch": item.epoch, "headSha": item.headSha, "id": item.id, status })));
  }
}), slotDir });
  const autoEnqueueReconcile = (options.autoEnqueueReconcile !== false) && !(dryRun) && useDb;
  const enqueuedReconciles = [] as string[];
  if (autoEnqueueReconcile && (cycle.rejected.length > 0)) {
    await withSharedQueueRetry(repoRoot, options.storePath, (async (h: SharedQueueSessionHandle) => {
  const existingTaskRows = await queryRows(h.session, ["query", ["work/task", "?id", "?_t", "?_m", "?status", "?_ts"]]);
  const activeRecPrefixes = new Set<string>();
  for (const rej of cycle.rejected) {
    {
      if (rej.reason.startsWith("stale-epoch")) {
        continue;
      }
      const parentTid = extractTaskIdFromMergeItem(rej.item.id, rej.item.branch);
      let parentDone: boolean = false;
      if (parentTid !== undefined) {
        for (const pRow of existingTaskRows) {
          if ((String((pRow["id"] ?? "")) === parentTid) && (String((pRow["status"] ?? "")) === "done")) {
            parentDone = true;
          }
        }
      }
      if (parentDone) {
        continue;
      }
      const slug = buildReconcileSlug(rej.item.branch);
      const prefix = `reconcile-${slug}-r`;
      if (activeRecPrefixes.has(prefix)) {
        continue;
      }
      let attemptCount: number = 0;
      let hasActive: boolean = false;
      for (const tRow of existingTaskRows) {
        {
          const tid = String((tRow["id"] ?? ""));
          if (tid.startsWith(prefix)) {
            {
              attemptCount += 1;
              const tst = String((tRow["status"] ?? ""));
              if (tst !== "done") {
                hasActive = true;
              }
            }
          }
        }
      }
      const nextAttempt = attemptCount + 1;
      if (!(hasActive) && canEnqueueReconcile(nextAttempt, 0)) {
        {
          const recId = `${prefix}${nextAttempt}`;
          await enqueueWorkTask(h.session, { "createdAtMs": Date.now(), "id": recId, "magnitude": "M", "provenance": { "enqueuedBy": "merge-queue-conductor", "goalId": "aligned-autonomy-100", "originKind": "reconcile", "originRef": rej.item.branch, "rationale": `Merge-queue conflict reconciliation for ${rej.item.branch}: ${rej.reason.slice(0, 140)}` }, "title": `Reconcile and land branch ${rej.item.branch} onto ${targetBranch} (rejection: ${rej.reason.slice(0, 120)}) — merge ${rej.item.branch} into this worktree (forked from latest ${targetBranch}), resolve handwritten conflicts preserving both sides, regenerate derived outputs, verify, and leave changes ready for automatic merge-queue landing.` });
          activeRecPrefixes.add(prefix);
          enqueuedReconciles.push(recId);
        }
      }
    }
  }
}));
  }
  const probesRefreshed = !(dryRun) && (options.refreshProbes !== false) && (cycle.merged.length > 0) ? refreshResearchProbesAfterMerge(repoRoot, cycle.merged) : false;
  if (!(dryRun) && useDb && (cycle.merged.length > 0)) {
    try {
      {
        const postDedup = await reconcileMergedBranchesInDb(repoRoot, options.storePath, cycle.merged.map(((m: MergeQueueCandidate) => m.branch)), targetBranch);
        for (const si of postDedup.supersededItems) {
          supersededMerged.push(si);
        }
        for (const cr of postDedup.closedReconciles) {
          closedReconciles.push(cr);
        }
        for (const pb of postDedup.prunedBranches) {
          prunedBranches.push(pb);
        }
      }
    } catch (dedupErr) {
      undefined;
    }
  }
  const promotedTasks = [] as string[];
  if (shouldRunPostLandingClosureForLanding(dryRun, cycle.merged.length)) {
    {
      const effectiveStorePath = options.storePath ?? resolveSharedProjectDbPath(repoRoot);
      for (const mItem of cycle.merged) {
        if (mItem.branch.startsWith("research/auto/")) {
          {
            const branchPromoted = [] as string[];
            try {
              {
                const runSlug = (mItem.branch.slice(14)).replace(new RegExp("^\\d{8}-"), "");
                const promRep = await promoteRoadmapCandidatesToQueue({ "dryRun": false, repoRoot, "runId": runSlug, "storePath": effectiveStorePath });
                for (const pRow of promRep.results) {
                  if (pRow.status === "enqueued") {
                    {
                      promotedTasks.push(pRow.taskId);
                      branchPromoted.push(pRow.taskId);
                    }
                  }
                }
              }
            } catch (promErr) {
              undefined;
            }
            try {
              finalizeLandedResearchBranch(repoRoot, mItem.branch, targetBranch, effectiveStorePath, branchPromoted);
            } catch (finErr) {
              undefined;
            }
          }
        } else {
          try {
            {
              const mTaskId = resolvePostLandingParentTaskId(mItem.branch, extractTaskIdFromMergeItem(mItem.id, mItem.branch));
              const mFiles = listBranchTouchedPaths(repoRoot, mItem.baseSha, mItem.headSha);
              let mSurface: OpsQaSurface = "internal";
              for (const mf of mFiles) {
                mSurface = mergeQaSurfaces(mSurface, classifyQaSurfaceFromPath(mf));
              }
              const mRequiresManualQa = taskRequiresManualQa(mSurface, mItem.branch);
              const mDiffRes = gitExec(repoRoot, ["diff", "-U0", `${mItem.baseSha}..${mItem.headSha}`]);
              await withSharedQueueRetry(repoRoot, effectiveStorePath, (async (ch: SharedQueueSessionHandle) => await runPostLandingClosureOnSession(ch.session, { "changedFiles": mFiles, "commitSha": mItem.headSha, "diffText": (mDiffRes.ok ? mDiffRes.stdout.slice(0, 16_000) : ""), "parentTaskId": mTaskId, "requiresManualQa": mRequiresManualQa })));
              appendCoordAgentEvent(effectiveStorePath, { "agentId": "merge-queue:conductor", "branch": mItem.branch, "detail": `Merged ${mItem.branch} into ${targetBranch}`, "eventKind": "merge_landed", "host": "conductor", "pathOrTool": "merge-queue", "taskId": mTaskId });
            }
          } catch (_plcErr) {
            undefined;
          }
        }
      }
      try {
        {
          const iterSummary = readIterationSpeedSummary(effectiveStorePath, 500);
          await withSharedQueueRetry(repoRoot, effectiveStorePath, (async (ch: SharedQueueSessionHandle) => {
  await enqueueVelocityBottleneckTasksOnSession(ch.session, iterSummary);
  return await finalizeAndQueueSessionSlowestAspectOnSession(ch.session, effectiveStorePath, { "branch": targetBranch, "completedAtMs": Date.now(), "sessionId": "merge-queue", "sessionKind": "merge_queue_session", "startedAtMs": cycleStartMs });
}));
        }
      } catch (_velErr) {
        undefined;
      }
    }
  }
  if (!(dryRun) && useDb) {
    try {
      {
        const qaProbeH = await openSharedQueueSession(repoRoot, options.storePath, { "readOnly": true });
        let hasPendingQa: boolean = false;
        try {
          {
            const qaRows = await queryRows(qaProbeH.session, ["query", ["work/task", "?id", "?_t", "?_m", ["quote", "awaiting_qa"], "?_ts"]]);
            hasPendingQa = qaRows.length > 0;
            qaProbeH.close();
          }
        } catch (qaProbeErr) {
          {
            qaProbeH.close();
          }
        }
        if (hasPendingQa) {
          await withSharedQueueRetry(repoRoot, options.storePath, (async (h: SharedQueueSessionHandle) => await reconcileFalsePositivePendingQa(h.session, repoRoot)));
        }
      }
    } catch (qaRecErr) {
      undefined;
    }
  }
  let pushed: boolean = false;
  let pushError: string | undefined = undefined;
  if (!(dryRun) && (options.autoPush === true) && (cycle.merged.length > 0) && (currentTargetSha !== initialTargetSha)) {
    {
      const pRes = tryAutoPushTargetBranch(repoRoot, targetBranch);
      pushed = pRes.pushed;
      pushError = pRes.error;
    }
  }
  return { closedReconciles, "conflictResolutions": resolveStats.count, cycle, dryRun, enqueuedReconciles, "finalTargetSha": currentTargetSha, initialTargetSha, probesRefreshed, promotedTasks, prunedPhantoms, pushError, pushed, recoveredTesting, "skippedBusy": false, supersededMerged, targetBranch, prunedBranches };
};

/** Normalizes the holder label stored in <storePath>.merge.lock, falling back to 'merge-queue' when omitted or blank. */
export const normalizeExternalMergeLockHolder = (rawHolder: string): string => {
  const trimmed = (rawHolder).trim();
  if ((trimmed).length > 0) {
    return trimmed;
  }
  return "merge-queue";
};

/** Computes non-negative elapsed milliseconds since startedAtMs for an active external merge lock, clamping missing timestamps (<= 0) and clock skew (nowMs < startedAtMs) to 0. */
export const computeExternalMergeLockElapsedMs = (startedAtMs: number, nowMs: number): number => {
  if (startedAtMs <= 0) {
    return 0;
  }
  if (nowMs <= startedAtMs) {
    return 0;
  }
  return nowMs - startedAtMs;
};

/** Fail-closed visibility predicate for an external <storePath>.merge.lock holder: true iff the lock file exists, pid > 0, pid !== selfPid, and the OS process is alive. */
export const isExternalMergeLockVisible = (lockExists: boolean, pid: number, selfPid: number, pidAlive: boolean): boolean =>
  lockExists && (pid > 0) && (pid !== selfPid) && pidAlive;

/** Formats a non-negative external merge lock elapsed duration in ms into a concise human-readable duration label (Ns, Nm Ns, or Nh Nm). */
export const formatExternalMergeLockDuration = (elapsedMs: number): string => {
  const safeMs = elapsedMs > 0 ? elapsedMs : 0;
  const totalSec = Math.floor((safeMs / 1000));
  if (totalSec < 60) {
    return `${String(totalSec)}${"s"}`;
  }
  if (totalSec < 3600) {
    const mins = Math.floor((totalSec / 60));
    const remSec = totalSec - (mins * 60);
    return `${String(mins)}${"m "}${String(remSec)}${"s"}`;
  }
  const hrs = Math.floor((totalSec / 3600));
  const remMins = Math.floor(((totalSec - (hrs * 3600)) / 60));
  return `${String(hrs)}${"h "}${String(remMins)}${"m"}`;
};

/** Reads the shared merge-queue PID lock (<storePath>.merge.lock) and returns holder metadata (holder name, PID, startedAtMs, elapsedMs, elapsedLabel, lockPath) iff another live OS process currently owns the lock. */
export const readExternalMergeQueueLock = (repoRoot: string = REPOSITORY, storePath: string | undefined = undefined, nowMs: number = Date.now()): ExternalMergeQueueLockInfo | undefined => {
  const lockPath = `${resolveSharedProjectDbPath(repoRoot, storePath)}.merge.lock`;
  if (!(existsSync(lockPath))) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as { readonly holder?: unknown; readonly pid?: unknown; readonly startedAtMs?: unknown };
    const rawPid = (typeof parsed.pid) === "number" ? (parsed.pid as number) : -1;
    const pid = Number.isInteger(rawPid) ? rawPid : -1;
    const alive = (pid > 0) && isProcessAlive(pid);
    if (!(isExternalMergeLockVisible(true, pid, process.pid, alive))) {
      return undefined;
    }
    const holder = normalizeExternalMergeLockHolder(((typeof parsed.holder) === "string" ? (parsed.holder as string) : ""));
    const rawStart = (typeof parsed.startedAtMs) === "number" ? (parsed.startedAtMs as number) : 0;
    const startedAtMs = Number.isFinite(rawStart) && (rawStart > 0) ? rawStart : 0;
    const elapsedMs = computeExternalMergeLockElapsedMs(startedAtMs, nowMs);
    return { "elapsedLabel": formatExternalMergeLockDuration(elapsedMs), elapsedMs, holder, lockPath, pid, startedAtMs };
  } catch (lockErr) {
    return undefined;
  }
};

/** Returns true when another live OS process currently holds the shared merge-queue PID lock (<storePath>.merge.lock), preventing cross-process reconciler races between batches and redundant Mission Control merge-queue spawns. */
export const isExternalMergeQueueLockActive = (repoRoot: string = REPOSITORY, storePath: string | undefined = undefined): boolean =>
  readExternalMergeQueueLock(repoRoot, storePath) !== undefined;

/** Single blessed reconciler for crashed testing/bisected merge items and orphaned merging tasks in a repository: skips writer acquisition on idle queues via a fast read-only probe, checks both live merge-queue compute slots and external merge PID locks before touching testing rows, and prunes stale worktrees safely. */
export const reconcileMergeQueueInRepo = async (repoRoot: string = REPOSITORY, storePath: string | undefined = undefined, targetBranch = "main", slotDir: string | undefined = undefined): Promise<ReconcileStuckMergeResult> => {
  const empty = { "completedTasks": ([] as string[]), "reopenedTasks": ([] as string[]), "requeuedItems": ([] as string[]), "settledMergedItems": ([] as string[]), "settledRejectedItems": ([] as string[]) };
  const effSlotDir = slotDir ?? resolveComputeSlotDir(((reachMapStatus(repoRoot)).shared)?.path, repoRoot);
  const activeRunner = (countActiveLabeledComputeSlots(effSlotDir, "merge-queue") > 0) || isExternalMergeQueueLockActive(repoRoot, storePath);
  let needsWork: boolean = false;
  const sqRecStore = resolveSharedProjectDbPath(repoRoot, storePath);
  if (hasSqliteOperationalQueueBootstrapped(sqRecStore)) {
    const sqRecSnap = querySqliteQueueSnapshot(sqRecStore);
    const hasStuckSq = !(activeRunner) && sqRecSnap.mergeItems.some(((r) => (String((r.status ?? "")) === "testing") || (String((r.status ?? "")) === "bisected")));
    const hasMergingSq = sqRecSnap.tasks.some(((t) => String((t.status ?? "")) === "merging"));
    needsWork = hasStuckSq || hasMergingSq;
  } else {
    const ro = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
    try {
      const mRows = (((await Effect.runPromise(ro.session.evalReadOnly(["query", ["work/merge_item", "?id", "?_b", "?_base", "?_head", "?_ep", "?status"]])))).value ?? []) as readonly Record<string, unknown>[];
      const tRows = (((await Effect.runPromise(ro.session.evalReadOnly(["query", ["work/task", "?id", "?_t", "?_m", ["quote", "merging"], "?_ts"]])))).value ?? []) as readonly Record<string, unknown>[];
      ro.close();
      const hasStuckTesting = !(activeRunner) && mRows.some(((r) => (String((r.status ?? "")) === "testing") || (String((r.status ?? "")) === "bisected")));
      needsWork = hasStuckTesting || (tRows.length > 0);
    } catch (roErr) {
      {
        ro.close();
        return empty;
      }
    }
  }
  if (!(needsWork)) {
    return empty;
  }
  if (!(activeRunner)) {
    gitExec(repoRoot, ["worktree", "prune"]);
  }
  return await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await reconcileStuckMergeStates(h.session, { "activeMergeRunner": activeRunner, "branchExists": ((br: string) => (gitExec(repoRoot, ["rev-parse", "--verify", "--quiet", `refs/heads/${br}`])).ok), "isAncestorOfTarget": ((sha: string) => (gitExec(repoRoot, ["merge-base", "--is-ancestor", sha, targetBranch])).ok) })));
};

/** Executes one live speculative merge cycle over real git branches using detached temporary worktrees, TCP-AIMD batching, binary bisection, atomic PID-stamped advisory lock, stranded-[testing] recovery, bare-worktree self-heal, and atomic git update-ref compare-and-swap. */
export const runGitSpeculativeMergeCycle = async (options: GitMergeCycleOptions = {  }): Promise<GitMergeCycleReport> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const targetBranch = options.targetBranch ?? "main";
  const dryRun = options.dryRun === true;
  const useDb = options.useDb !== false;
  healAccidentalBareWorktreeConfig(repoRoot);
  const initialTargetSha = resolveGitSha(repoRoot, targetBranch);
  const lockPath = useDb && !(dryRun) ? `${resolveSharedProjectDbPath(repoRoot, options.storePath)}.merge.lock` : undefined;
  if ((lockPath !== undefined) && !(acquireMergeQueueLock(lockPath))) {
    return { "conflictResolutions": 0, "cycle": { "batchSize": 0, "bisectionSteps": 0, "deferred": [], "merged": [], "nextWindow": clampMergeWindow((options.window ?? 4)), "rejected": [], "validationsRun": 0 }, dryRun, "enqueuedReconciles": [], "finalTargetSha": initialTargetSha, initialTargetSha, "probesRefreshed": false, "promotedTasks": [], "recoveredTesting": [], "skippedBusy": true, targetBranch };
  }
  const lockStartedAtMs = Date.now();
  const heartbeatTimer = lockPath !== undefined ? setInterval((() => {
  try {
    writeFileSync(lockPath, JSON.stringify({ "heartbeatAtMs": Date.now(), "holder": "merge-queue", "pid": process.pid, "startedAtMs": lockStartedAtMs }), "utf8");
  } catch (_hbErr) {
    undefined;
  }
}), 60_000) : undefined;
  if ((heartbeatTimer !== undefined) && ((typeof heartbeatTimer.unref) === "function")) {
    heartbeatTimer.unref();
  }
  try {
    const report = await runGitSpeculativeMergeCycleBody(options, repoRoot, targetBranch, dryRun, useDb, initialTargetSha);
    if (heartbeatTimer !== undefined) {
      clearInterval(heartbeatTimer);
    }
    if (lockPath !== undefined) {
      releasePidLockFile(lockPath);
    }
    return report;
  } catch (cycleErr) {
    {
      if (heartbeatTimer !== undefined) {
        clearInterval(heartbeatTimer);
      }
      if (lockPath !== undefined) {
        releasePidLockFile(lockPath);
      }
      throw cycleErr;
    }
  }
};

/** Executes bun run merge-queue CLI against the shared Project DB and detached git worktrees. */
export const runMergeQueueCli = async (args: MergeQueueCliOptions): Promise<unknown> => {
  if (args.unknownFlags.length > 0) {
    {
      console.error(`Unknown option(s): ${args.unknownFlags.join(", ")}`);
      console.error(MERGE_QUEUE_USAGE);
      process.exit(2);
    }
  }
  if (args.help) {
    {
      process.stdout.write(MERGE_QUEUE_USAGE);
      return undefined;
    }
  }
  const repoRoot = args.repoRoot ?? REPOSITORY;
  if (args.statusOnly) {
    {
      const handle = await openSharedQueueSession(repoRoot, args.storePath, { "readOnly": true });
      try {
        const snap = await queryQueueStatus(handle.session, handle.storePath);
        handle.close();
        if (args.json) {
          process.stdout.write(`${JSON.stringify({ "mergeItems": snap.mergeItems, "storePath": snap.storePath }, null, 2)}\n`);
        } else {
          process.stdout.write(`Merge queue (${snap.storePath}): ${snap.mergeItems.length} item(s)\n`);
        }
        return snap.mergeItems;
      } catch (err) {
        {
          handle.close();
          throw err;
        }
      }
    }
  }
  const report = await runGitSpeculativeMergeCycle({ "autoPush": args.autoPush, "autoResolveConflicts": args.autoResolveConflicts, "branches": args.branches, "conflictEffort": args.conflictEffort, "conflictModel": args.conflictModel, "conflictRunner": args.conflictRunner, "drainAll": args.drainAll, "dryRun": args.dryRun, "maxConflictResolves": args.maxConflictResolves, "maxWindow": args.maxWindow, "minEpoch": args.minEpoch, "noDefaultValidate": args.noDefaultValidate, "refreshProbes": (args.noRefreshProbes !== true), "regenCmd": args.regenCmd, repoRoot, "requireVerificationGate": args.requireVerificationGate, "storePath": args.storePath, "targetBranch": args.targetBranch, "validateCmd": args.validateCmd, "window": args.window });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`Merge queue (${report.targetBranch}, dryRun=${report.dryRun}): merged=${report.cycle.merged.length} rejected=${report.cycle.rejected.length} deferred=${report.cycle.deferred.length} bisections=${report.cycle.bisectionSteps} nextWindow=${report.cycle.nextWindow}\n`);
  }
  return report;
};
