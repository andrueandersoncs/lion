/**
 * Unified ephemeral git worktree lifecycle manager (withTempWorktree, offline-first bun install, guaranteed teardown), symlink-safe repo path checker, and isolated cross-commit subprocess runner backed by worktree-lifecycle-kernel.
 */

import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Effect } from "effect";
import { cleanGitEnv, gitExec, REPO_GIT_ENV_KEYS } from "./git-env.ts";
import { CORE, REPOSITORY } from "./sources.ts";
import {
  clampWorktreeInstallTimeoutMs,
  isCompleteGitEnvStripCount,
  isSafeRepoPathDecision,
  isWorktreeCleanupRequired,
  shouldFallbackOnlineInstall,
} from "./worktree-lifecycle-kernel.ts";

export interface RemoveWorktreeOptions {
  readonly prune?: boolean | undefined;
}

export interface InstallWorktreeDepsOptions {
  readonly skipIfNodeModulesExists?: boolean | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface TempWorktreeOptions {
  readonly branch?: string | undefined;
  readonly detach?: boolean | undefined;
  readonly disableHooks?: boolean | undefined;
  readonly installDeps?: boolean | undefined;
  readonly prefix?: string | undefined;
  readonly pruneOnCleanup?: boolean | undefined;
  readonly ref: string;
  readonly repoRoot: string;
  readonly skipIfNodeModulesExists?: boolean | undefined;
  readonly wtDir?: string | undefined;
}

export interface IsolatedSubprocessOptions {
  readonly timeoutMs?: number | undefined;
}

export interface IsolatedAgainstCommitOptions<T, E = never, R = never> {
  readonly commit: string | undefined;
  readonly ref: string | undefined;
  readonly runInSource: (sourceDir: string) => Effect.Effect<T, E, R>;
}

export interface SafeMetricsPathOptions {
  readonly denyPrefixes?: readonly string[] | undefined;
  readonly exactCase?: boolean | undefined;
  readonly rejectSymlinks?: boolean | undefined;
}

export type IsolatedSubprocessResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly reason: "exit" | "timeout";
      readonly stderr: string;
    };

export type SafeMetricsPathResult =
  | { readonly fullPath: string; readonly ok: true }
  | { readonly ok: false; readonly reason: string };

const assertCompleteGitEnvStrip = (): void => {
  if (!isCompleteGitEnvStripCount(REPO_GIT_ENV_KEYS.size)) {
    throw new Error("Incomplete REPO_GIT_ENV_KEYS configuration (< 15 vars).");
  }
  return;
};

/** Removes an ephemeral git worktree forcefully, cleans up any residual directory, and optionally prunes worktree metadata. */
export const removeWorktreeCleanly = (
  repoRoot: string,
  wtDir: string,
  options: RemoveWorktreeOptions = {}
): void => {
  assertCompleteGitEnvStrip();
  const dirExists = existsSync(wtDir);
  if (!isWorktreeCleanupRequired(true, dirExists)) {
    return;
  }
  gitExec(repoRoot, ["worktree", "remove", "--force", wtDir]);
  try {
    rmSync(wtDir, { force: true, recursive: true });
  } catch (_rmErr) {
    undefined;
  }
  if (options.prune === true) {
    gitExec(repoRoot, ["worktree", "prune"]);
  }
  return;
};

/** Installs workspace dependencies inside a worktree using offline-first `bun install --frozen-lockfile --offline` with kernel-gated online fallback. */
export const ensureWorktreeDepsInstalled = (
  wtDir: string,
  options: InstallWorktreeDepsOptions = {}
): boolean => {
  const lockCheck = resolveRepoPathSafeMetrics(wtDir, "bun.lock", {
    rejectSymlinks: true,
  });
  const hasLockfile = lockCheck.ok;
  if (!hasLockfile) {
    return false;
  }
  if (
    options.skipIfNodeModulesExists === true &&
    existsSync(join(wtDir, "node_modules"))
  ) {
    return true;
  }
  const timeout = clampWorktreeInstallTimeoutMs(options.timeoutMs ?? 120_000);
  const env = cleanGitEnv();
  const inst = spawnSync("bun", ["install", "--frozen-lockfile", "--offline"], {
    cwd: wtDir,
    encoding: "utf8",
    env,
    timeout,
  });
  const offlineStatus = inst.status ?? 1;
  if (shouldFallbackOnlineInstall(hasLockfile, offlineStatus)) {
    const online = spawnSync("bun", ["install", "--frozen-lockfile"], {
      cwd: wtDir,
      encoding: "utf8",
      env,
      timeout,
    });
    return online.status === 0;
  }
  return offlineStatus === 0;
};

const runBunInstallAsync = (
  wtDir: string,
  args: readonly string[],
  timeoutMs: number
): Promise<number> => {
  return new Promise((resolvePromise: (value: number) => void) => {
    const child = spawn("bun", [...args], {
      cwd: wtDir,
      env: cleanGitEnv(),
      stdio: "ignore",
    });
    let settled = false;
    const done = (code: number) => {
      if (settled) {
        return;
      }
      settled = true;
      return resolvePromise(code);
    };
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.on("error", () => {
      clearTimeout(timer);
      return done(1);
    });
    return child.on("close", (code: number | null) => {
      clearTimeout(timer);
      return done(code ?? 1);
    });
  });
};

/** Non-blocking async offline-first `bun install --frozen-lockfile --offline` with kernel-gated online fallback for parallel worker pools. */
export const ensureWorktreeDepsInstalledAsync = async (
  wtDir: string,
  options: InstallWorktreeDepsOptions = {}
): Promise<boolean> => {
  const lockCheck = resolveRepoPathSafeMetrics(wtDir, "bun.lock", {
    rejectSymlinks: true,
  });
  const hasLockfile = lockCheck.ok;
  if (!hasLockfile) {
    return false;
  }
  if (
    options.skipIfNodeModulesExists === true &&
    existsSync(join(wtDir, "node_modules"))
  ) {
    return true;
  }
  const timeout = clampWorktreeInstallTimeoutMs(options.timeoutMs ?? 120_000);
  const offlineStatus = await runBunInstallAsync(
    wtDir,
    ["install", "--frozen-lockfile", "--offline"],
    timeout
  );
  if (shouldFallbackOnlineInstall(hasLockfile, offlineStatus)) {
    const onlineStatus = await runBunInstallAsync(
      wtDir,
      ["install", "--frozen-lockfile"],
      timeout
    );
    return onlineStatus === 0;
  }
  return offlineStatus === 0;
};

const buildWorktreeAddArgs = (
  options: TempWorktreeOptions,
  wtDir: string
): readonly string[] => {
  const gitArgs = [] as string[];
  if (options.disableHooks === true) {
    gitArgs.push("-c", "core.hooksPath=/dev/null");
  }
  gitArgs.push("worktree", "add");
  if (options.branch === undefined) {
    gitArgs.push("--detach", wtDir, options.ref);
  } else {
    gitArgs.push("-B", options.branch, wtDir, options.ref);
  }
  return gitArgs;
};

/** Creates an isolated temporary git worktree (detached or branch), optionally installs deps offline-first, runs `use(wtDir)`, and always removes/prunes the worktree on completion or error. */
export const withTempWorktree = async <T>(
  options: TempWorktreeOptions,
  use: (wtDir: string) => Promise<T>
): Promise<T> => {
  assertCompleteGitEnvStrip();
  const wtDir =
    options.wtDir === undefined
      ? mkdtempSync(join(tmpdir(), options.prefix ?? "lion-wt-"))
      : options.wtDir;
  if (options.wtDir !== undefined && existsSync(wtDir)) {
    removeWorktreeCleanly(options.repoRoot, wtDir);
  }
  mkdirSync(dirname(wtDir), { recursive: true });
  const addRes = gitExec(
    options.repoRoot,
    buildWorktreeAddArgs(options, wtDir)
  );
  if (!addRes.ok) {
    try {
      rmSync(wtDir, { force: true, recursive: true });
    } catch (_rmErr) {
      undefined;
    }
    throw new Error(`git worktree add failed: ${addRes.stderr}`);
  }
  writeWorktreeOwnerPid(wtDir);
  try {
    if (options.installDeps === true) {
      ensureWorktreeDepsInstalled(wtDir, {
        skipIfNodeModulesExists: options.skipIfNodeModulesExists,
      });
    }
    const result = await use(wtDir);
    removeWorktreeCleanly(options.repoRoot, wtDir, {
      prune: options.pruneOnCleanup,
    });
    return result;
  } catch (err) {
    removeWorktreeCleanly(options.repoRoot, wtDir, {
      prune: options.pruneOnCleanup,
    });
    throw err;
  }
};

/** Runs a Bun/Node script in a clean child process and parses the final stdout line as JSON. */
export const runIsolatedSubprocessJson = <T>(
  scriptPath: string,
  args: readonly string[],
  options: IsolatedSubprocessOptions = {}
): IsolatedSubprocessResult<T> => {
  const spawnOpts =
    options.timeoutMs === undefined
      ? { encoding: "utf8" as const }
      : { encoding: "utf8" as const, timeout: options.timeoutMs };
  const ran = spawnSync(process.execPath, [scriptPath, ...args], spawnOpts);
  if (ran.signal !== null) {
    return { ok: false, reason: "timeout", stderr: ran.stderr ?? "" };
  }
  if (ran.status !== 0) {
    return { ok: false, reason: "exit", stderr: ran.stderr ?? "" };
  }
  const lines = (ran.stdout ?? "").trim().split("\n");
  const lastLine = lines.at(-1) ?? "null";
  return { ok: true, value: JSON.parse(lastLine) as T };
};

const runInDetachedWorktreeEffect = <T, E = never, R = never>(
  sha: string,
  runInSource: (sourceDir: string) => Effect.Effect<T, E, R>
): Effect.Effect<T, E, R> => {
  const directory = join(REPOSITORY, "out/metrics", sha.slice(0, 12));
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      if (existsSync(directory)) {
        removeWorktreeCleanly(REPOSITORY, directory, { prune: true });
      }
      const addRes = gitExec(REPOSITORY, [
        "worktree",
        "add",
        "--detach",
        directory,
        sha,
      ]);
      if (!addRes.ok) {
        throw new Error(`git worktree add failed: ${addRes.stderr}`);
      }
      return directory;
    }),
    (dir: string) => runInSource(join(dir, CORE)),
    () =>
      Effect.sync(() =>
        removeWorktreeCleanly(REPOSITORY, directory, { prune: true })
      )
  );
};

/** Runs an Effect measurement against an optional historical commit in a detached worktree and against the current working tree. */
export const runIsolatedAgainstCommit = <T, E = never, R = never>(
  options: IsolatedAgainstCommitOptions<T, E, R>
): Effect.Effect<{ readonly before: T | undefined; readonly now: T }, E, R> => {
  return Effect.gen(function* () {
    const before =
      options.ref === undefined || options.commit === undefined
        ? undefined
        : yield* runInDetachedWorktreeEffect(
            options.commit,
            options.runInSource
          );
    const now = yield* options.runInSource(join(REPOSITORY, CORE));
    return { before, now };
  });
};

const walkMetricsRepoSegments = (
  repoRoot: string,
  walkParts: readonly string[],
  options: SafeMetricsPathOptions
): {
  readonly caseMismatch: boolean;
  readonly missing: boolean;
  readonly traversesSymlink: boolean;
} => {
  let cur: string = repoRoot;
  let traversesSymlink = false;
  let caseMismatch = false;
  for (const part of walkParts) {
    if (
      options.exactCase === true &&
      existsSync(cur) &&
      !readdirSync(cur).includes(part)
    ) {
      caseMismatch = true;
    }
    cur = join(cur, part);
    if (!existsSync(cur)) {
      return { caseMismatch, missing: true, traversesSymlink };
    }
    if (options.rejectSymlinks === true && lstatSync(cur).isSymbolicLink()) {
      traversesSymlink = true;
    }
  }
  return { caseMismatch, missing: false, traversesSymlink };
};

const matchesDeniedRepoPrefix = (
  realPosix: string,
  denyPrefixes: readonly string[]
): boolean => {
  for (const prefix of denyPrefixes) {
    const clean = prefix.replace(/^\/+|\/+$/g, "");
    if (
      clean.length > 0 &&
      (realPosix === clean || realPosix.startsWith(`${clean}/`))
    ) {
      return true;
    }
  }
  return false;
};

/** Symlink-safe, exact-case, anti-self-reference repository file resolver gated by the formally proved isSafeRepoPathDecision kernel. */
export const resolveRepoPathSafeMetrics = (
  repoRoot: string,
  relPath: string,
  options: SafeMetricsPathOptions = {}
): SafeMetricsPathResult => {
  const hasBackslash = relPath.includes("\\");
  if (hasBackslash) {
    return { ok: false, reason: `"${relPath}" must use / as its separator.` };
  }
  const full = resolve(repoRoot, relPath);
  const fromRepo = relative(repoRoot, full);
  if (fromRepo.startsWith("..") || isAbsolute(fromRepo)) {
    return { ok: false, reason: `"${relPath}" is outside the repository.` };
  }
  const walkParts =
    fromRepo.length === 0 ? ([] as string[]) : fromRepo.split(sep);
  const walk = walkMetricsRepoSegments(repoRoot, walkParts, options);
  if (walk.missing) {
    return { ok: false, reason: `the repository has no file "${relPath}".` };
  }
  const repoReal = existsSync(repoRoot)
    ? realpathSync(repoRoot)
    : resolve(repoRoot);
  const targetReal = realpathSync(full);
  const relReal = relative(repoReal, targetReal);
  const escapesReal = relReal.startsWith("..") || isAbsolute(relReal);
  const realPosix = relReal.replaceAll("\\", "/");
  const inDenied = matchesDeniedRepoPrefix(
    realPosix,
    options.denyPrefixes ?? ([] as readonly string[])
  );
  if (
    !isSafeRepoPathDecision(
      hasBackslash,
      escapesReal,
      walk.traversesSymlink,
      walk.caseMismatch,
      inDenied
    )
  ) {
    return {
      ok: false,
      reason: walk.caseMismatch
        ? `"${relPath}" failed exact case match.`
        : walk.traversesSymlink
          ? `"${relPath}" traverses a symbolic link.`
          : escapesReal
            ? `"${relPath}" resolves outside the repository.`
            : `"${relPath}" is inside a denied directory.`,
    };
  }
  if (!statSync(full).isFile()) {
    return { ok: false, reason: `"${relPath}" is not a regular file.` };
  }
  return { fullPath: full, ok: true };
};

/** Resolves the linked git worktree admin directory from `<wtDir>/.git` (`gitdir: <path>`) without spawning git; returns undefined when absent or not a linked worktree. */
export const resolveWorktreeGitAdminDir = (
  wtDir: string
): string | undefined => {
  try {
    const dotGit = join(wtDir, ".git");
    if (!existsSync(dotGit)) {
      return undefined;
    }
    if (statSync(dotGit).isDirectory()) {
      return dotGit;
    }
    const raw = readFileSync(dotGit, "utf8").trim();
    if (!raw.startsWith("gitdir:")) {
      return undefined;
    }
    const target = raw.slice(7).trim();
    if (target.length === 0) {
      return undefined;
    }
    return isAbsolute(target) ? target : resolve(wtDir, target);
  } catch (_err) {
    return undefined;
  }
};

/** Records the owning OS process PID inside the linked worktree git admin directory (`lion-worker-owner.pid`), invisible to `git status`, so temp-worktree hygiene never prunes a worktree whose owner process is still alive. */
export const writeWorktreeOwnerPid = (
  wtDir: string,
  pid: number = process.pid
): boolean => {
  const adminDir = resolveWorktreeGitAdminDir(wtDir);
  if (adminDir === undefined) {
    return false;
  }
  try {
    writeFileSync(join(adminDir, "lion-worker-owner.pid"), `${pid}\n`, "utf8");
    return true;
  } catch (_err) {
    return false;
  }
};

/** Reads the owning OS process PID recorded in the linked worktree git admin directory (`lion-worker-owner.pid`), returning undefined when absent or malformed. */
export const readWorktreeOwnerPid = (wtDir: string): number | undefined => {
  const adminDir = resolveWorktreeGitAdminDir(wtDir);
  if (adminDir === undefined) {
    return undefined;
  }
  const pidPath = join(adminDir, "lion-worker-owner.pid");
  if (!existsSync(pidPath)) {
    return undefined;
  }
  try {
    const parsed = Number.parseInt(readFileSync(pidPath, "utf8").trim(), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  } catch (_err) {
    return undefined;
  }
};

/** Fail-closed dirty check for a git worktree: returns true when `git status --porcelain` fails or reports any modified, staged, or untracked files. */
export const isWorktreeDirty = (wtDir: string): boolean => {
  if (!existsSync(wtDir)) {
    return false;
  }
  const res = gitExec(wtDir, ["status", "--porcelain"]);
  if (!res.ok) {
    return true;
  }
  return res.stdout.trim().length > 0;
};

/** Verifies a worker worktree directory and its `.git` metadata exist before a self-repair continuation pass, recreating the branch worktree and dependencies cleanly if an external sweep deleted it. */
export const ensureWorkerWorktreeExists = async (
  repoRoot: string,
  wtDir: string,
  branch: string,
  baseSha: string
): Promise<boolean> => {
  if (existsSync(wtDir) && existsSync(join(wtDir, ".git"))) {
    writeWorktreeOwnerPid(wtDir);
    return true;
  }
  try {
    rmSync(wtDir, { force: true, recursive: true });
  } catch (_rmErr) {
    undefined;
  }
  gitExec(repoRoot, ["worktree", "prune"]);
  mkdirSync(dirname(wtDir), { recursive: true });
  const addRes = gitExec(repoRoot, [
    "worktree",
    "add",
    "-B",
    branch,
    wtDir,
    baseSha,
  ]);
  if (!addRes.ok) {
    return false;
  }
  writeWorktreeOwnerPid(wtDir);
  await ensureWorktreeDepsInstalledAsync(wtDir, {
    skipIfNodeModulesExists: true,
  });
  return true;
};
