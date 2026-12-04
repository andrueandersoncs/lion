// Generated from specs/metrics/release-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for bun run release (status | verify | publish [--dry-run] [--otp <code>] [--wait-registry]).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { parseReleaseArgs, runReleaseCli } from "./src/release.ts";

if (import.meta.main) {
  ((async () => await runReleaseCli(parseReleaseArgs(process.argv.slice(2)))))();
}
