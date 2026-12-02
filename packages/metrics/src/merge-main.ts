/**
 * Pure worktree inspection and readiness planning helpers for `bun run merge-main`.
 * Prevents concurrent worktree agents from colliding on the `main` worktree when
 * another session holds an active `MERGE_HEAD`, `REBASE_HEAD`, `CHERRY_PICK_HEAD`,
 * `index.lock`, or uncommitted files.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { regenActionsFor, resolveGitDir } from "./merge-driver.ts";
import { classifyConflicts } from "./regen.ts";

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
  | "on-main-branch"
  | "unclaimed-commits";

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
const DEFAULT_WAIT_SECONDS = 120;

export interface MergeMainCliOptions {
  readonly checkOnly: boolean;
  readonly maxRetries: number;
  readonly traceUnmapped: boolean;
  readonly waitSeconds: number;
}

export type MergeConflictKind = "generated" | "handwritten" | "none";

export type FastForwardRetryDecision =
  | "abort-handwritten-conflict"
  | "abort-main-busy"
  | "abort-max-retries"
  | "complete"
  | "retry";

const parseWaitValue = (raw: string | undefined): number => {
  if (raw === undefined || raw.startsWith("--")) {
    return DEFAULT_WAIT_SECONDS;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
};

const parseRetryValue = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0
    ? Math.min(MAX_MERGE_RETRIES, Math.floor(parsed))
    : fallback;
};

const readNamedOption = (
  argv: readonly string[],
  index: number,
  prefix: string
):
  | { readonly advance: number; readonly value: string | undefined }
  | undefined => {
  const arg = argv[index] ?? "";
  if (arg === prefix) {
    const next = argv[index + 1];
    const hasValue = next !== undefined && !next.startsWith("--");
    return { advance: hasValue ? 1 : 0, value: hasValue ? next : undefined };
  }
  if (arg.startsWith(`${prefix}=`)) {
    return { advance: 0, value: arg.slice(prefix.length + 1) };
  }
  return undefined;
};

/** Parses `bun run merge-main` CLI flags (`--check`, `--dry-run`, `--wait [seconds]`, `--retries N`, `--trace-unmapped`). */
export const parseMergeMainArgs = (
  argv: readonly string[]
): MergeMainCliOptions => {
  let checkOnly = false;
  let maxRetries = DEFAULT_MERGE_RETRIES;
  let traceUnmapped = false;
  let waitSeconds = 0;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--check" || arg === "--dry-run") {
      checkOnly = true;
      continue;
    }
    if (arg === "--trace-unmapped") {
      traceUnmapped = true;
      continue;
    }
    const waitOpt = readNamedOption(argv, i, "--wait");
    if (waitOpt !== undefined) {
      waitSeconds = parseWaitValue(waitOpt.value);
      i += waitOpt.advance;
      continue;
    }
    const retryOpt = readNamedOption(argv, i, "--retries");
    if (retryOpt !== undefined) {
      maxRetries = parseRetryValue(retryOpt.value, maxRetries);
      i += retryOpt.advance;
    }
  }
  return { checkOnly, maxRetries, traceUnmapped, waitSeconds };
};

/** Formats an advisory warning when disk test files are missing from the reach map. */
export const formatUnmappedTestsAdvisory = (
  unmappedTests: readonly string[]
): string | undefined => {
  if (unmappedTests.length === 0) {
    return undefined;
  }
  const preview = unmappedTests.slice(0, 3).join(", ");
  const more =
    unmappedTests.length > 3 ? `, +${unmappedTests.length - 3} more` : "";
  return `[advisory] ${unmappedTests.length} unmapped disk test(s) run as repository=true on every commit (${preview}${more}); run \`bun run affected --map --unmapped\` or pass \`--trace-unmapped\`.`;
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
const PORCELAIN_PREFIX_RE = /^[ MADRCU?!]{1,2}\s+/;

/** Extracts the repository-relative path from a `git status --porcelain` line. */
export const parsePorcelainPath = (line: string): string => {
  const withoutStatus = line.replace(PORCELAIN_PREFIX_RE, "").trim();
  const arrow = withoutStatus.indexOf(" -> ");
  return arrow === -1 ? withoutStatus : withoutStatus.slice(arrow + 4).trim();
};

/**
 * Classifies dirty working-tree lines produced after a clean merge (for
 * example by `.husky/post-merge` regenerating changelog or docs) into
 * generated-only paths safe to auto-commit vs handwritten paths that must
 * block fast-forward.
 */
export const classifyPostMergeDirtyFiles = (
  dirtyStatusLines: readonly string[],
  generatedPaths: ReadonlySet<string>
): {
  readonly generated: readonly string[];
  readonly handwritten: readonly string[];
} => {
  const generated: string[] = [];
  const handwritten: string[] = [];
  for (const line of dirtyStatusLines) {
    const file = parsePorcelainPath(line);
    if (file.length === 0) {
      continue;
    }
    if (generatedPaths.has(file)) {
      generated.push(file);
    } else {
      handwritten.push(file);
    }
  }
  return {
    generated: [...new Set(generated)].sort(),
    handwritten: [...new Set(handwritten)].sort(),
  };
};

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

const UNCLAIMED_LINE_RE = /^([0-9a-f]{7,40})\s+/;

/** Extracts short commit hashes from `bun run history unclaimed` output. */
export const parseUnclaimedCommitsOutput = (text: string): readonly string[] =>
  text
    .split(LINE_SPLIT_RE)
    .map((line) => UNCLAIMED_LINE_RE.exec(line.trim())?.[1])
    .filter((hash): hash is string => hash !== undefined);

/**
 * Pure readiness check determining whether the current feature worktree can
 * safely sync with `main` and fast-forward `main` without interfering with
 * another concurrent session.
 */
export const evaluateMergeReadiness = (input: {
  readonly current: WorktreeGitState;
  readonly main: WorktreeGitState | undefined;
  readonly mainBranch?: string;
  readonly unclaimedCommits?: readonly string[] | undefined;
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

  if (
    input.unclaimedCommits !== undefined &&
    input.unclaimedCommits.length > 0
  ) {
    blockers.push({
      code: "unclaimed-commits",
      detail: `${input.unclaimedCommits.length} unclaimed feat/fix commit(s) in ${mainBranch}..HEAD (${input.unclaimedCommits.join(", ")}); run \`bun run history unclaimed\` to add grounded claims before merging.`,
    });
  }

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

/**
 * True when a readiness blocker is transient contention on the `main` worktree
 * (`MERGE_HEAD`/rebase or `index.lock` held by a concurrent session) that
 * `--wait` can safely poll until clear, rather than a permanent local blocker.
 */
export const isTransientMainBlocker = (blocker: MergeBlocker): boolean =>
  blocker.code === "main-in-progress-op" ||
  blocker.code === "main-index-locked";

const cleanGitEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  env.GIT_DIR = undefined;
  env.GIT_WORK_TREE = undefined;
  env.GIT_INDEX_FILE = undefined;
  env.GIT_COMMON_DIR = undefined;
  return env;
};

const runGit = (cwd: string, args: readonly string[]): string | undefined => {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  return res.status === 0 ? res.stdout.trim() : undefined;
};

/**
 * Detects an active git operation in `gitDir`. Matches git's `wt-status.c`:
 * reads `MERGE_HEAD`, `rebase-merge/`, `rebase-apply/`, and `CHERRY_PICK_HEAD`
 * directly from `gitDir` (immune to inherited hook `GIT_DIR` env vars), and
 * ignores stale `REBASE_HEAD` ref files left behind after finished rebases.
 */
export const detectInProgressOp = (
  gitDir: string | undefined,
  _cwd?: string
): {
  readonly inProgressOp?: InProgressGitOp | undefined;
  readonly mergeHead?: string | undefined;
} => {
  if (gitDir === undefined) {
    return {};
  }
  const mergeHeadPath = join(gitDir, "MERGE_HEAD");
  if (existsSync(mergeHeadPath)) {
    const mergeHead = readFileSync(mergeHeadPath, "utf8").trim();
    if (mergeHead.length > 0) {
      return { inProgressOp: "merge", mergeHead };
    }
  }
  if (
    existsSync(join(gitDir, "rebase-merge")) ||
    existsSync(join(gitDir, "rebase-apply"))
  ) {
    return { inProgressOp: "rebase" };
  }
  if (existsSync(join(gitDir, "CHERRY_PICK_HEAD"))) {
    return { inProgressOp: "cherry-pick" };
  }
  return {};
};

/** Inspects live git status, locks, and active merge/rebase state for a worktree path. */
export const inspectWorktreeGitState = (
  worktreePath: string
): WorktreeGitState => {
  const gitDir = resolveGitDir(worktreePath, cleanGitEnv());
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

export interface PreCommitMergeRegenPlan {
  readonly generatedPathsToStage: readonly string[];
  readonly handwrittenConflicts: readonly string[];
  readonly needsBuild: boolean;
  readonly needsDocs: boolean;
  readonly needsHistory: boolean;
}

const BUILD_TRIGGER_PREFIXES = [
  "packages/core/",
  "packages/cli/",
  "packages/ui/",
  "packages/typesafe-ai/",
  "specs/",
] as const;

const HISTORY_SOURCE_PREFIXES = [
  "history/notes/",
  "history/releases/",
  "history/research/probes/",
] as const;

const HISTORY_SOURCE_FILES = new Set([
  "history/core.json",
  "history/outputs.json",
]);

const isHistorySourcePath = (file: string): boolean =>
  HISTORY_SOURCE_FILES.has(file) ||
  HISTORY_SOURCE_PREFIXES.some((prefix) => file.startsWith(prefix));

/**
 * Plans the pre-commit merge resolution and regeneration actions for
 * `bun run merge-main` before `git commit --no-edit` runs:
 * - Stops immediately if any handwritten file conflicted.
 * - Schedules `bun run build` whenever merged changes touch compiled workspace
 *   packages (`@lionlang/core`, `@lionlang/cli`, `@lionlang/ui`,
 *   `@lionlang/typesafe-ai`) or `specs/` so downstream `history write` / `docs`
 *   never evaluate against stale `dist/` artifacts.
 * - Combines conflicted generated outputs, `lion-generated` sentinel paths, and
 *   merged history source files (`history/notes/`, `history/releases/`,
 *   `history/research/probes/`, `history/core.json`, `history/outputs.json`) to
 *   determine whether `bun run docs` and/or `bun run history write` must run
 *   before committing (eliminating post-merge dirty working trees).
 */
export const planPreCommitMergeRegen = (input: {
  readonly changedFiles: readonly string[];
  readonly conflicted: readonly string[];
  readonly generatedTargets: ReadonlySet<string>;
  readonly sentinelPaths: readonly string[];
}): PreCommitMergeRegenPlan => {
  const { generated, handwritten } = classifyConflicts(
    input.conflicted,
    input.generatedTargets
  );
  const allGenerated = [
    ...new Set([...generated, ...input.sentinelPaths]),
  ].sort();
  const actions = regenActionsFor(allGenerated);
  const needsBuild = input.changedFiles.some((file) =>
    BUILD_TRIGGER_PREFIXES.some((prefix) => file.startsWith(prefix))
  );
  const needsHistory =
    actions.history || input.changedFiles.some(isHistorySourcePath);
  return {
    generatedPathsToStage: allGenerated,
    handwrittenConflicts: handwritten,
    needsBuild,
    needsDocs: actions.docs,
    needsHistory,
  };
};

/**
 * Returns sorted research run directory names that have a report under
 * `research/runs/<name>/` but are missing their `| \`<name>\`` row in
 * `research/README.md`.
 */
export const findMissingResearchReadmeRuns = (
  readmeText: string,
  runNames: readonly string[]
): readonly string[] =>
  [...new Set(runNames)]
    .filter((name) => name.length > 0 && !readmeText.includes(`| \`${name}\``))
    .sort();
