// Generated from specs/metrics/merge-queue-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for live git-worktree speculative merge-queue conductor (bun run merge-queue).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { clampMergeWindow, type MergeQueueCliOptions, runMergeQueueCli } from "./src/merge-queue-cli.ts";
import { readArguments } from "./src/report.ts";

export const KNOWN_MERGE_QUEUE_FLAGS: readonly string[] = ["drain-all", "dry-run", "help", "json", "no-default-validate", "status"];

const parseIntOr = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) {
    return fallback;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
};

/** Parses bun run merge-queue arguments with strict unknown-flag detection. */
export const parseMergeQueueArgs = (argv: readonly string[]): MergeQueueCliOptions => {
  const args = readArguments(argv, ["branches", "max-attempts", "max-window", "min-epoch", "regen-cmd", "store", "target", "validate-cmd", "window"]);
  const branches: string[] = [];
  for (const entry of args.optionAll("branches")) {
    for (const part of entry.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        branches.push(trimmed);
      }
    }
  }
  return { branches, "drainAll": args.flag("drain-all"), "dryRun": args.flag("dry-run"), "help": args.flag("help"), "json": args.flag("json"), "maxAttempts": parseIntOr(args.option("max-attempts"), 3), "maxWindow": clampMergeWindow(parseIntOr(args.option("max-window"), 8)), "minEpoch": parseIntOr(args.option("min-epoch"), 1), "noDefaultValidate": args.flag("no-default-validate"), "regenCmd": args.option("regen-cmd"), "statusOnly": args.flag("status"), "storePath": args.option("store"), "targetBranch": (args.option("target") ?? "main"), "unknownFlags": args.unknownFlags(KNOWN_MERGE_QUEUE_FLAGS), "validateCmd": args.option("validate-cmd"), "window": clampMergeWindow(parseIntOr(args.option("window"), 4)) };
};

if (import.meta.main) {
  ((async () => await runMergeQueueCli(parseMergeQueueArgs(process.argv.slice(2)))))();
}
