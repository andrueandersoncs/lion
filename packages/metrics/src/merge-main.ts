/**
 * Pure worktree inspection and readiness planning helpers for `bun run merge-main`.
 * Prevents concurrent worktree agents from colliding on the `main` worktree when
 * another session holds an active `MERGE_HEAD`, `REBASE_HEAD`, `CHERRY_PICK_HEAD`,
 * `index.lock`, or uncommitted files.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanGitEnv, gitEnvForCwd } from "./git-env.ts";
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
  | "main-bare-config"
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
  readonly continueMerge: boolean;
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

/** Parses `bun run merge-main` CLI flags (`--check`, `--dry-run`, `--continue`, `--wait [seconds]`, `--retries N`, `--trace-unmapped`). */
export const parseMergeMainArgs = (
  argv: readonly string[]
): MergeMainCliOptions => {
  let checkOnly = false;
  let continueMerge = false;
  let maxRetries = DEFAULT_MERGE_RETRIES;
  let traceUnmapped = false;
  let waitSeconds = 0;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--check" || arg === "--dry-run") {
      checkOnly = true;
      continue;
    }
    if (arg === "--continue") {
      continueMerge = true;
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
  return { checkOnly, continueMerge, maxRetries, traceUnmapped, waitSeconds };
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

/**
 * Finds a worktree entry marked `bare` by git even though its directory holds a
 * real working checkout (a symptom of accidental `core.bare = true` in shared
 * `.git/config`).
 */
export const findAccidentalBareMainWorktree = (
  entries: readonly WorktreeEntry[],
  hasWorkingCheckout: (path: string) => boolean
): WorktreeEntry | undefined =>
  entries.find((entry) => entry.bare && hasWorkingCheckout(entry.path));

const collectWorktreeBlockers = (
  prefix: "current" | "main",
  state: WorktreeGitState,
  allowCurrentMergeContinue = false
): readonly MergeBlocker[] => {
  const blockers: MergeBlocker[] = [];
  if (allowCurrentMergeContinue && prefix === "current") {
    if (state.inProgressOp !== "merge") {
      blockers.push({
        code: "current-in-progress-op",
        detail: `Current worktree (${state.path}) has no active merge to continue (--continue requires MERGE_HEAD).`,
      });
    }
    if (state.indexLocked) {
      blockers.push({
        code: "current-index-locked",
        detail: `current worktree (${state.path}) has an active git index.lock.`,
      });
    }
    return blockers;
  }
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
  readonly bareMainPath?: string | undefined;
  readonly continueMerge?: boolean | undefined;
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

  blockers.push(
    ...collectWorktreeBlockers(
      "current",
      input.current,
      input.continueMerge === true
    )
  );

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
    if (input.bareMainPath === undefined) {
      blockers.push({
        code: "main-worktree-missing",
        detail: `No worktree currently has branch '${mainBranch}' checked out.`,
      });
    } else {
      blockers.push({
        code: "main-bare-config",
        detail: `Main repository (${input.bareMainPath}) is marked core.bare=true in shared .git/config despite having a working checkout; run \`git config core.bare false\` to restore worktree operations.`,
      });
    }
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

const runGit = (cwd: string, args: readonly string[]): string | undefined => {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: gitEnvForCwd(cwd),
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
  readonly needsExtract: boolean;
  readonly needsHistory: boolean;
  readonly needsInstall: boolean;
  readonly needsReanchor: boolean;
}

const SPEC_EXTRACT_COMPILER_FILES = new Set([
  "packages/metrics/src/code.ts",
  "packages/metrics/src/extract-batch.ts",
  "packages/metrics/src/extract-ts-barrel.ts",
  "packages/metrics/src/extract-ts-core.ts",
  "packages/metrics/src/extract-ts.ts",
  "packages/metrics/src/lion-compiler.ts",
  "packages/metrics/src/lion.ts",
  "packages/metrics/src/spec-grammar-rules.ts",
  "policy/spec-targets.json",
]);

/**
 * True when `file` is a Lion spec, spec compiler/extractor file, or spec
 * target whose merge requires `bun run extract --changed` before build/docs/history.
 */
export const isSpecExtractTriggerPath = (
  file: string,
  specTargets?: ReadonlySet<string>
): boolean =>
  file.startsWith("specs/") ||
  SPEC_EXTRACT_COMPILER_FILES.has(file) ||
  (specTargets?.has(file) ?? false);

const WORKSPACE_PACKAGE_JSON_RE = /^packages\/[^/]+\/package\.json$/;

/** True when `file` is a workspace manifest or lockfile requiring `bun install --frozen-lockfile`. */
export const isDependencyManifestPath = (file: string): boolean =>
  file === "bun.lock" ||
  file === "package.json" ||
  WORKSPACE_PACKAGE_JSON_RE.test(file);

const MUTATION_ANCHOR_SOURCE_PREFIXES = [
  "packages/core/src/",
  "specs/",
] as const;

const MUTATION_ANCHOR_SOURCE_FILES = new Set([
  "packages/metrics/src/message-rules.json",
  "packages/metrics/src/mutations.ts",
]);

/** True when `file` can shift mutation anchors and warrants `bun run mutate --reanchor --write`. */
export const isMutationAnchorSourcePath = (file: string): boolean =>
  MUTATION_ANCHOR_SOURCE_FILES.has(file) ||
  MUTATION_ANCHOR_SOURCE_PREFIXES.some((prefix) => file.startsWith(prefix));

const DEFAULT_BUILD_TRIGGER_PREFIXES = [
  "packages/agent/",
  "packages/cli/",
  "packages/core/",
  "packages/examples/",
  "packages/repl/",
  "packages/site-runtime/",
  "packages/typesafe-ai/",
  "packages/ui/",
  "specs/",
] as const;

/**
 * Dynamically discovers every workspace package prefix (`packages/<name>/`)
 * whose `package.json` declares a non-empty `scripts.build`, plus `"specs/"`,
 * so `merge-main` never misses a compiled package when deciding `needsBuild`.
 */
export const discoverBuiltPackagePrefixes = (
  repoRoot: string
): readonly string[] => {
  const packagesDir = join(repoRoot, "packages");
  const prefixes: string[] = [];
  if (existsSync(packagesDir)) {
    for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }
      const pkgPath = join(packagesDir, entry.name, "package.json");
      if (!existsSync(pkgPath)) {
        continue;
      }
      try {
        const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as {
          readonly scripts?: Readonly<Record<string, unknown>>;
        };
        const buildScript = parsed.scripts?.build;
        if (typeof buildScript === "string" && buildScript.trim().length > 0) {
          prefixes.push(`packages/${entry.name}/`);
        }
      } catch {
        // Ignore unreadable manifest; policy checks package.json validity.
      }
    }
  }
  prefixes.push("specs/");
  return prefixes.sort();
};

const DOC_SOURCE_PREFIXES = [
  "docs-model/",
  "history/releases/",
  "packages/site-runtime/",
] as const;

const DOC_SOURCE_FILES = new Set([
  "packages/cli/src/index.ts",
  "packages/cli/src/mcp.ts",
  "packages/cli/src/server.ts",
]);

/** True when `file` is an input read by `bun run docs` (`build-docs.ts` / `docs-model.ts`). */
export const isDocSourcePath = (file: string): boolean =>
  DOC_SOURCE_FILES.has(file) ||
  WORKSPACE_PACKAGE_JSON_RE.test(file) ||
  DOC_SOURCE_PREFIXES.some((prefix) => file.startsWith(prefix));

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
 * - Schedules `bun install --frozen-lockfile` (`needsInstall`) whenever merged
 *   changes touch `bun.lock` or any `package.json` so workspace `node_modules`
 *   stays synced before build/pre-commit.
 * - Schedules `bun run build` whenever merged changes touch any compiled
 *   workspace package (`discoverBuiltPackagePrefixes`) or `specs/` so
 *   downstream `history write` / `docs` never evaluate against stale `dist/`.
 * - Combines conflicted generated outputs, `lion-generated` sentinel paths, and
 *   merged history source files to determine whether `bun run docs` and/or
 *   `bun run history write` must run before committing.
 */
export const planPreCommitMergeRegen = (input: {
  readonly buildPrefixes?: readonly string[];
  readonly changedFiles: readonly string[];
  readonly conflicted: readonly string[];
  readonly generatedTargets: ReadonlySet<string>;
  readonly sentinelPaths: readonly string[];
  readonly specTargets?: ReadonlySet<string>;
}): PreCommitMergeRegenPlan => {
  const { generated, handwritten } = classifyConflicts(
    input.conflicted,
    input.generatedTargets
  );
  const allGenerated = [
    ...new Set([...generated, ...input.sentinelPaths]),
  ].sort();
  const actions = regenActionsFor(allGenerated);
  const buildPrefixes = input.buildPrefixes ?? DEFAULT_BUILD_TRIGGER_PREFIXES;
  const needsBuild = input.changedFiles.some((file) =>
    buildPrefixes.some((prefix) => file.startsWith(prefix))
  );
  const needsDocs = actions.docs || input.changedFiles.some(isDocSourcePath);
  const needsExtract = [...input.changedFiles, ...allGenerated].some((file) =>
    isSpecExtractTriggerPath(file, input.specTargets)
  );
  const needsHistory =
    actions.history || input.changedFiles.some(isHistorySourcePath);
  const needsInstall = input.changedFiles.some(isDependencyManifestPath);
  const needsReanchor = input.changedFiles.some(isMutationAnchorSourcePath);
  return {
    generatedPathsToStage: allGenerated,
    handwrittenConflicts: handwritten,
    needsBuild,
    needsDocs,
    needsExtract,
    needsHistory,
    needsInstall,
    needsReanchor,
  };
};

/**
 * Formats an ordered post-resolution command checklist when `merge-main` halts
 * on handwritten conflicts, preserving `planPreCommitMergeRegen` prerequisites
 * (`bun install --frozen-lockfile`, `bun run extract --changed`, `bun run build`,
 * `mutate --reanchor`, `docs`, and `history write`) so manual conflict
 * resolution never runs against stale `node_modules`, extracted targets, or `dist/`.
 */
export const formatConflictRecoveryChecklist = (
  plan: PreCommitMergeRegenPlan
): readonly string[] => {
  if (plan.handwrittenConflicts.length === 0) {
    return [];
  }
  const actions: string[] = [
    `Resolve handwritten conflict(s): ${plan.handwrittenConflicts.join(", ")}`,
  ];
  if (plan.needsInstall) {
    actions.push(
      "Run `bun install --frozen-lockfile` (merged changes touched bun.lock or package.json)"
    );
  }
  if (plan.needsExtract) {
    actions.push(
      "Run `bun run extract --changed` (merged changes touched specs, extractor files, or generated spec targets)"
    );
  }
  if (plan.needsBuild) {
    actions.push(
      "Run `bun run build` (merged changes touched compiled packages or specs)"
    );
  }
  if (plan.needsReanchor) {
    actions.push(
      "Run `bun run mutate --reanchor --write` (merged changes touched mutation-anchored sources)"
    );
  }
  if (plan.needsDocs) {
    actions.push("Run `bun run docs` (doc outputs conflicted or merged)");
  }
  if (plan.needsHistory) {
    actions.push(
      "Run `bun run history write` (history sources or outputs merged)"
    );
  }
  actions.push(
    "Stage resolved files and run `bun run merge-main --continue` (or run `git commit --no-edit` and re-run `bun run merge-main`)"
  );
  return actions.map((step, index) => `${index + 1}. ${step}`);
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
