// Generated from specs/metrics/policy-iteration-speed-telemetry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion policy collector verifying continuous Iteration Speed telemetry wiring across SQLite storage, async-verify, merge-queue, worker-cli, Mission Control goals/UI, formal/TLA+ proof shards, and AGENTS.md.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REQUIRED_ITERATION_CHECKS: readonly { readonly file: string; readonly needle: string; readonly label: string }[] = [{ "file": "packages/cli/src/agent-coord-sqlite.ts", "label": "sqlite-table", "needle": "lion_iteration_timings" }, { "file": "packages/metrics/src/iteration-speed-kernel.ts", "label": "verified-kernel", "needle": "computeIterationSpeedIndexPct" }, { "file": "packages/metrics/src/work-provenance.ts", "label": "velocity-goal", "needle": "iteration-speed-fast" }, { "file": "packages/metrics/src/ops-autonomy-data.ts", "label": "ops-data", "needle": "optimize-iteration-bottleneck" }, { "file": "packages/metrics/src/merge-queue-cli-helpers.ts", "label": "merge-queue-hook", "needle": "recordIterationTimingSafe" }, { "file": "packages/metrics/src/worker-cli.ts", "label": "worker-hook", "needle": "recordIterationTimingSafe" }, { "file": "packages/metrics/src/ops-async-verify.ts", "label": "async-verify-hook", "needle": "recordIterationTimingSafe" }, { "file": "packages/metrics/ops/tabs/overview.lion.json", "label": "ops-ui", "needle": "ops-iteration-speed-card" }, { "file": "packages/metrics/ops/proofs/iteration-speed.formal.lion.json", "label": "formal-proof", "needle": "iter:recursive_loop_phase_comprehensiveness" }, { "file": "packages/metrics/ops/proofs/iteration-speed-tla.lion.json", "label": "tla-proof", "needle": "tla:iter_speed_monitoring_refines" }, { "file": "AGENTS.md", "label": "agents-md", "needle": "iteration-speed" }];

/** Collects iteration_speed_telemetry_problem atoms whenever any required Iteration Speed telemetry store, loop hook, Mission Control UI/goal, formal/TLA+ proof shard, or AGENTS.md wiring is missing. */
export const collectIterationSpeedTelemetryAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const root = resolve(repoRoot);
  for (const chk of REQUIRED_ITERATION_CHECKS) {
    {
      const full = join(root, chk.file);
      if (!(existsSync(full))) {
        atoms.push(["iteration_speed_telemetry_problem", ["quote", chk.file], ["quote", chk.label], ["quote", "required file is missing"]]);
        continue;
      }
      const src = readFileSync(full, "utf8");
      if (!(src.includes(chk.needle))) {
        atoms.push(["iteration_speed_telemetry_problem", ["quote", chk.file], ["quote", chk.label], ["quote", `missing required marker "${chk.needle}"`]]);
      }
    }
  }
  return atoms;
};

export const ITERATION_SPEED_TELEMETRY_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectIterationSpeedTelemetryAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "iteration-speed-telemetry-problem" ? `Restore Iteration Speed telemetry wiring in ${violation.subject} (${violation.detail}).` : undefined), "name": "iteration-speed-telemetry" };
