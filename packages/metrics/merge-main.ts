/**
 * Worktree-safe helper for syncing a feature branch with `main` and
 * fast-forwarding `main` without clobbering concurrent sessions or leaving
 * post-merge regenerated files dirty in the working tree.
 *
 *   bun run merge-main --check     Inspect readiness of current + main worktrees
 *   bun run merge-main             Merge main (--no-commit --no-ff), rebuild if
 *                                  core/cli/specs changed, regenerate & stage
 *                                  generated outputs before committing with full
 *                                  hooks, and fast-forward main when still clean
 */
import { spawnSync } from "node:child_process";
import {
  consumeMergedGeneratedPaths,
  installMergeDriver,
  resolveGitDir,
} from "./src/merge-driver.ts";
import {
  evaluateMergeReadiness,
  findMainWorktree,
  inspectWorktreeGitState,
  parseWorktreeList,
  planPreCommitMergeRegen,
} from "./src/merge-main.ts";
import { generatedPathsOf, HISTORY_OUTPUT_FILES } from "./src/regen.ts";
import { REPOSITORY } from "./src/sources.ts";

const args = new Set(process.argv.slice(2));
const checkOnly = args.has("--check") || args.has("--dry-run");
const mainBranch = "main";
const LINE_SPLIT_RE = /\r?\n/;

const gitOut = (cwd: string, gitArgs: readonly string[]): string =>
  spawnSync("git", gitArgs, { cwd, encoding: "utf8" }).stdout.trim();

const gitLines = (cwd: string, gitArgs: readonly string[]): readonly string[] =>
  gitOut(cwd, gitArgs)
    .split(LINE_SPLIT_RE)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

const runChecked = (
  cwd: string,
  command: string,
  cmdArgs: readonly string[]
): boolean => {
  const res = spawnSync(command, cmdArgs, { cwd, stdio: "inherit" });
  return res.status === 0;
};

const isAncestor = (
  cwd: string,
  ancestor: string,
  descendant: string
): boolean =>
  spawnSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], {
    cwd,
    stdio: "ignore",
  }).status === 0;

const checkReadiness = (): {
  readonly branch: string;
  readonly mainPath: string;
  readonly ok: boolean;
} => {
  const porcelain = gitOut(REPOSITORY, ["worktree", "list", "--porcelain"]);
  const entries = parseWorktreeList(porcelain);
  const mainEntry = findMainWorktree(entries, mainBranch);
  const currentState = inspectWorktreeGitState(REPOSITORY);
  const mainState =
    mainEntry === undefined
      ? undefined
      : inspectWorktreeGitState(mainEntry.path);
  const readiness = evaluateMergeReadiness({
    current: currentState,
    main: mainState,
    mainBranch,
  });

  if (!readiness.ready) {
    console.error("merge-main BLOCKED:");
    for (const blocker of readiness.blockers) {
      console.error(`  - [${blocker.code}] ${blocker.detail}`);
    }
    return {
      branch: currentState.branch ?? "",
      mainPath: mainEntry?.path ?? "",
      ok: false,
    };
  }
  return {
    branch: currentState.branch ?? "",
    mainPath: mainEntry?.path ?? "",
    ok: true,
  };
};

const finalizeStagedMerge = (): boolean => {
  const gitDir = resolveGitDir(REPOSITORY);
  const sentinelPaths =
    gitDir === undefined ? [] : consumeMergedGeneratedPaths(gitDir);
  const conflicted = gitLines(REPOSITORY, [
    "diff",
    "--name-only",
    "--diff-filter=U",
  ]);
  const changedFiles = gitLines(REPOSITORY, ["diff", "--name-only", "HEAD"]);
  const plan = planPreCommitMergeRegen({
    changedFiles,
    conflicted,
    generatedTargets: generatedPathsOf(REPOSITORY),
    sentinelPaths,
  });

  if (plan.handwrittenConflicts.length > 0) {
    console.error(
      `merge-main stopped: ${plan.handwrittenConflicts.length} handwritten conflict(s) require manual resolution:\n  ${plan.handwrittenConflicts.join("\n  ")}`
    );
    return false;
  }
  if (plan.needsBuild && (plan.needsDocs || plan.needsHistory)) {
    console.log(
      "Rebuilding workspace before regenerating merged docs/history outputs..."
    );
    if (!runChecked(REPOSITORY, "bun", ["run", "build"])) {
      return false;
    }
  }
  if (plan.needsDocs) {
    console.log("Regenerating docs before merge commit...");
    if (!runChecked(REPOSITORY, "bun", ["run", "docs"])) {
      return false;
    }
  }
  if (plan.needsHistory) {
    console.log("Regenerating history outputs before merge commit...");
    if (!runChecked(REPOSITORY, "bun", ["run", "history", "write"])) {
      return false;
    }
  }
  const toStage = new Set<string>(plan.generatedPathsToStage);
  if (plan.needsHistory) {
    for (const file of HISTORY_OUTPUT_FILES) {
      toStage.add(file);
    }
  }
  if (toStage.size > 0 && !runChecked(REPOSITORY, "git", ["add", ...toStage])) {
    return false;
  }
  return runChecked(REPOSITORY, "git", ["commit", "--no-edit"]);
};

const runMergeMain = (): void => {
  const initial = checkReadiness();
  if (!initial.ok) {
    process.exitCode = 1;
    return;
  }
  if (checkOnly) {
    console.log(
      `merge-main READY: branch '${initial.branch}' (${REPOSITORY}) -> '${mainBranch}' (${initial.mainPath}).`
    );
    return;
  }

  installMergeDriver(REPOSITORY);
  if (!isAncestor(REPOSITORY, mainBranch, "HEAD")) {
    console.log(
      `Merging '${mainBranch}' into '${initial.branch}' (--no-commit --no-ff)...`
    );
    spawnSync("git", ["merge", "--no-commit", "--no-ff", mainBranch], {
      cwd: REPOSITORY,
      stdio: "inherit",
    });
    if (!finalizeStagedMerge()) {
      process.exitCode = 1;
      return;
    }
  }

  // Re-verify both worktrees are clean before fast-forwarding main.
  const afterCheck = evaluateMergeReadiness({
    current: inspectWorktreeGitState(REPOSITORY),
    main: inspectWorktreeGitState(initial.mainPath),
    mainBranch,
  });
  if (!afterCheck.ready) {
    console.error(
      "merge-main synced your branch, but main became busy before fast-forward:"
    );
    for (const blocker of afterCheck.blockers) {
      console.error(`  - [${blocker.code}] ${blocker.detail}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`Fast-forwarding '${mainBranch}' to '${initial.branch}'...`);
  if (
    !runChecked(initial.mainPath, "git", ["merge", "--ff-only", initial.branch])
  ) {
    console.error(
      `Could not fast-forward '${mainBranch}' (another commit landed while syncing). Re-run 'bun run merge-main'.`
    );
    process.exitCode = 1;
    return;
  }
  console.log(
    `merge-main COMPLETE: '${mainBranch}' fast-forwarded to '${initial.branch}'.`
  );
};

runMergeMain();
