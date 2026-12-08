// Generated from specs/metrics/consolidator-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for bun run consolidate — measures whole-repo Power Density and Complexity Vector, mines zero-loss consolidation opportunities across the 6x5 frontier, verifies before/after Pareto refinement, and optionally drains top opportunities into work/task.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { drainConsolidationOpportunitiesOnSession, formatConsolidationReport, summarizeConsolidationState } from "./src/consolidator.ts";
import { type SharedQueueSessionHandle, withSharedQueueRetry } from "./src/queue-cli.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

export interface ConsolidatorCliOptions {
  readonly drain: boolean;
  readonly force: boolean;
  readonly help: boolean;
  readonly json: boolean;
  readonly mine: boolean;
  readonly storePath: string | undefined;
}

export const KNOWN_CONSOLIDATE_FLAGS: readonly string[] = ["drain", "force", "help", "json", "mine", "status"];

const CONSOLIDATE_USAGE: string = "Usage: bun run consolidate [--status|--mine|--drain [--force] [--store <path>]] [--json] [--help]\n\nMeasures whole-repo Power Density (verified capabilities / Complexity Vector), mines zero-loss consolidation opportunities across the 6x5 frontier, and optionally drains top tasks into work/task.\n";

/** Parses and strictly validates CLI arguments for bun run consolidate. */
export const parseConsolidatorArgs = (argv: readonly string[]): ConsolidatorCliOptions => {
  const args = readArguments(argv, ["store"]);
  assertKnownFlags("consolidate", args, KNOWN_CONSOLIDATE_FLAGS);
  return { "drain": args.flag("drain"), "force": args.flag("force"), "help": args.flag("help"), "json": args.flag("json"), "mine": args.flag("mine"), "storePath": args.option("store") };
};

/** Executes bun run consolidate CLI against the live repository and optional shared Project DB. */
export const runConsolidatorCli = async (opts: ConsolidatorCliOptions, repoRoot: string = REPOSITORY): Promise<void> => {
  if (opts.help) {
    process.stdout.write(CONSOLIDATE_USAGE);
    return;
  }
  const summary = summarizeConsolidationState(repoRoot);
  if (opts.drain) {
    const drained = await withSharedQueueRetry(repoRoot, opts.storePath, (async (h: SharedQueueSessionHandle) => await drainConsolidationOpportunitiesOnSession(h.session, repoRoot, 1, Date.now(), opts.force)));
    if (opts.json) {
      process.stdout.write(`${JSON.stringify({ drained, summary }, null, 2)}\n`);
    } else {
      process.stdout.write(`${formatConsolidationReport(summary)}\nDrained: ${drained.enqueuedTaskIds.length} task(s) [${drained.enqueuedTaskIds.join(", ")}]\n`);
    }
    return;
  }
  if (opts.json) {
    process.stdout.write(`${JSON.stringify((opts.mine ? summary.opportunities : summary), null, 2)}\n`);
  } else {
    process.stdout.write(`${formatConsolidationReport(summary)}\n`);
  }
};

if (import.meta.main) {
  ((async () => await runConsolidatorCli(parseConsolidatorArgs(process.argv.slice(2)))))();
}
