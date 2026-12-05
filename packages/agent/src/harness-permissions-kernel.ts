// Generated from specs/agent/harness-permissions-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified permission precedence (Deny > Ask > Allow), shell-substitution fail-closed exact-match guard, non-delegable human ACL enforcement, board post cap, and deterministic stall-watchdog predicates.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] resolvePermissionDecisionRank always yields deny (0) whenever hasDeny is true, regardless of exactAllow/ask/allow (proved: true, proof/valid?: true)
 * - [prove] resolvePermissionDecisionRank fails closed to deny (0) for shell substitution without exact allow, even when general allow is true (proved: true, proof/valid?: true)
 * - [prove] resolvePermissionDecisionRank enforces Ask > Allow when not denied and no unapproved shell substitution (proved: true, proof/valid?: true)
 * - [prove] canNonHumanMutateHostRelation unconditionally forbids non-human writes to host-only relations (proved: true, proof/valid?: true)
 * - [prove] isBoardPostCountWithinCap never admits writes at or above maxPosts (proved: true, proof/valid?: true)
 * - [prove] isTaskStalledAt never flags unclaimed tasks or tasks whose elapsed idle duration is strictly below stallThresholdMs (proved: true, proof/valid?: true)
 */

/** Unified permission precedence returning 0=deny, 1=ask, 2=allow. Deny unconditionally overrides ask and allow; shell substitution fails closed to deny unless exact-allowed without deny; ask overrides allow. */
export const resolvePermissionDecisionRank = (hasDeny: boolean, hasShellSubstitution: boolean, hasExactAllow: boolean, hasAsk: boolean, hasAllow: boolean, defaultAsk: boolean): number => {
  if (hasDeny) {
    return 0;
  }
  if (hasShellSubstitution && !(hasExactAllow)) {
    return 0;
  }
  if (hasAsk) {
    return 1;
  }
  if (hasExactAllow || hasAllow) {
    return 2;
  }
  if (defaultAsk) {
    return 1;
  }
  return 2;
};

/** Non-delegable human ACL guard: returns true iff the caller is the trusted human host or the target relation is not host-only. */
export const canNonHumanMutateHostRelation = (isHumanHost: boolean, isHostOnlyRelation: boolean): boolean =>
  isHumanHost || !(isHostOnlyRelation);

/** Returns true iff maxPosts is positive and existingCount lies in [0, maxPosts). */
export const isBoardPostCountWithinCap = (existingCount: number, maxPosts: number): boolean =>
  (maxPosts > 0) && (existingCount >= 0) && (existingCount < maxPosts);

/** Deterministic zero-token stall predicate: returns true iff the task is claimed, stallThresholdMs > 0, nowMs >= lastActivityMs, and elapsed idle duration meets or exceeds stallThresholdMs. */
export const isTaskStalledAt = (lastActivityMs: number, nowMs: number, stallThresholdMs: number, isClaimed: boolean): boolean =>
  isClaimed && (stallThresholdMs > 0) && (nowMs >= lastActivityMs) && ((nowMs - lastActivityMs) >= stallThresholdMs);
