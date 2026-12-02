/**
 * Pure worktree inspection and readiness planning helpers for `bun run merge-main`.
 * Prevents concurrent worktree agents from colliding on the `main` worktree when
 * another session holds an active `MERGE_HEAD`, `REBASE_HEAD`, `CHERRY_PICK_HEAD`,
 * `index.lock`, or uncommitted files.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { resolveGitDir } from "./merge-driver.ts";

export interface WorktreeEntry {
  readonly bare: boolean;
  readonly branch?: string | undefined;
  readonly detached: boolean;
  readonly head?: string | undefined;
  readonly path: string;
}

export type InProgressGitOp = "cherry-pick" | "merge" | "rebase";

export interface WorktreeGitState {
  readonly branch?: string | undefined;
  readonly dirtyFiles: readonly string[];
  readonly indexLocked: boolean;
  readonly inProgressOp?: InProgressGitOp | undefined;
  readonly mergeHead?: string | undefined;
  readonly path: string;
}

export type MergeBlockerCode =
  | "current-dirty"
  | "current-in-progress-op"
  | "current-index-locked"
  | "detached-head"
  | "main-dirty"
  | "main-in-progress-op"
  | "main-index-locked"
  | "main-worktree-missing"
  | "on-main-branch";

export interface MergeBlocker {
  readonly code: MergeBlockerCode;
  readonly detail: string;
}

export interface MergeReadiness {
  readonly blockers: readonly MergeBlocker[];
  readonly ready: boolean;
}

export const DEFAULT_MERGE_RETRIES = 2;
export const MAX_MERGE_RETRIES = 5;

export interface MergeMainOptions {
  readonly checkOnly: boolean;
  readonly maxRetries: number;
}

export type MergeConflictKind = "generated" | "handwritten" | "none";

export type FastForwardRetryDecision =
  | "abort-handwritten-conflict"
  | "abort-main-busy"
  | "abort-max-retries"
  | "complete"
  | "retry";

/** Parses `bun run merge-main` CLI flags (`--check`, `--dry-run`, `--retries N`). */
export const parseMergeMainArgs = (
  argv: readonly string[]
): MergeMainOptions => {
  let checkOnly = false;
  let maxRetries = DEFAULT_MERGE_RETRIES;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check" || arg === "--dry-run") {
      checkOnly = true;
    } else if (arg === "--retries") {
      const raw = argv[i + 1];
      if (raw !== undefined) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= 0) {
          maxRetries = Math.min(MAX_MERGE_RETRIES, Math.floor(parsed));
        }
        i += 1;
      }
    } else if (arg?.startsWith("--retries=")) {
      const parsed = Number(arg.slice("--retries=".length));
      if (Number.isFinite(parsed) && parsed >= 0) {
        maxRetries = Math.min(MAX_MERGE_RETRIES, Math.floor(parsed));
      }
    }
  }
  return { checkOnly, maxRetries };
};

/**
 * Pure state transition for bounded fast-forward retries in `bun run merge-main`.
 * Aborts immediately on handwritten conflicts or a busy `main` worktree, and
 * retries transient fast-forward races only while `attempt < maxRetries`.
 */
export const decideFastForwardRetry = (input: {
  readonly attempt: number;
  readonly ffSucceeded: boolean;
  readonly mainReadyAfter: boolean;
  readonly maxRetries: number;
  readonly mergeConflictKind: MergeConflictKind;
}): FastForwardRetryDecision => {
  if (input.mergeConflictKind === "handwritten") {
    return "abort-handwritten-conflict";
  }
  if (!input.mainReadyAfter) {
    return "abort-main-busy";
  }
  if (input.ffSucceeded) {
    return "complete";
  }
  const boundedMax = Math.max(
    0,
    Math.min(MAX_MERGE_RETRIES, Math.floor(input.maxRetries))
  );
  return input.attempt < boundedMax ? "retry" : "abort-max-retries";
};

const BRANCH_REF_PREFIX = "refs/heads/";
const BLOCK_SPLIT_RE = /\r?\n\r?\n/;
const LINE_SPLIT_RE = /\r?\n/;

const parseWorktreeBlock = (block: string): WorktreeEntry | undefined => {
  let path = "";
  let head: string | undefined;
  let branch: string | undefined;
  let bare = false;
  let detached = false;
  for (const rawLine of block.split(LINE_SPLIT_RE)) {
    const line = rawLine.trim();
    if (line.startsWith("worktree ")) {
      path = line.slice("worktree ".length).trim();
    } else if (line.startsWith("HEAD ")) {
      head = line.slice("HEAD ".length).trim();
    } else if (line.startsWith("branch ")) {
      const ref = line.slice("branch ".length).trim();
      branch = ref.startsWith(BRANCH_REF_PREFIX)
        ? ref.slice(BRANCH_REF_PREFIX.length)
        : ref;
    } else if (line === "bare") {
      bare = true;
    } else if (line === "detached") {
      detached = true;
    }
  }
  return path.length > 0 ? { bare, branch, detached, head, path } : undefined;
};

/** Parses `git worktree list --porcelain` into structured worktree entries. */
export const parseWorktreeList = (
  porcelain: string
): readonly WorktreeEntry[] => {
  const entries: WorktreeEntry[] = [];
  const blocks = porcelain
    .split(BLOCK_SPLIT_RE)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
  for (const block of blocks) {
    const entry = parseWorktreeBlock(block);
    if (entry !== undefined) {
      entries.push(entry);
    }
  }
  return entries;
};

/** Finds the non-bare worktree currently checked out on `mainBranch` (default `"main"`). */
export const findMainWorktree = (
  entries: readonly WorktreeEntry[],
  mainBranch = "main"
): WorktreeEntry | undefined =>
  entries.find((entry) => !entry.bare && entry.branch === mainBranch);

const collectWorktreeBlockers = (
  prefix: "current" | "main",
  state: WorktreeGitState
): readonly MergeBlocker[] => {
  const blockers: MergeBlocker[] = [];
  if (state.inProgressOp !== undefined) {
    const extra =
      state.inProgressOp === "merge" && state.mergeHead !== undefined
        ? ` (MERGE_HEAD=${state.mergeHead.slice(0, 7)})`
        : "";
    blockers.push({
      code: `${prefix}-in-progress-op`,
      detail: `${prefix} worktree (${state.path}) has an active ${state.inProgressOp} in progress${extra}.`,
    });
  }
  if (state.indexLocked) {
    blockers.push({
      code: `${prefix}-index-locked`,
      detail: `${prefix} worktree (${state.path}) has an active git index.lock.`,
    });
  }
  if (state.dirtyFiles.length > 0) {
    blockers.push({
      code: `${prefix}-dirty`,
      detail: `${prefix} worktree (${state.path}) has ${state.dirtyFiles.length} uncommitted file(s).`,
    });
  }
  return blockers;
};

/**
 * Pure readiness check determining whether the current feature worktree can
 * safely sync with `main` and fast-forward `main` without interfering with
 * another concurrent session.
 */
export const evaluateMergeReadiness = (input: {
  readonly current: WorktreeGitState;
  readonly main: WorktreeGitState | undefined;
  readonly mainBranch?: string;
}): MergeReadiness => {
  const mainBranch = input.mainBranch ?? "main";
  const blockers: MergeBlocker[] = [];

  if (input.current.branch === undefined || input.current.branch.length === 0) {
    blockers.push({
      code: "detached-head",
      detail: `Current worktree (${input.current.path}) is on a detached HEAD.`,
    });
  } else if (input.current.branch === mainBranch) {
    blockers.push({
      code: "on-main-branch",
      detail: `Current worktree (${input.current.path}) is already on ${mainBranch}; run merge-main from a feature worktree.`,
    });
  }

  blockers.push(...collectWorktreeBlockers("current", input.current));

  if (input.main === undefined) {
    blockers.push({
      code: "main-worktree-missing",
      detail: `No worktree currently has branch '${mainBranch}' checked out.`,
    });
  } else {
    blockers.push(...collectWorktreeBlockers("main", input.main));
  }

  return { blockers, ready: blockers.length === 0 };
};

const runGit = (cwd: string, args: readonly string[]): string | undefined => {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  return res.status === 0 ? res.stdout.trim() : undefined;
};

/**
 * Detects an active git operation in `gitDir`. Matches git's `wt-status.c`:
 * active rebases exist iff `rebase-merge/` or `rebase-apply/` is present
 * (a stale `REBASE_HEAD` ref file left behind after a finished rebase does not
 * indicate an active rebase).
 */
export const detectInProgressOp = (
  gitDir: string | undefined,
  cwd: string
): {
  readonly inProgressOp?: InProgressGitOp | undefined;
  readonly mergeHead?: string | undefined;
} => {
  const mergeHead = runGit(cwd, ["rev-parse", "--verify", "-q", "MERGE_HEAD"]);
  if (mergeHead !== undefined && mergeHead.length > 0) {
    return { inProgressOp: "merge", mergeHead };
  }
  if (
    gitDir !== undefined &&
    (existsSync(join(gitDir, "rebase-merge")) ||
      existsSync(join(gitDir, "rebase-apply")))
  ) {
    return { inProgressOp: "rebase" };
  }
  if (gitDir !== undefined && existsSync(join(gitDir, "CHERRY_PICK_HEAD"))) {
    return { inProgressOp: "cherry-pick" };
  }
  return {};
};

/** Inspects live git status, locks, and active merge/rebase state for a worktree path. */
export const inspectWorktreeGitState = (
  worktreePath: string
): WorktreeGitState => {
  const gitDir = resolveGitDir(worktreePath);
  const branch = runGit(worktreePath, [
    "symbolic-ref",
    "--short",
    "-q",
    "HEAD",
  ]);
  const statusOut = runGit(worktreePath, ["status", "--porcelain"]) ?? "";
  const dirtyFiles = statusOut
    .split(LINE_SPLIT_RE)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const { inProgressOp, mergeHead } = detectInProgressOp(gitDir, worktreePath);
  const indexLocked =
    gitDir !== undefined && existsSync(join(gitDir, "index.lock"));
  return {
    branch,
    dirtyFiles,
    inProgressOp,
    indexLocked,
    mergeHead,
    path: worktreePath,
  };
};
