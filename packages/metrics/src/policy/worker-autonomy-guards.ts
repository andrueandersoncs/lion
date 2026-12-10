/**
 * Modular policy extension enforcing structural anti-regression guards for autonomous WAL rollback, fence propagation, worker ephemeral prime isolation, pre-merge merging handoff, and generated artifact coverage.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec } from "./types.ts";

export interface WorkerAutonomyGuardFinding {
  readonly detail: string;
  readonly subject: string;
}

const checkRequiredTokens = (
  repoRoot: string,
  relPath: string,
  tokens: readonly string[],
  detail: string,
  findings: WorkerAutonomyGuardFinding[]
): void => {
  const fullPath = join(repoRoot, relPath);
  if (!existsSync(fullPath)) {
    return;
  }
  const text = readFileSync(fullPath, "utf8");
  for (const tok of tokens) {
    if (!text.includes(tok)) {
      findings.push({
        detail: `${detail} (missing: ${tok})`,
        subject: relPath,
      });
      return;
    }
  }
  return;
};

const checkForbiddenTokens = (
  repoRoot: string,
  relPath: string,
  tokens: readonly string[],
  detail: string,
  findings: WorkerAutonomyGuardFinding[]
): void => {
  const fullPath = join(repoRoot, relPath);
  if (!existsSync(fullPath)) {
    return;
  }
  const text = readFileSync(fullPath, "utf8");
  for (const tok of tokens) {
    if (text.includes(tok)) {
      findings.push({
        detail: `${detail} (forbidden: ${tok})`,
        subject: relPath,
      });
      return;
    }
  }
  return;
};

const checkOpsServerAutonomyStructure = (
  repoRoot: string,
  findings: WorkerAutonomyGuardFinding[]
): void => {
  const relPath = "packages/metrics/src/ops-server.ts";
  const fullPath = join(repoRoot, relPath);
  if (!existsSync(fullPath)) {
    return;
  }
  const text = readFileSync(fullPath, "utf8");
  const bgIdx = text.indexOf("const runBackgroundTick");
  if (bgIdx >= 0) {
    const bgSlice = text.slice(bgIdx);
    const hrIdx = bgSlice.indexOf("evaluateOpsHotReloadTick(");
    const drainIdx = bgSlice.indexOf("maybeAutoDrainWorkers()");
    if (hrIdx >= 0 && drainIdx >= 0 && hrIdx > drainIdx) {
      findings.push({
        detail:
          "runBackgroundTick must evaluate evaluateOpsHotReloadTick before maybeAutoDrainWorkers so active Conductors never starve self-upgrades",
        subject: relPath,
      });
    }
  }
  const resIdx = text.indexOf("const maybeTriggerScheduledResearch");
  const resEndIdx = text.indexOf("const maybeAutoDrainWorkers");
  if (resIdx >= 0 && resEndIdx > resIdx) {
    const resSlice = text.slice(resIdx, resEndIdx);
    const spawnCalls = resSlice.split("spawnManaged(").length - 1;
    if (spawnCalls > 1) {
      findings.push({
        detail: `maybeTriggerScheduledResearch must call spawnManaged at most once per scheduled cycle (found ${spawnCalls})`,
        subject: relPath,
      });
    }
  }
  return;
};

/** Audits core journal rollback, queue fence propagation, worker ephemeral prime isolation, merging handoff, and generated artifact coverage against autonomous worker regressions. */
export const auditWorkerAutonomyGuards = (
  repoRoot: string
): readonly WorkerAutonomyGuardFinding[] => {
  const findings = [] as WorkerAutonomyGuardFinding[];
  checkRequiredTokens(
    repoRoot,
    "packages/core/src/logic/journal.ts",
    ["restoreDatabaseSnapshot", "copyOf", "spines.size === 0"],
    "JournaledDatabase must restore in-memory snapshots on rollback instead of replaying the full WAL",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/queue-cli.ts",
    [
      "isTransientWalFenceError",
      "compactEvery",
      "compactSharedQueue",
      "new ObjectStoreJournalStore",
      "isLeaseWallClockExpired",
      "queryWallClockExpiredLeaseTaskIds",
      "tryOpenRemoteDatalogSession",
      "getInProcessDatalogHost",
    ],
    "queue-cli must route through single-writer native Lion Datalog RPC, propagate WAL fencing errors immediately, enable periodic WAL compaction, and detect wall-clock expired leases independent of stale work/clock",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/mcp-repo.ts",
    [
      "LION_WORKER_ID",
      "compactEvery",
      "hasMissingSchemaRelations",
      "filterNewSchemaForms",
    ],
    "mcp-repo must isolate worker project:prime into ephemeral mode, preserve work/clock, and evolve all missing WAL schema relations",
    findings
  );
  checkForbiddenTokens(
    repoRoot,
    "packages/metrics/src/mcp-repo.ts",
    ["hasInitializedProjectSchema"],
    "mcp-repo must not regress to hardcoded relation-subset WAL schema readiness probes",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/worker-cli.ts",
    [
      "markWorkTaskMerging",
      "reopenWorkTaskForContinuousRetry",
      "hbInFlight",
      "DEFAULT_FAST_WORKER_VALIDATE_CMD",
      "shouldRunIsolatedSlotProcesses",
    ],
    "worker-cli must use pure Lion Datalog queue transitions, single-flight heartbeats, fast code-and-tests validation, and isolated OS slot processes",
    findings
  );
  checkForbiddenTokens(
    repoRoot,
    "packages/metrics/src/worker-cli.ts",
    [
      "work-queue-sqlite",
      "lion_work_tasks",
      "lion_work_leases",
      "lion_work_merge_items",
    ],
    "operational work queue must stay 100% in native Lion Datalog (never shadow SQLite tables)",
    findings
  );
  checkForbiddenTokens(
    repoRoot,
    "packages/metrics/src/queue-cli.ts",
    [
      "work-queue-sqlite",
      "lion_work_tasks",
      "lion_work_leases",
      "lion_work_merge_items",
    ],
    "operational work queue must stay 100% in native Lion Datalog (never shadow SQLite tables)",
    findings
  );
  checkForbiddenTokens(
    repoRoot,
    "packages/metrics/src/ops-snapshot.ts",
    [
      "work-queue-sqlite",
      "lion_work_tasks",
      "lion_work_leases",
      "lion_work_merge_items",
    ],
    "operational work queue must stay 100% in native Lion Datalog (never shadow SQLite tables)",
    findings
  );
  checkForbiddenTokens(
    repoRoot,
    "packages/metrics/src/merge-queue-cli.ts",
    [
      "work-queue-sqlite",
      "lion_work_tasks",
      "lion_work_leases",
      "lion_work_merge_items",
    ],
    "operational work queue must stay 100% in native Lion Datalog (never shadow SQLite tables)",
    findings
  );
  checkForbiddenTokens(
    repoRoot,
    "packages/metrics/src/work-queue.ts",
    [
      "work-queue-sqlite",
      "lion_work_tasks",
      "lion_work_leases",
      "lion_work_merge_items",
    ],
    "operational work queue must stay 100% in native Lion Datalog (never shadow SQLite tables)",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/worker-cli-helpers.ts",
    ["DEFAULT_FAST_WORKER_VALIDATE_CMD"],
    "worker-cli-helpers must interpolate DEFAULT_FAST_WORKER_VALIDATE_CMD into buildWorkerPrompt so worker prompts stay on the fast code-and-tests path",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/work-queue.ts",
    [
      "settleMergeItemAndTaskAtomic",
      "compareClaimableTasksFifo",
      "shouldYieldExpediteLane",
    ],
    "work-queue must provide atomic merge-item settlement, oldest-first FIFO claimable task ordering via compareClaimableTasksFifo, and starvation-free expedite aging via shouldYieldExpediteLane",
    findings
  );
  checkForbiddenTokens(
    repoRoot,
    "packages/metrics/src/work-queue.ts",
    ["WorkTaskFilter", "matchesWorkTaskFilter"],
    "work-queue must keep workers generic oldest-first FIFO pullers without task/run-specific worker filters",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/ops-snapshot.ts",
    [
      "compareClaimableTasksFifo",
      "queryWallClockExpiredLeaseTaskIds",
      "deadHbEpochByTask",
    ],
    "ops-snapshot must sort queue tasks strictly oldest-first FIFO via compareClaimableTasksFifo, detect wall-clock expired leases via queryWallClockExpiredLeaseTaskIds, and never resurrect dead-PID heartbeats",
    findings
  );
  checkForbiddenTokens(
    repoRoot,
    "packages/metrics/src/ops-snapshot.ts",
    ["a.id.localeCompare(b.id)"],
    "ops-snapshot must not sort queue tasks alphabetically by taskId",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/merge-queue.ts",
    [
      "classifyStuckMergeItem",
      "classifyOrphanMergingTask",
      "reconcileStuckMergeStates",
    ],
    "merge-queue must export verified stuck-state classifiers and reconcileStuckMergeStates",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/merge-queue-cli.ts",
    [
      "settleMergeItemAndTaskAtomic",
      "findCheckedOutBranchWorktree",
      "reconcileMergeQueueInRepo",
      "isExternalMergeQueueLockActive",
      "bun run typecheck",
      "bun run --cwd packages/site-runtime artifacts",
      "shouldRunBatchRegen",
    ],
    "merge-queue-cli must advance checked-out worktrees safely, guard external merge locks, reconcile stuck states, settle work/merge_item + work/task atomically, enforce bun run typecheck in DEFAULT_MERGE_VALIDATE_CMD, and sync capability-atlas artifacts during single-batch merge-queue regen via shouldRunBatchRegen",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/ops-server.ts",
    [
      "reconcileMergeQueueInRepo",
      "isExternalMergeQueueLockActive",
      "shouldAutoDrainWorkers",
      "computeAutoDrainSlots",
      "shouldPauseConductorSpawnsForHotReload",
      "shouldTripAutoDrainCircuitBreaker",
    ],
    "ops-server must guard external merge locks, reconcile stuck merge states, drain-gate spawns before hot-reload via shouldPauseConductorSpawnsForHotReload, guard auto-drain worker waves with shouldAutoDrainWorkers + computeAutoDrainSlots, and enforce the fast-crash circuit breaker via shouldTripAutoDrainCircuitBreaker",
    findings
  );
  checkOpsServerAutonomyStructure(repoRoot, findings);
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/hot-reload.ts",
    [
      "checkoutPending",
      "inspectCheckoutUpgradeState",
      "ops-server-helpers.ts",
      "ensureFreshBuiltPackagesForHotReload",
      "refreshStaleBuiltPackages",
    ],
    "hot-reload must detect pending main-ref fast-forwards while runningProcs > 0 via checkoutPending, watch ops-server-helpers.ts, and auto-rebuild stale workspace dist/ packages via ensureFreshBuiltPackagesForHotReload + refreshStaleBuiltPackages",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/research-runner.ts",
    ["formatNoPlannedResearchLeadError"],
    "research-runner must report truthful charter allowance blocks via formatNoPlannedResearchLeadError",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "packages/metrics/src/ops-server-helpers.ts",
    ["selectManagedProcEvictionIndex", "trimManagedProcs"],
    "ops-server-helpers must trim managed subprocess buffers via selectManagedProcEvictionIndex + trimManagedProcs so running workers are never evicted",
    findings
  );
  checkForbiddenTokens(
    repoRoot,
    "packages/metrics/src/ops-server-helpers.ts",
    ["ctx.procs.pop()"],
    "ops-server-helpers must not blindly pop ctx.procs because tail eviction drops long-running workers",
    findings
  );
  checkRequiredTokens(
    repoRoot,
    "policy/generated-artifacts.json",
    ["packages/examples/capability-atlas.json", "packages/*/package.json"],
    "policy/generated-artifacts.json must cover capability-atlas.json and package.json semantic merge",
    findings
  );
  return findings;
};

/** Collects worker_autonomy_guard_violation Datalog atoms for Lion's modular repository policy engine. */
export const collectWorkerAutonomyGuardAtoms = (
  repoRoot: string
): readonly unknown[] => {
  return auditWorkerAutonomyGuards(repoRoot).map((finding) => [
    "worker_autonomy_guard_violation",
    ["quote", finding.subject],
    ["quote", finding.detail],
  ]);
};

export const workerAutonomyGuardsExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectWorkerAutonomyGuardAtoms(repoRoot),
  name: "worker-autonomy-guards",
};
