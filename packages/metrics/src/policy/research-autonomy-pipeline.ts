// Generated from specs/metrics/policy-research-autonomy-pipeline.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion policy collector locking freshness-bounded research scheduling, latest-harvest lead ingestion, disjoint inbox lifecycle states, zombie watchdog recovery, bounded turns with zero USD spend or daily/weekly deep-dive caps, and formal/TLA+ proofs against regression.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REQUIRED_RESEARCH_AUTONOMY_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "kernel-scheduler", "needle": "selectScheduledResearchAction" }, { "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "kernel-inbox-state", "needle": "inboxStatusFromTerminalPhase" }, { "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "kernel-watchdog", "needle": "classifyResearchRunLiveness" }, { "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "kernel-turn-bounds", "needle": "DEFAULT_RESEARCH_MAX_TURNS" }, { "file": "packages/metrics/src/research-watchdog.ts", "label": "watchdog-scheduler", "needle": "planOpsScheduledResearchAction" }, { "file": "packages/metrics/src/research-watchdog.ts", "label": "watchdog-reconciler", "needle": "reconcileZombieResearchRuns" }, { "file": "packages/metrics/src/ops-server.ts", "label": "ops-server-fresh-scheduler", "needle": "planOpsScheduledResearchAction" }, { "file": "packages/metrics/src/ops-server.ts", "label": "ops-server-disjoint-inbox", "needle": "isInboxLeadPendingResearch" }, { "file": "packages/metrics/src/ops-server-helpers.ts", "label": "ops-helpers-watchdog", "needle": "reconcileZombieResearchRuns" }, { "file": "packages/metrics/src/ops-server-helpers.ts", "label": "ops-helpers-pending-status", "needle": "\"status\": \"pending\"" }, { "file": "packages/metrics/src/research-scout.ts", "label": "scout-ingest-latest-harvest", "needle": "latest-harvest.json" }, { "file": "packages/metrics/src/research-runner.ts", "label": "runner-disjoint-inbox", "needle": "pickNextEligibleInboxLead" }, { "file": "packages/metrics/src/research-execute-helpers.ts", "label": "helpers-disjoint-inbox", "needle": "isInboxLeadPendingResearch" }, { "file": "packages/metrics/src/research-execute.ts", "label": "execute-bounded-turns", "needle": "DEFAULT_RESEARCH_MAX_TURNS" }, { "file": "packages/metrics/src/research-execute.ts", "label": "execute-terminal-inbox-map", "needle": "inboxStatusFromTerminalPhase" }, { "file": "packages/metrics/ops/proofs/research-autonomy-pipeline.formal.lion.json", "label": "formal-proof", "needle": "res_autonomy:comprehensiveness_all_five_classes" }, { "file": "packages/metrics/ops/proofs/research-autonomy-pipeline.tla.lion.json", "label": "tla-proof", "needle": "tla:research_autonomy_refines" }];

const FORBIDDEN_RESEARCH_CAP_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "research/charter.json", "label": "no-usd-spend-cap-charter-per-run", "needle": "perRunMaxCents" }, { "file": "research/charter.json", "label": "no-usd-spend-cap-charter-daily", "needle": "dailyMaxCents" }, { "file": "research/charter.json", "label": "no-usd-spend-cap-charter-weekly", "needle": "weeklyMaxCents" }, { "file": "research/charter.json", "label": "no-deep-dive-cap-charter-daily", "needle": "dailyDeepDiveCap" }, { "file": "research/charter.json", "label": "no-deep-dive-cap-charter-weekly", "needle": "weeklyDeepDiveCap" }, { "file": "packages/metrics/src/research-runner-kernel.ts", "label": "no-deep-dive-cap-runner-clamp", "needle": "clampDailyDeepDiveCap" }, { "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "no-deep-dive-cap-autonomy-kernel", "needle": "dailyDeepDiveCap" }, { "file": "packages/metrics/ops/tabs/researchers.lion.json", "label": "no-deep-dive-cap-ui-daily", "needle": "Daily Deep Dives" }, { "file": "packages/metrics/ops/tabs/researchers.lion.json", "label": "no-deep-dive-cap-ui-weekly", "needle": "Weekly Deep Dives" }, { "file": "packages/metrics/src/research-execute.ts", "label": "no-usd-spend-cap-execute", "needle": "maxBudgetUsd" }, { "file": "packages/agent/src/dogfood-runner.ts", "label": "no-usd-spend-cap-dogfood-default", "needle": "options.maxBudgetUsd ?? 15" }];

/** Collects policy_violation atoms for any missing autonomous research pipeline guard, watchdog hook, inbox state separation, formal/TLA+ proof, or reintroduced USD spend or daily/weekly deep-dive cap. */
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
  for (const fchk of FORBIDDEN_RESEARCH_CAP_MARKERS) {
    {
      const full = join(root, fchk.file);
      if (!(existsSync(full))) {
        continue;
      }
      const src = readFileSync(full, "utf8");
      if (src.includes(fchk.needle)) {
        atoms.push(["research_autonomy_pipeline_problem", ["quote", fchk.file], ["quote", fchk.label], ["quote", `forbidden research cap marker "${fchk.needle}" present`]]);
      }
    }
  }
  return atoms;
};

export const RESEARCH_AUTONOMY_PIPELINE_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectResearchAutonomyPipelineAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "research-autonomy-pipeline" ? `Keep autonomous research pipeline wiring, uncapped (no USD spend or daily/weekly deep-dive cap) guards, and proofs intact in ${violation.subject} (${violation.detail}).` : undefined), "name": "research-autonomy-pipeline" };
