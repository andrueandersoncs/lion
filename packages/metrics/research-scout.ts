// Generated from specs/metrics/research-scout-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for bun run research-scout (status | frontier | harvest [--channels ...] [--slots N] [--explore-pct P] [--limit N] [--dry-run] [--json]).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { parseScoutArgs, runResearchScoutCli } from "./src/research-scout.ts";

if (import.meta.main) {
  ((async () => await runResearchScoutCli(parseScoutArgs(process.argv.slice(2)))))();
}
