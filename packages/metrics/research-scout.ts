/**
 * CLI entrypoint for bun run research-scout (status | frontier | harvest [--channels ...] [--slots N] [--explore-pct P] [--limit N] [--dry-run] [--json]).
 */

import { parseScoutArgs, runResearchScoutCli } from "./src/research-scout.ts";

if (import.meta.main) {
  (async () =>
    await runResearchScoutCli(parseScoutArgs(process.argv.slice(2))))();
}
