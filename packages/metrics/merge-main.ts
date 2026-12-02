/**
 * Worktree-safe helper for syncing a feature branch with `main` and
 * fast-forwarding `main` without clobbering concurrent sessions.
 *
 *   bun run merge-main --check     Inspect readiness of current + main worktrees
 *   bun run merge-main             Sync with main, resolve generated conflicts,
 *                                  commit with full hooks, and ff-only main
 */
import { spawnSync } from "node:child_process";
import { installMergeDriver } from "./src/merge-driver.ts";
import {
  evaluateMergeReadiness,
  findMainWorktree,
  inspectWorktreeGitState,
  parseWorktreeList,
} from "./src/merge-main.ts";
import { classifyConflicts, generatedPathsOf } from "./src/regen.ts";
import { REPOSITORY } from "./src/sources.ts";

const args = new Set(process.argv.slice(2));
const checkOnly = args.has("--check") || args.has("--dry-run");
const mainBranch = "main";
const LINE_SPLIT_RE = /\r?\n/;

const gitOut = (cwd: string, gitArgs: readonly string[]): string =>
  spawnSync("git", gitArgs, { cwd, encoding: "utf8" }).stdout.trim();

const runChecked = (
  cwd: string,
  command: string,
  cmdArgs: readonly string[]
): boolean => {
  const res = spawnSync(command, cmdArgs, { cwd, stdio: "inherit" });
  return res.status === 0;
};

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

const resolveMergeConflictsOrAbort = (): boolean => {
  const conflicted = gitOut(REPOSITORY, [
    "diff",
    "--name-only",
    "--diff-filter=U",
  ])
    .split(LINE_SPLIT_RE)
    .filter((line) => line.length > 0);
  const { generated, handwritten } = classifyConflicts(
    conflicted,
    generatedPathsOf(REPOSITORY)
  );
  if (handwritten.length > 0) {
    console.error(
      `merge-main stopped: ${handwritten.length} handwritten conflict(s) require manual resolution:\n  ${handwritten.join("\n  ")}`
    );
    return false;
  }
  if (generated.length > 0) {
    console.log(
      `Regenerating ${generated.length} conflicted generated file(s) via bun run regen --resolve-generated...`
    );
    if (
      !runChecked(REPOSITORY, "bun", [
        "run",
        "regen",
        "--",
        "--resolve-generated",
      ])
    ) {
      return false;
    }
    if (!runChecked(REPOSITORY, "git", ["add", ...generated])) {
      return false;
    }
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
  console.log(`Merging '${mainBranch}' into '${initial.branch}'...`);
  const mergeRes = spawnSync("git", ["merge", mainBranch, "--no-edit"], {
    cwd: REPOSITORY,
    stdio: "inherit",
  });
  if (mergeRes.status !== 0 && !resolveMergeConflictsOrAbort()) {
    process.exitCode = 1;
    return;
  }

  // Re-verify main worktree is still clean before fast-forwarding.
  const mainStateAfter = inspectWorktreeGitState(initial.mainPath);
  const afterCheck = evaluateMergeReadiness({
    current: inspectWorktreeGitState(REPOSITORY),
    main: mainStateAfter,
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
