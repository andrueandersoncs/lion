// Generated from specs/metrics/policy-infinite-agent-retry-loop.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion policy collector locking continuous WIP-resuming retry, starvation-free round-robin rotation, formal/TLA+ proofs, and zero terminal failed/quarantined failure sinks across Research, Workers, and Merge Queue.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REQUIRED_INFINITE_RETRY_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "packages/metrics/src/infinite-retry-kernel.ts", "label": "kernel-research-wave", "needle": "classifyResearchWaveAction" }, { "file": "packages/metrics/src/infinite-retry-kernel.ts", "label": "kernel-worker-wave", "needle": "classifyWorkerRepairWaveAction" }, { "file": "packages/metrics/src/infinite-retry-kernel.ts", "label": "kernel-round-robin-ts", "needle": "computeRoundRobinRotatedTimestamp" }, { "file": "packages/metrics/src/infinite-retry-kernel.ts", "label": "kernel-retry-backoff", "needle": "computeRetryBackoffMs" }, { "file": "packages/metrics/src/research-execute.ts", "label": "research-continuous-wave", "needle": "classifyResearchWaveAction" }, { "file": "packages/metrics/src/research-execute.ts", "label": "research-wip-resume", "needle": "prepareResearchWorktreeForRun" }, { "file": "packages/metrics/src/research-watchdog.ts", "label": "watchdog-retrying-recovery", "needle": "markZombieInboxRetrying" }, { "file": "packages/metrics/src/research-watchdog.ts", "label": "watchdog-round-robin-pick", "needle": "pickNextEligibleInboxLead" }, { "file": "packages/metrics/src/research-ledger-kernel.ts", "label": "ledger-wip-checkpoint", "needle": "wip_checkpoint" }, { "file": "packages/metrics/src/work-queue.ts", "label": "queue-continuous-reopen", "needle": "reopenWorkTaskForContinuousRetry" }, { "file": "packages/metrics/src/work-queue.ts", "label": "queue-round-robin-tail", "needle": "computeRoundRobinRotatedTimestamp" }, { "file": "packages/metrics/src/worker-cli.ts", "label": "worker-continuous-repair", "needle": "classifyWorkerRepairWaveAction" }, { "file": "packages/metrics/src/worker-cli.ts", "label": "worker-continuous-reopen", "needle": "reopenWorkTaskForContinuousRetry" }, { "file": "packages/metrics/src/merge-queue.ts", "label": "merge-continuous-reopen", "needle": "reopenWorkTaskForContinuousRetry" }, { "file": "packages/metrics/ops/tabs/researchers.lion.json", "label": "ops-ui-retrying-status", "needle": "\"retrying\"" }, { "file": "packages/metrics/ops/proofs/infinite-agent-retry-loop.formal.lion.json", "label": "formal-proof", "needle": "infinite_retry:comprehensiveness_all_three_loops" }, { "file": "packages/metrics/ops/proofs/infinite-agent-retry-loop.tla.lion.json", "label": "tla-proof", "needle": "tla:infinite_retry_refines_monotonic_completion" }];

const FORBIDDEN_TERMINAL_FAILURE_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "packages/metrics/src/research-quality-kernel.ts", "label": "no-save-wip-fail", "needle": "save_wip_fail" }, { "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "no-failed-phase-autonomy", "needle": "\"failed\"" }, { "file": "packages/metrics/src/research-runner-kernel.ts", "label": "no-failed-phase-runner", "needle": "\"failed\"" }, { "file": "packages/metrics/src/research-execute.ts", "label": "no-failed-status-execute", "needle": "\"failed\"" }, { "file": "packages/metrics/src/research-watchdog.ts", "label": "no-zombie-failed", "needle": "markZombieInboxFailed" }, { "file": "packages/metrics/src/worker-procedure-kernel.ts", "label": "no-quarantine-predicate", "needle": "shouldQuarantineTask" }, { "file": "packages/metrics/src/work-queue.ts", "label": "no-quarantine-reopen", "needle": "reopenOrQuarantineWorkTask" }, { "file": "packages/metrics/src/work-queue.ts", "label": "no-quarantined-status-queue", "needle": "\"quarantined\"" }, { "file": "packages/metrics/src/worker-cli.ts", "label": "no-worker-max-attempts", "needle": "DEFAULT_WORKER_MAX_ATTEMPTS" }, { "file": "packages/metrics/src/worker-cli.ts", "label": "no-worker-quarantine-call", "needle": "reopenOrQuarantineWorkTask" }, { "file": "packages/metrics/src/merge-queue.ts", "label": "no-merge-quarantine-count", "needle": "quarantinedTasks" }, { "file": "packages/metrics/src/merge-queue.ts", "label": "no-merge-quarantine-decision", "needle": "\"quarantine\"" }, { "file": "packages/metrics/src/merge-queue-cli.ts", "label": "no-merge-cli-quarantine", "needle": "quarantinedTasks" }, { "file": "packages/metrics/worker.ts", "label": "no-worker-max-attempts-flag", "needle": "--max-attempts" }, { "file": "packages/metrics/merge-queue.ts", "label": "no-merge-max-attempts-flag", "needle": "--max-attempts" }];

/** Collects policy_violation atoms for any missing continuous retry loop wiring/proof or any reintroduced terminal failed/quarantined sink across Research, Workers, and Merge Queue. */
export const collectInfiniteAgentRetryLoopAtoms = (repoRoot: string): readonly unknown[] => {
  const root = resolve(repoRoot);
  const atoms = [] as unknown[];
  for (const chk of REQUIRED_INFINITE_RETRY_MARKERS) {
    {
      const full = join(root, chk.file);
      if (!(existsSync(full))) {
        atoms.push(["infinite_retry_loop_problem", ["quote", chk.file], ["quote", chk.label], ["quote", "required file is missing"]]);
        continue;
      }
      const src = readFileSync(full, "utf8");
      if (!(src.includes(chk.needle))) {
        atoms.push(["infinite_retry_loop_problem", ["quote", chk.file], ["quote", chk.label], ["quote", `missing required marker "${chk.needle}"`]]);
      }
    }
  }
  for (const fchk of FORBIDDEN_TERMINAL_FAILURE_MARKERS) {
    {
      const full = join(root, fchk.file);
      if (!(existsSync(full))) {
        continue;
      }
      const src = readFileSync(full, "utf8");
      if (src.includes(fchk.needle)) {
        atoms.push(["infinite_retry_loop_problem", ["quote", fchk.file], ["quote", fchk.label], ["quote", `forbidden terminal failure marker "${fchk.needle}" present`]]);
      }
    }
  }
  return atoms;
};

export const INFINITE_AGENT_RETRY_LOOP_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectInfiniteAgentRetryLoopAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "infinite-agent-retry-loop" ? `Preserve continuous WIP-resuming retry loops and zero terminal failed/quarantined sinks in ${violation.subject} (${violation.detail}).` : undefined), "name": "infinite-agent-retry-loop" };
