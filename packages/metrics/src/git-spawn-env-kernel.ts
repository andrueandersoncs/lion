/**
 * Decision kernel determining when a git child-process spawn must pass an explicit
 * sanitized env option to prevent hook GIT_DIR / core.bare=true corruption.
 */

/** Returns true iff a git spawn targets a dynamic/non-REPOSITORY cwd or invokes a repo-mutating subcommand (init/clone/worktree), requiring explicit env sanitization. */
export const requiresExplicitGitEnv = (isDynamicCwd: boolean, isRepoInitSubcommand: boolean): boolean =>
  isDynamicCwd || isRepoInitSubcommand;

/** Returns true iff a git spawn either does not require explicit env sanitization or passes a sanitized env option that does not spread raw process.env. */
export const gitSpawnEnvSafe = (isDynamicCwd: boolean, isRepoInitSubcommand: boolean, hasEnvOption: boolean, envSpreadsRawProcessEnv = false): boolean =>
  !(requiresExplicitGitEnv(isDynamicCwd, isRepoInitSubcommand)) || (hasEnvOption && !(envSpreadsRawProcessEnv));
