/**
 * Leaf git environment sanitization and shared worktree health checks.
 *
 * Kept dependency-free of `regen.ts` and `merge-driver.ts` so tooling modules
 * remain strictly acyclic (enforced by `module-import-cycle` in policy).
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { REPOSITORY } from "./sources.ts";

/** Git environment variables exported by hooks that override `cwd` repository discovery. */
export const REPO_GIT_ENV_KEYS: ReadonlySet<string> = new Set([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_DIR",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_WORK_TREE",
]);

/** Returns a copy of `env` stripped of repository-pinning `GIT_*` hook variables. */
export const cleanGitEnv = (
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(env).filter(([key]) => !REPO_GIT_ENV_KEYS.has(key))
  );

/**
 * Returns `env` sanitized for spawning `git` in `cwd`: strips outer hook
 * `GIT_DIR` / `GIT_INDEX_FILE` / `GIT_WORK_TREE` variables whenever `cwd`
 * points outside `repoRoot` (such as a temp repo in tests or another worktree).
 */
export const gitEnvForCwd = (
  cwd: string,
  repoRoot: string = REPOSITORY,
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv =>
  resolve(cwd) === resolve(repoRoot) ? env : cleanGitEnv(env);

export type WorktreeGitHealth =
  | { readonly ok: true }
  | {
      readonly bareConfig: true;
      readonly message: string;
      readonly ok: false;
    };

/**
 * Pure classification of shared worktree git config health: flags a repository
 * marked `core.bare = true` despite holding a live working checkout.
 */
export const evaluateWorktreeGitHealth = (input: {
  readonly coreBare: string | undefined;
  readonly hasWorkingCheckout: boolean;
  readonly repoRoot: string;
}): WorktreeGitHealth => {
  if (input.coreBare?.trim() === "true" && input.hasWorkingCheckout) {
    return {
      bareConfig: true,
      message: `Shared .git/config has core.bare=true on a working checkout (${input.repoRoot}); run \`git config core.bare false\` to restore worktree operations.`,
      ok: false,
    };
  }
  return { ok: true };
};

/** Inspects live `core.bare` state for `repoRoot` without mutating git config. */
export const checkWorktreeGitHealth = (
  repoRoot: string = REPOSITORY
): WorktreeGitHealth => {
  const hasWorkingCheckout = existsSync(join(repoRoot, "package.json"));
  const res = spawnSync("git", ["config", "--get", "core.bare"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: gitEnvForCwd(repoRoot),
  });
  return evaluateWorktreeGitHealth({
    coreBare: res.status === 0 ? res.stdout : undefined,
    hasWorkingCheckout,
    repoRoot,
  });
};

/** Throws a clear actionable error when `repoRoot` has corrupted `core.bare=true` config. */
export const assertWorktreeGitHealthy = (
  repoRoot: string = REPOSITORY
): void => {
  const health = checkWorktreeGitHealth(repoRoot);
  if (!health.ok) {
    throw new Error(health.message);
  }
};

/**
 * Safely auto-heals accidental `core.bare = true` on a non-bare working checkout
 * (using `evaluateWorktreeGitHealth`, isomorphic to `shouldAutoHealBareWorktree`
 * while staying Stage-0 bootstrap-safe with zero spec-target imports, so genuine
 * `--bare` repositories are never modified). Returns `true` iff config was healed.
 */
export const healAccidentalBareWorktreeConfig = (
  repoRoot: string = REPOSITORY
): boolean => {
  const hasWorkingCheckout =
    existsSync(join(repoRoot, ".git")) ||
    existsSync(join(repoRoot, "package.json"));
  const res = spawnSync("git", ["config", "--get", "core.bare"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: cleanGitEnv(process.env),
  });
  const health = evaluateWorktreeGitHealth({
    coreBare: res.status === 0 ? res.stdout : undefined,
    hasWorkingCheckout,
    repoRoot,
  });
  if (health.ok) {
    return false;
  }
  const fix = spawnSync("git", ["config", "core.bare", "false"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: cleanGitEnv(process.env),
  });
  return fix.status === 0;
};
