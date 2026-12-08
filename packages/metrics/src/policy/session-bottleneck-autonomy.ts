// Generated from specs/metrics/policy-session-bottleneck-autonomy.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure-leaf modular Lion policy collector enforcing AGENTS.md Goal #14 across every enumerated session completion boundary (interactive Stop hook, worker, merge-queue, research, Conductor drain), Mission Control visibility, and formal/TLA+ proofs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export const REQUIRED_SESSION_BOTTLENECK_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "packages/cli/src/agent-coord-sqlite.ts", "label": "sqlite-completions-table", "needle": "lion_session_completions" }, { "file": "packages/cli/src/agent-coord-sqlite.ts", "label": "stop-and-worker-auto-record", "needle": "recordCoordSessionCompletionOnDb" }, { "file": "packages/cli/src/hook-runner.ts", "label": "interactive-stop-hook", "needle": "releaseCoordSessionLocks" }, { "file": "packages/metrics/src/worker-cli.ts", "label": "worker-session-completion", "needle": "releaseCoordSessionLocks" }, { "file": "packages/metrics/src/session-bottleneck.ts", "label": "verified-kernel-and-drainer", "needle": "drainPendingSessionBottlenecksOnSession" }, { "file": "packages/metrics/src/ops-zero-click-autonomy.ts", "label": "conductor-auto-drain", "needle": "drainPendingSessionBottlenecksOnSession" }, { "file": "packages/metrics/src/merge-queue-cli.ts", "label": "merge-queue-session-boundary", "needle": "finalizeAndQueueSessionSlowestAspect" }, { "file": "packages/metrics/src/research-execute.ts", "label": "research-session-boundary", "needle": "finalizeAndQueueSessionSlowestAspect" }, { "file": "packages/metrics/ops/tabs/overview.lion.json", "label": "ops-session-bottlenecks-ui", "needle": "ops-session-bottlenecks-table" }, { "file": "packages/metrics/ops/proofs/session-bottleneck.formal.lion.json", "label": "formal-define-then-enumerate-proof", "needle": "session_bottleneck:define_then_enumerate_boundaries" }, { "file": "packages/metrics/ops/proofs/session-bottleneck.tla.lion.json", "label": "tla-refinement-proof", "needle": "tla:session_bottleneck_refines" }, { "file": "AGENTS.md", "label": "agents-goal-14", "needle": "slowest aspect" }];

/** Verifies every enumerated session completion boundary, Mission Control visibility, formal/TLA+ proofs, and AGENTS.md Goal #14 remain wired. */
export const collectSessionBottleneckAutonomyAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const root = resolve(repoRoot);
  for (const chk of REQUIRED_SESSION_BOTTLENECK_MARKERS) {
    {
      const full = join(root, chk.file);
      if (!(existsSync(full))) {
        atoms.push(["session_bottleneck_autonomy_problem", ["quote", chk.file], ["quote", chk.label], ["quote", "required file is missing"]]);
        continue;
      }
      const src = readFileSync(full, "utf8");
      if (!(src.includes(chk.needle))) {
        atoms.push(["session_bottleneck_autonomy_problem", ["quote", chk.file], ["quote", chk.label], ["quote", `missing required marker "${chk.needle}"`]]);
      }
    }
  }
  return atoms;
};

export const SESSION_BOTTLENECK_AUTONOMY_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectSessionBottleneckAutonomyAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "session-bottleneck-autonomy" ? `Restore post-session slowest-aspect auto-queueing (AGENTS.md Goal #14) in ${violation.subject} (${violation.detail}).` : undefined), "name": "session-bottleneck-autonomy" };
