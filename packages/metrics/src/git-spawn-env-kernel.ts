// Generated from specs/metrics/git-spawn-env-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified decision kernel determining when a git child-process spawn must pass an explicit sanitized env option to prevent hook GIT_DIR / core.bare=true corruption.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] dynamic cwd or repo-init git spawns without env are always unsafe (proved: true, proof/valid?: true)
 * - [prove] passing a sanitized explicit env option always satisfies the git-spawn safety invariant (proved: true, proof/valid?: true)
 * - [prove] spreading raw process.env on dynamic cwd or repo-init git spawns is always unsafe (proved: true, proof/valid?: true)
 * - [prove] fixed repo-root read-only git spawns remain safe without overriding hook env (proved: true, proof/valid?: true)
 */

/** Returns true iff a git spawn targets a dynamic/non-REPOSITORY cwd or invokes a repo-mutating subcommand (init/clone/worktree), requiring explicit env sanitization. */
export const requiresExplicitGitEnv = (isDynamicCwd: boolean, isRepoInitSubcommand: boolean): boolean =>
  isDynamicCwd || isRepoInitSubcommand;

/** Returns true iff a git spawn either does not require explicit env sanitization or passes a sanitized env option that does not spread raw process.env. */
export const gitSpawnEnvSafe = (isDynamicCwd: boolean, isRepoInitSubcommand: boolean, hasEnvOption: boolean, envSpreadsRawProcessEnv = false): boolean =>
  !(requiresExplicitGitEnv(isDynamicCwd, isRepoInitSubcommand)) || (hasEnvOption && !(envSpreadsRawProcessEnv));
