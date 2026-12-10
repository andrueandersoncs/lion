/**
 * CLI entrypoint for bun run release (status | verify | publish [--dry-run] [--otp <code>] [--wait-registry]).
 */

import { parseReleaseArgs, runReleaseCli } from "./src/release.ts";

if (import.meta.main) {
  (async () => await runReleaseCli(parseReleaseArgs(process.argv.slice(2))))();
}
