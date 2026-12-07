// Generated from specs/metrics/worktree-lifecycle-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel governing offline-first worktree dependency install fallback, leak-free worktree teardown triggering, bounded install timeouts, 15-var GIT_* stripping completeness, and fail-closed symlink-safe repo path containment.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldFallbackOnlineInstall only triggers when a lockfile exists and offline install exited non-zero (proved: true, proof/valid?: true)
 * - [prove] isWorktreeCleanupRequired never skips teardown when a worktree was created or its directory exists (proved: true, proof/valid?: true)
 * - [prove] clampWorktreeInstallTimeoutMs always returns a value inside [5000, 300000] (proved: true, proof/valid?: true)
 * - [prove] isCompleteGitEnvStripCount rejects 6-var and 7-var legacy sets and accepts >= 15 vars (proved: true, proof/valid?: true)
 * - [prove] isSafeRepoPathDecision fails closed if any of the 5 path-safety checks fails (proved: true, proof/valid?: true)
 */

export const WORKTREE_INSTALL_MIN_TIMEOUT_MS: number = 5000;

export const WORKTREE_INSTALL_MAX_TIMEOUT_MS: number = 300_000;

export const CANONICAL_GIT_ENV_STRIP_MIN_COUNT: number = 15;

/** Returns true iff offline-first `bun install --frozen-lockfile --offline` failed on a worktree containing a lockfile and must fall back to online frozen install. */
export const shouldFallbackOnlineInstall = (hasLockfile: boolean, offlineStatus: number): boolean =>
  hasLockfile && (offlineStatus !== 0);

/** Returns true iff worktree teardown must execute (either git registered the worktree or the target directory exists on disk). */
export const isWorktreeCleanupRequired = (worktreeCreated: boolean, dirExists: boolean): boolean =>
  worktreeCreated || dirExists;

/** Clamps a requested worktree dependency-install timeout into [WORKTREE_INSTALL_MIN_TIMEOUT_MS, WORKTREE_INSTALL_MAX_TIMEOUT_MS]. */
export const clampWorktreeInstallTimeoutMs = (rawMs: number): number => {
  if (rawMs < WORKTREE_INSTALL_MIN_TIMEOUT_MS) {
    return WORKTREE_INSTALL_MIN_TIMEOUT_MS;
  }
  if (rawMs > WORKTREE_INSTALL_MAX_TIMEOUT_MS) {
    return WORKTREE_INSTALL_MAX_TIMEOUT_MS;
  }
  return rawMs;
};

/** Returns true iff a git env scrubber strips at least the canonical 15 `git rev-parse --local-env-vars` repository override keys. */
export const isCompleteGitEnvStripCount = (strippedCount: number): boolean =>
  strippedCount >= CANONICAL_GIT_ENV_STRIP_MIN_COUNT;

/** Fail-closed repository path acceptance predicate: returns true iff none of backslash, root escape, symlink traversal, case mismatch, or denied prefix occurred. */
export const isSafeRepoPathDecision = (hasBackslash: boolean, escapesRoot: boolean, traversesSymlink: boolean, caseMismatch: boolean, inDeniedPrefix: boolean): boolean =>
  !(hasBackslash) && !(escapesRoot) && !(traversesSymlink) && !(caseMismatch) && !(inDeniedPrefix);
