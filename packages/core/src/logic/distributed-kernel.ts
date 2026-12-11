// Generated from specs/distributed-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified Distributed Index Space publish ordering barrier, branch deletion guard, GC root lease expiry/renewal, Merkle audit classification, and sync epoch fencing kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isCommitPublishOrdered enforces values-before-pointer and rejects dangling pointers (proved: true, proof/valid?: true)
 * - [prove] canDeleteBranch protects main and empty names while allowing feature branches (proved: true, proof/valid?: true)
 * - [prove] isGcRootExpired holds iff nowMs > expiresAtMs + max(0, graceMs) (proved: true, proof/valid?: true)
 * - [prove] computeRenewalIntervalMs returns 0 for non-positive TTL and satisfies 0 < interval < ttlMs and 2 * interval <= ttlMs for all ttlMs >= 2 (proved: true, proof/valid?: true)
 * - [prove] classifyAuditOutcome universally partitions all four severity tiers with exact precedence corrupt > broken-chain > missing > ok (proved: true, proof/valid?: true)
 * - [prove] isSyncEpochCurrent holds iff receivedEpoch > 0 and receivedEpoch >= activeEpoch (proved: true, proof/valid?: true)
 */

/** Enforces the values-before-pointer publish barrier: a branch pointer cannot be published before its commit record, nor a commit record before its Prolly blocks. */
export const isCommitPublishOrdered = (blocksPersisted: boolean, commitPersisted: boolean, refPublished: boolean): boolean =>
  (!(commitPersisted) || blocksPersisted) && (!(refPublished) || (commitPersisted && blocksPersisted));

/** True iff `branchName` may be deleted (forbids deleting the protected default `main` branch or an empty branch name). */
export const canDeleteBranch = (branchName: string): boolean =>
  (branchName !== "main") && (branchName !== "");

/** True iff `nowMs` is strictly past `expiresAtMs + max(0, graceMs)`. */
export const isGcRootExpired = (nowMs: number, expiresAtMs: number, graceMs: number): boolean =>
  nowMs > (expiresAtMs + Math.max(0, graceMs));

/** Computes safe half-life GC lease renewal interval `floor(ttlMs / 2)` for `ttlMs >= 2`, `1` for `ttlMs == 1`, and `0` for `ttlMs <= 0` so renewal always fires strictly before expiry for every `ttlMs >= 2`. */
export const computeRenewalIntervalMs = (ttlMs: number): number => {
  if (ttlMs <= 0) {
    return 0;
  }
  if (ttlMs === 1) {
    return 1;
  }
  return Math.floor((ttlMs / 2));
};

/** Classifies a two-layer Merkle commit/block audit outcome by precedence: `corrupt` > `broken-chain` > `missing` > `ok`. */
export const classifyAuditOutcome = (missingBlocks: number, corruptBlocks: number, brokenLinks: number): string => {
  if (corruptBlocks > 0) {
    return "corrupt";
  }
  if (brokenLinks > 0) {
    return "broken-chain";
  }
  if (missingBlocks > 0) {
    return "missing";
  }
  return "ok";
};

/** True iff `receivedEpoch` is positive and at least `activeEpoch` (fences stale pre-reconnect sync events). */
export const isSyncEpochCurrent = (receivedEpoch: number, activeEpoch: number): boolean =>
  (receivedEpoch > 0) && (receivedEpoch >= activeEpoch);
