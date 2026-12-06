// Generated from specs/metrics/policy-worker-autonomy-guards.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing structural anti-regression guards for autonomous WAL rollback, fence propagation, worker ephemeral prime isolation, pre-merge merging handoff, and generated artifact coverage.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface WorkerAutonomyGuardFinding {
  readonly detail: string;
  readonly subject: string;
}

const checkRequiredTokens = (repoRoot: string, relPath: string, tokens: readonly string[], detail: string, findings: WorkerAutonomyGuardFinding[]): void => {
  const fullPath = join(repoRoot, relPath);
  if (!(existsSync(fullPath))) {
    return;
  }
  const text = readFileSync(fullPath, "utf8");
  for (const tok of tokens) {
    if (!(text.includes(tok))) {
      {
        findings.push({ "detail": `${detail} (missing: ${tok})`, "subject": relPath });
        return;
      }
    }
  }
  return;
};

const checkForbiddenTokens = (repoRoot: string, relPath: string, tokens: readonly string[], detail: string, findings: WorkerAutonomyGuardFinding[]): void => {
  const fullPath = join(repoRoot, relPath);
  if (!(existsSync(fullPath))) {
    return;
  }
  const text = readFileSync(fullPath, "utf8");
  for (const tok of tokens) {
    if (text.includes(tok)) {
      {
        findings.push({ "detail": `${detail} (forbidden: ${tok})`, "subject": relPath });
        return;
      }
    }
  }
  return;
};

/** Audits core journal rollback, queue fence propagation, worker ephemeral prime isolation, merging handoff, and generated artifact coverage against autonomous worker regressions. */
export const auditWorkerAutonomyGuards = (repoRoot: string): readonly WorkerAutonomyGuardFinding[] => {
  const findings = [] as WorkerAutonomyGuardFinding[];
  checkRequiredTokens(repoRoot, "packages/core/src/logic/journal.ts", ["restoreDatabaseSnapshot", "cloneDatabase", "spines.size === 0"], "JournaledDatabase must restore in-memory snapshots on rollback instead of replaying the full WAL", findings);
  checkRequiredTokens(repoRoot, "packages/metrics/src/queue-cli.ts", ["isTransientWalFenceError", "compactEvery", "compactSharedQueue", "new ObjectStoreJournalStore"], "queue-cli must propagate WAL fencing errors immediately, defer writer claim until after WAL replay, and enable periodic WAL compaction", findings);
  checkRequiredTokens(repoRoot, "packages/metrics/src/mcp-repo.ts", ["LION_WORKER_ID", "compactEvery", "hasMissingSchemaRelations", "filterNewSchemaForms"], "mcp-repo must isolate worker project:prime into ephemeral mode, preserve work/clock, and evolve all missing WAL schema relations", findings);
  checkForbiddenTokens(repoRoot, "packages/metrics/src/mcp-repo.ts", ["hasInitializedProjectSchema"], "mcp-repo must not regress to hardcoded relation-subset WAL schema readiness probes", findings);
  checkRequiredTokens(repoRoot, "packages/metrics/src/worker-cli.ts", ["markWorkTaskMerging", "reopenOrQuarantineWorkTask", "hbInFlight"], "worker-cli must transition committed branches to merging (never done pre-merge) with single-flight heartbeats and quarantine", findings);
  checkRequiredTokens(repoRoot, "packages/metrics/src/merge-queue-cli.ts", ["completeMergedWorkTask", "findCheckedOutBranchWorktree", "reopenOrQuarantineWorkTask"], "merge-queue-cli must advance checked-out worktrees safely and settle work/task status on merge or rejection", findings);
  checkRequiredTokens(repoRoot, "policy/generated-artifacts.json", ["packages/examples/capability-atlas.json", "packages/*/package.json"], "policy/generated-artifacts.json must cover capability-atlas.json and package.json semantic merge", findings);
  return findings;
};

/** Collects worker_autonomy_guard_violation Datalog atoms for Lion's modular repository policy engine. */
export const collectWorkerAutonomyGuardAtoms = (repoRoot: string): readonly unknown[] => {
  return (auditWorkerAutonomyGuards(repoRoot)).map(((finding) => ["worker_autonomy_guard_violation", ["quote", finding.subject], ["quote", finding.detail]]));
};

export const formatWorkerAutonomyGuardHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "worker-autonomy-guard-violation" ? `restore autonomous worker-queue resilience guard in ${violation.subject} (${violation.detail})` : undefined;

export const workerAutonomyGuardsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectWorkerAutonomyGuardAtoms(repoRoot)), "formatHint": formatWorkerAutonomyGuardHint, "name": "worker-autonomy-guards" };
