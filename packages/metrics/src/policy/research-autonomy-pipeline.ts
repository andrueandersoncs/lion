// Generated from specs/metrics/policy-research-autonomy-pipeline.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion policy collector locking freshness-bounded research scheduling, latest-harvest lead ingestion, disjoint inbox lifecycle states, zombie watchdog recovery, live per-run budget enforcement, and formal/TLA+ proofs against regression.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REQUIRED_RESEARCH_AUTONOMY_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "kernel-scheduler", "needle": "selectScheduledResearchAction" }, { "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "kernel-inbox-state", "needle": "inboxStatusFromTerminalPhase" }, { "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "kernel-watchdog", "needle": "classifyResearchRunLiveness" }, { "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "kernel-budget", "needle": "computeRemainingRunBudgetCents" }, { "file": "packages/metrics/src/research-watchdog.ts", "label": "watchdog-scheduler", "needle": "planOpsScheduledResearchAction" }, { "file": "packages/metrics/src/research-watchdog.ts", "label": "watchdog-reconciler", "needle": "reconcileZombieResearchRuns" }, { "file": "packages/metrics/src/ops-server.ts", "label": "ops-server-fresh-scheduler", "needle": "planOpsScheduledResearchAction" }, { "file": "packages/metrics/src/ops-server.ts", "label": "ops-server-disjoint-inbox", "needle": "isInboxLeadPendingResearch" }, { "file": "packages/metrics/src/ops-server-helpers.ts", "label": "ops-helpers-watchdog", "needle": "reconcileZombieResearchRuns" }, { "file": "packages/metrics/src/ops-server-helpers.ts", "label": "ops-helpers-pending-status", "needle": "\"status\": \"pending\"" }, { "file": "packages/metrics/src/research-scout.ts", "label": "scout-ingest-latest-harvest", "needle": "latest-harvest.json" }, { "file": "packages/metrics/src/research-runner.ts", "label": "runner-disjoint-inbox", "needle": "isInboxLeadPendingResearch" }, { "file": "packages/metrics/src/research-execute.ts", "label": "execute-live-budget", "needle": "maxBudgetUsd" }, { "file": "packages/metrics/src/research-execute.ts", "label": "execute-terminal-inbox-map", "needle": "inboxStatusFromTerminalPhase" }, { "file": "packages/metrics/ops/proofs/research-autonomy-pipeline.formal.lion.json", "label": "formal-proof", "needle": "res_autonomy:comprehensiveness_all_five_classes" }, { "file": "packages/metrics/ops/proofs/research-autonomy-pipeline.tla.lion.json", "label": "tla-proof", "needle": "tla:research_autonomy_refines" }];

/** Collects policy_violation atoms for any missing autonomous research pipeline guard, watchdog hook, inbox state separation, live budget enforcement, or formal/TLA+ proof. */
export const collectResearchAutonomyPipelineAtoms = (repoRoot: string): readonly unknown[] => {
  const root = resolve(repoRoot);
  const atoms = [] as unknown[];
  for (const chk of REQUIRED_RESEARCH_AUTONOMY_MARKERS) {
    {
      const full = join(root, chk.file);
      if (!(existsSync(full))) {
        atoms.push(["research_autonomy_pipeline_problem", ["quote", chk.file], ["quote", chk.label], ["quote", "required file is missing"]]);
        continue;
      }
      const src = readFileSync(full, "utf8");
      if (!(src.includes(chk.needle))) {
        atoms.push(["research_autonomy_pipeline_problem", ["quote", chk.file], ["quote", chk.label], ["quote", `missing required marker "${chk.needle}"`]]);
      }
    }
  }
  return atoms;
};

export const RESEARCH_AUTONOMY_PIPELINE_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectResearchAutonomyPipelineAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "research-autonomy-pipeline" ? `Keep autonomous research pipeline wiring and proofs intact in ${violation.subject} (${violation.detail}).` : undefined), "name": "research-autonomy-pipeline" };
