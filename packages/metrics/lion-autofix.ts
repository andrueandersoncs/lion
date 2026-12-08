// Generated from specs/metrics/lion-autofix-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI runner for verified RFC 6902 suggestFixes autofix across changed or targeted Lion JSON programs (wired into package.json fix and autonomous workers).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { collectChangedLionJsonFiles, formatAutofixSummary, remediateLionJsonFiles } from "./src/lion-autofix.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

const AUTOFIX_USAGE: string = "Usage: bun run lion:autofix [--suggestFixes] [--changed] [--dry-run] [--json] [files...]\n";

/** Parses CLI flags and runs dry-run + lion-check verified RFC 6902 suggestFixes over changed or explicit Lion JSON files. */
export const runLionAutofixCli = (argv: readonly string[]): number => {
  const args = readArguments(argv, []);
  if (args.flag("help")) {
    {
      process.stdout.write(AUTOFIX_USAGE);
      return 0;
    }
  }
  assertKnownFlags("lion-autofix", args, ["suggestFixes", "changed", "dry-run", "json", "help"]);
  const dryRun = args.flag("dry-run");
  const useChanged = args.flag("changed");
  const files = args.rest.length > 0 ? args.rest : (useChanged ? collectChangedLionJsonFiles(REPOSITORY) : collectChangedLionJsonFiles(REPOSITORY));
  const summary = remediateLionJsonFiles(REPOSITORY, files, { dryRun, "write": !(dryRun) });
  if (args.flag("json")) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    process.stdout.write(formatAutofixSummary(summary));
  }
  return summary.ok ? 0 : 1;
};

if (import.meta.main) {
  process.exitCode = runLionAutofixCli(process.argv.slice(2));
}
