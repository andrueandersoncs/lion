// Generated from specs/metrics/merge-queue-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for live git-worktree speculative merge-queue conductor (bun run merge-queue).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { clampMergeWindow, type MergeQueueCliOptions, runMergeQueueCli } from "./src/merge-queue-cli.ts";
import { readArguments } from "./src/report.ts";

export const KNOWN_MERGE_QUEUE_FLAGS: readonly string[] = ["auto-push", "auto-resolve-conflicts", "drain-all", "dry-run", "help", "json", "no-auto-push", "no-auto-resolve-conflicts", "no-default-validate", "no-drain-all", "no-refresh-probes", "require-verification-gate", "single-batch", "status"];

const parseIntOr = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) {
    return fallback;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
};

/** Parses bun run merge-queue arguments with strict unknown-flag detection. */
export const parseMergeQueueArgs = (argv: readonly string[]): MergeQueueCliOptions => {
  const args = readArguments(argv, ["branches", "effort", "max-attempts", "max-conflict-resolves", "max-window", "min-epoch", "model", "regen-cmd", "runner", "store", "target", "validate-cmd", "window"]);
  const branches: string[] = [];
  for (const entry of args.optionAll("branches")) {
    for (const part of entry.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        branches.push(trimmed);
      }
    }
  }
  return { "autoPush": !(args.flag("no-auto-push")), "autoResolveConflicts": !(args.flag("no-auto-resolve-conflicts")), branches, "conflictEffort": args.option("effort"), "conflictModel": args.option("model"), "conflictRunner": ((args.option("runner") ?? "lion") as "agy" | "cmd" | "lion" | "lion-agent" | undefined), "drainAll": (!(args.flag("no-drain-all")) && !(args.flag("single-batch"))), "dryRun": args.flag("dry-run"), "help": args.flag("help"), "json": args.flag("json"), "maxAttempts": parseIntOr(args.option("max-attempts"), 3), "maxConflictResolves": parseIntOr(args.option("max-conflict-resolves"), 2), "maxWindow": clampMergeWindow(parseIntOr(args.option("max-window"), 8)), "minEpoch": parseIntOr(args.option("min-epoch"), 1), "noDefaultValidate": args.flag("no-default-validate"), "noRefreshProbes": args.flag("no-refresh-probes"), "regenCmd": args.option("regen-cmd"), "requireVerificationGate": args.flag("require-verification-gate"), "statusOnly": args.flag("status"), "storePath": args.option("store"), "targetBranch": (args.option("target") ?? "main"), "unknownFlags": args.unknownFlags(KNOWN_MERGE_QUEUE_FLAGS), "validateCmd": args.option("validate-cmd"), "window": clampMergeWindow(parseIntOr(args.option("window"), 4)) };
};

if (import.meta.main) {
  ((async () => await runMergeQueueCli(parseMergeQueueArgs(process.argv.slice(2)))))();
}
