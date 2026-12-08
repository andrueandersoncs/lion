// Generated from specs/metrics/policy-worker-worktree-and-parser-safety.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion policy collector enforcing JSON-first Agy turn parsing in model-helpers.ts, fail-closed dirty-tree and live owner-PID temp-worktree pruning guards across ops-kernel/worktree-lifecycle/merge-queue-recovery/ops-server-helpers/worker-cli, and verified formal/TLA+ proof shards.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REQUIRED_WORKTREE_PARSER_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "packages/agent/src/model-helpers.ts", "label": "agent-json-first-parser", "needle": "tryParseAgyTurnJson" }, { "file": "packages/agent/src/model-helpers.ts", "label": "agent-anchored-fence-regex", "needle": "AGY_ANCHORED_JSON_FENCE_RE" }, { "file": "packages/metrics/src/ops-kernel.ts", "label": "kernel-dirty-worktree-guard", "needle": "isDirty: boolean" }, { "file": "packages/metrics/src/worktree-lifecycle.ts", "label": "worktree-owner-pid-writer", "needle": "writeWorktreeOwnerPid" }, { "file": "packages/metrics/src/worktree-lifecycle.ts", "label": "worktree-owner-pid-reader", "needle": "readWorktreeOwnerPid" }, { "file": "packages/metrics/src/worktree-lifecycle.ts", "label": "worktree-dirty-checker", "needle": "isWorktreeDirty" }, { "file": "packages/metrics/src/worktree-lifecycle.ts", "label": "worktree-self-repair-ensure", "needle": "ensureWorkerWorktreeExists" }, { "file": "packages/metrics/src/merge-queue-recovery.ts", "label": "pruner-owner-pid-and-dirty-guard", "needle": "readWorktreeOwnerPid" }, { "file": "packages/metrics/src/ops-server-helpers.ts", "label": "ops-claimed-task-worktree-protection", "needle": "normalizeBranchSlug" }, { "file": "packages/metrics/src/worker-cli.ts", "label": "worker-owner-pid-and-self-repair", "needle": "ensureWorkerWorktreeExists" }, { "file": "packages/metrics/ops/proofs/worker-worktree-and-parser-safety.formal.lion.json", "label": "formal-proof-shard", "needle": "safety:worktree_never_pruned_when_dirty_or_live_pid" }, { "file": "packages/metrics/ops/proofs/worker-worktree-and-parser-safety.tla.lion.json", "label": "tla-proof-shard", "needle": "tla:worker_worktree_and_parser_safety" }];

/** Policy extension enforcing live owner-PID + dirty-tree temp worktree pruning safety and JSON-first Agy turn parsing across @lionlang/agent and @lionlang/metrics. */
export const WORKER_WORKTREE_AND_PARSER_SAFETY_EXTENSION: PolicyExtensionSpec = { "collectAtoms": (repoRoot) => collectWorkerWorktreeAndParserSafetyAtoms(repoRoot), "formatHint": (violation: PolicyViolationHintInput) => violation.kind === "worker-worktree-and-parser-safety" ? `${"Restore live owner-PID/dirty worktree pruning guard or JSON-first turn parser in "}${violation.subject}${" ("}${violation.detail}${"); see policy/friction/fix-worker-worktree-pruning-and-json-fence-parser.json"}` : undefined, "name": "worker-worktree-and-parser-safety" };

/** Checks that JSON-first Agy turn parsing, live owner-PID and dirty-tree temp worktree pruning guards, self-repair worktree recreation, and formal/TLA+ proof shards stay wired. */
const collectWorkerWorktreeAndParserSafetyAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms: unknown[] = [];
  for (const m of REQUIRED_WORKTREE_PARSER_MARKERS) {
    {
      const abs = join(repoRoot, m.file);
      if (!(existsSync(abs))) {
        atoms.push(["worker_worktree_and_parser_safety_problem", ["quote", m.file], ["quote", `${"missing file for "}${m.label}`]]);
        continue;
      }
      const text = readFileSync(abs, "utf8");
      if (!(text.includes(m.needle))) {
        atoms.push(["worker_worktree_and_parser_safety_problem", ["quote", m.file], ["quote", `${"missing marker "}${m.label}`]]);
      }
    }
  }
  return atoms;
};
