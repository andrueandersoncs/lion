// Generated from specs/metrics/mirrors-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for bun run mirrors (off-loop IDF-surprisal restatements, scoped git migration arrows, and version-2 .lion/advice.json snapshot builder/checker).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type MirrorsCliOptions, runMirrorsCli } from "./src/mirrors-advice.ts";
import { MIRRORS_DEFAULT_COMMIT_HORIZON } from "./src/mirrors-kernel.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";

const KNOWN_MIRRORS_FLAGS: readonly string[] = ["check", "json", "write"];

/** Parses and validates CLI flags for bun run mirrors. */
export const parseMirrorsArgs = (argv: readonly string[]): MirrorsCliOptions => {
  const args = readArguments(argv, ["max-commits", "top"]);
  assertKnownFlags("mirrors", args, KNOWN_MIRRORS_FLAGS);
  const rawTop = args.option("top");
  const parsedTop = rawTop === undefined ? 10 : Number(rawTop);
  const top = Number.isInteger(parsedTop) && (parsedTop > 0) ? parsedTop : 10;
  const rawCommits = args.option("max-commits");
  const parsedCommits = rawCommits === undefined ? MIRRORS_DEFAULT_COMMIT_HORIZON : Number(rawCommits);
  const maxCommits = Number.isInteger(parsedCommits) && (parsedCommits > 0) ? parsedCommits : MIRRORS_DEFAULT_COMMIT_HORIZON;
  return { "check": args.flag("check"), "json": args.flag("json"), maxCommits, top, "write": args.flag("write") };
};

if (import.meta.main) {
  runMirrorsCli(parseMirrorsArgs(process.argv.slice(2)));
}
