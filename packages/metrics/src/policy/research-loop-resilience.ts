// Generated from specs/metrics/policy-research-loop-resilience.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion policy collector locking Mission Control research scheduler-executor allowance parity, half-open yield breaker recovery, universal managed-loop fast-crash backoff, zero raw stderr ?? stdout diagnostic swallowing across packages/metrics/src/, and formal/TLA+ proofs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REQUIRED_RESILIENCE_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "packages/metrics/src/research-ledger-kernel.ts", "label": "ledger-last-ts", "needle": "extractLastLedgerTimestampMs" }, { "file": "packages/metrics/src/research-runner-kernel.ts", "label": "yield-half-open", "needle": "resolveEffectiveResearchAllowance" }, { "file": "packages/metrics/src/research-runner-kernel.ts", "label": "yield-remaining", "needle": "computeYieldBreakerRemainingMs" }, { "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "allowance-allowed", "needle": "isResearchAllowanceAllowed" }, { "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "managed-research-dispatch", "needle": "canDispatchManagedResearchLoop" }, { "file": "packages/metrics/src/research-autonomy-kernel.ts", "label": "non-swallowing-diag", "needle": "formatProcessDiagnosticOutput" }, { "file": "packages/metrics/src/research-watchdog.ts", "label": "watchdog-allowance-parity", "needle": "isResearchAllowanceAllowed" }, { "file": "packages/metrics/src/research-execute.ts", "label": "execute-half-open", "needle": "resolveEffectiveResearchAllowance" }, { "file": "packages/metrics/src/research-execute.ts", "label": "execute-diag", "needle": "formatProcessDiagnosticOutput" }, { "file": "packages/metrics/src/ops-snapshot-readers.ts", "label": "budget-allowance", "needle": "yieldBreakerTripped" }, { "file": "packages/metrics/src/ops-zero-click-autonomy.ts", "label": "zero-click-research-gate", "needle": "evaluateOpsResearchDispatchGate" }, { "file": "packages/metrics/src/ops-server-helpers.ts", "label": "universal-exit-breaker", "needle": "applyOpsManagedExitCircuitBreaker" }, { "file": "packages/metrics/src/ops-server.ts", "label": "ops-server-research-gate", "needle": "evaluateOpsResearchDispatchGate" }, { "file": "packages/metrics/src/ops-server.ts", "label": "ops-server-exit-breaker", "needle": "applyOpsManagedExitCircuitBreaker" }, { "file": "packages/metrics/ops/tabs/researchers.lion.json", "label": "ops-ui-yield-breaker", "needle": "yieldBreakerTripped" }, { "file": "packages/metrics/ops/tabs/researchers.lion.json", "label": "ops-ui-crash-backoff", "needle": "researchCircuitTripped" }, { "file": "packages/metrics/ops/proofs/research-circuit-breaker-loop.formal.lion.json", "label": "formal-proof", "needle": "res_loop:comprehensiveness_all_classes_and_loops" }, { "file": "packages/metrics/ops/proofs/research-circuit-breaker-loop.tla.lion.json", "label": "tla-proof", "needle": "tla:research_loop_breaker_refines" }];

const SWALLOWED_STDERR_STDOUT_RE: RegExp = /\.stderr\s*\?\?\s*[A-Za-z0-9_$.]+\.stdout/;

/** Collects policy_violation atoms for any missing research-loop resilience guard, proof shard, or raw stderr ?? stdout diagnostic pattern in packages/metrics/src/. */
export const collectResearchLoopResilienceAtoms = (repoRoot: string): readonly unknown[] => {
  const root = resolve(repoRoot);
  const atoms = [] as unknown[];
  for (const chk of REQUIRED_RESILIENCE_MARKERS) {
    {
      const full = join(root, chk.file);
      if (!(existsSync(full))) {
        atoms.push(["research_loop_resilience_problem", ["quote", chk.file], ["quote", chk.label], ["quote", "required file is missing"]]);
        continue;
      }
      const src = readFileSync(full, "utf8");
      if (!(src.includes(chk.needle))) {
        atoms.push(["research_loop_resilience_problem", ["quote", chk.file], ["quote", chk.label], ["quote", `missing required marker "${chk.needle}"`]]);
      }
    }
  }
  const metricsSrcDir = join(root, "packages/metrics/src");
  if (existsSync(metricsSrcDir)) {
    const entries = readdirSync(metricsSrcDir, { "withFileTypes": true });
    for (const entry of entries) {
      {
        if (!(entry.isFile()) || !(entry.name.endsWith(".ts")) || entry.name.endsWith(".test.ts")) {
          continue;
        }
        const relPath = `packages/metrics/src/${entry.name}`;
        const content = readFileSync(join(metricsSrcDir, entry.name), "utf8");
        if (SWALLOWED_STDERR_STDOUT_RE.test(content)) {
          atoms.push(["research_loop_resilience_problem", ["quote", relPath], ["quote", "swallowed-stdout-diagnostic"], ["quote", "raw .stderr ?? .stdout swallows stdout when stderr is empty string; use formatProcessDiagnosticOutput"]]);
        }
      }
    }
  }
  return atoms;
};

export const RESEARCH_LOOP_RESILIENCE_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectResearchLoopResilienceAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "research-loop-resilience" ? `Keep Mission Control research loop resilience guards and non-swallowing diagnostics intact in ${violation.subject} (${violation.detail}).` : undefined), "name": "research-loop-resilience" };
