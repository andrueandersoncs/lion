// Generated from specs/metrics/stamp-dist.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Fast post-build stamper writing SHA-256 content hashes (dist/.lion-src-hash) across all dist-producing workspace packages so Turbo cache hits never trigger false stale-dist failures.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { stampAllBuiltPackageDistHashes } from "./src/dist-freshness.ts";
import { REPOSITORY } from "./src/sources.ts";

/** Stamps dist/.lion-src-hash for every dist-producing workspace package under repoRoot. */
export const runStampDist = (repoRoot: string = REPOSITORY): readonly string[] => {
  return stampAllBuiltPackageDistHashes(repoRoot);
};

if (import.meta.main) {
  runStampDist();
}
