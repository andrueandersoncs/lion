/**
 * Leaf git environment sanitization, sanitized git subprocess runner,
 * canonical `--git-common-dir` resolver, atomic file writes, and shared
 * worktree health checks.
 *
 * Kept handwritten and strictly dependency-free of all spec-generated modules
 * (`regen.ts`, `merge-driver.ts`, `worktree-lifecycle.ts`, etc.) so Stage-0
 * `extract.ts` bootstrap recovery and tooling graphs remain strictly acyclic.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { REPOSITORY } from "./sources.ts";

/**
 * Canonical 15-variable superset of `git rev-parse --local-env-vars` exported
 * by git hooks that override `cwd` repository discovery.
 */
export const REPO_GIT_ENV_KEYS: ReadonlySet<string> = new Set([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
]);

/** Returns a copy of `env` stripped of all 15 repository-pinning `GIT_*` hook variables. */
export const cleanGitEnv = (
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(env).filter(([key]) => !REPO_GIT_ENV_KEYS.has(key))
  );

/**
 * Returns `env` sanitized for spawning `git` in `cwd`: strips outer hook
 * `GIT_*` variables whenever `cwd` points outside `repoRoot` (such as a temp
 * repo in tests or another worktree).
 */
export const gitEnvForCwd = (
  cwd: string,
  repoRoot: string = REPOSITORY,
  env: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv =>
  resolve(cwd) === resolve(repoRoot) ? env : cleanGitEnv(env);

export interface GitExecResult {
  readonly ok: boolean;
  readonly status: number;
  readonly stderr: string;
  readonly stdout: string;
}

export interface GitExecOptions {
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly maxBuffer?: number | undefined;
  readonly trim?: boolean | undefined;
}

/**
 * Executes a `git` subcommand synchronously in `cwd` using sanitized
 * `cleanGitEnv()` (unless overridden) and returns structured status/stdout/stderr.
 */
export const gitExec = (
  cwd: string,
  args: readonly string[],
  options: GitExecOptions = {}
): GitExecResult => {
  const res = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: options.env ?? cleanGitEnv(process.env),
    maxBuffer: options.maxBuffer ?? 16_777_216,
  });
  const rawOut = res.stdout ?? "";
  const rawErr = res.error?.message ?? res.stderr ?? "";
  const shouldTrim = options.trim !== false;
  return {
    ok: res.status === 0 && res.error === undefined,
    status: res.status ?? 1,
    stderr: shouldTrim ? rawErr.trim() : rawErr,
    stdout: shouldTrim ? rawOut.trim() : rawOut,
  };
};

/**
 * Resolves the canonical shared `--git-common-dir` path for `dir`, or
 * `undefined` when `dir` is not inside a git repository.
 */
export const resolveGitCommonDir = (dir: string): string | undefined => {
  const res = gitExec(dir, ["rev-parse", "--git-common-dir"]);
  if (!res.ok || res.stdout.length === 0) {
    return undefined;
  }
  const abs = resolve(dir, res.stdout);
  if (existsSync(abs)) {
    try {
      return realpathSync(abs);
    } catch {
      return abs;
    }
  }
  return abs;
};

let atomicWriteCounter = 0;

/**
 * Atomically writes `content` to `targetPath` via a sibling PID+timestamp+seq
 * temp file followed by `renameSync`, ensuring readers never observe torn files.
 */
export const writeFileAtomic = (
  targetPath: string,
  content: string | Uint8Array,
  encoding: BufferEncoding = "utf8"
): void => {
  mkdirSync(dirname(targetPath), { recursive: true });
  atomicWriteCounter += 1;
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${atomicWriteCounter}`;
  try {
    if (typeof content === "string") {
      writeFileSync(tmpPath, content, encoding);
    } else {
      writeFileSync(tmpPath, content);
    }
    renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Best-effort cleanup of temp sibling file.
    }
    throw err;
  }
};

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
  const res = gitExec(repoRoot, ["config", "--get", "core.bare"], {
    env: gitEnvForCwd(repoRoot),
  });
  return evaluateWorktreeGitHealth({
    coreBare: res.ok ? res.stdout : undefined,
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
  const res = gitExec(repoRoot, ["config", "--get", "core.bare"]);
  const health = evaluateWorktreeGitHealth({
    coreBare: res.ok ? res.stdout : undefined,
    hasWorkingCheckout,
    repoRoot,
  });
  if (health.ok) {
    return false;
  }
  const fix = gitExec(repoRoot, ["config", "core.bare", "false"]);
  return fix.ok;
};

/** Count the record lines of a Git raw diff, including the empty tree delta. */
export const rawDiffCount = (diff: string) =>
  diff.split("\n").filter(Boolean).length;
