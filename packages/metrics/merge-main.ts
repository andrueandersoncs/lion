/**
 * Worktree-safe helper for syncing a feature branch with `main` and
 * fast-forwarding `main` without clobbering concurrent sessions or leaving
 * post-merge regenerated files dirty in the working tree.
 *
 *   bun run merge-main --check        Inspect readiness of current + main worktrees
 *   bun run merge-main [--retries N]  Merge main (--no-commit --no-ff), rebuild if
 *                                     core/cli/specs changed, regenerate & stage
 *                                     generated outputs before committing with full
 *                                     hooks, and ff-only main (bounded auto-retry on
 *                                     transient ff races)
 *   bun run merge-main --wait [sec]   Wait up to `sec` (default 120) if `main` has
 *                                     a transient MERGE_HEAD / index.lock blocker
 */
import { spawnSync } from "node:child_process";
import {
  consumeMergedGeneratedPaths,
  installMergeDriver,
  resolveGitDir,
} from "./src/merge-driver.ts";
import {
  classifyPostMergeDirtyFiles,
  decideFastForwardRetry,
  evaluateMergeReadiness,
  findMainWorktree,
  formatUnmappedTestsAdvisory,
  inspectWorktreeGitState,
  isTransientMainBlocker,
  type MergeBlocker,
  type MergeConflictKind,
  parseMergeMainArgs,
  parseUnclaimedCommitsOutput,
  parseWorktreeList,
  planPreCommitMergeRegen,
} from "./src/merge-main.ts";
import { findUnmappedDiskTests, readRawMap, testFiles } from "./src/reach.ts";
import {
  FRICTION_LEDGER_FILE,
  generatedPathsOf,
  HISTORY_OUTPUT_FILES,
  mergeFrictionJson,
  resolveFrictionConflictInRepo,
} from "./src/regen.ts";
import { REPOSITORY } from "./src/sources.ts";

const mainBranch = "main";
const LINE_SPLIT_RE = /\r?\n/;
const POLL_INTERVAL_MS = 2000;
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

const sleepMs = (ms: number): void => {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
};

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

interface ReadinessCheck {
  readonly blockers: readonly MergeBlocker[];
  readonly branch: string;
  readonly mainPath: string;
  readonly ok: boolean;
}

const probeUnclaimedCommits = (): readonly string[] => {
  const res = spawnSync(
    "bun",
    ["run", "--cwd", "packages/history", "history.ts", "unclaimed", mainBranch],
    { cwd: REPOSITORY, encoding: "utf8" }
  );
  if (res.status === 0) {
    return [];
  }
  const parsed = parseUnclaimedCommitsOutput(`${res.stderr}\n${res.stdout}`);
  return parsed.length > 0 ? parsed : ["unclaimed"];
};

const probeReadiness = (
  unclaimedCommits?: readonly string[]
): ReadinessCheck => {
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
    unclaimedCommits,
  });
  return {
    blockers: readiness.blockers,
    branch: currentState.branch ?? "",
    mainPath: mainEntry?.path ?? "",
    ok: readiness.ready,
  };
};

const waitForReadiness = (
  waitSeconds: number,
  checkUnclaimed = false
): ReadinessCheck => {
  const unclaimedCommits = checkUnclaimed ? probeUnclaimedCommits() : undefined;
  const deadline = Date.now() + waitSeconds * 1000;
  let state = probeReadiness(unclaimedCommits);
  let logged = false;
  while (
    !state.ok &&
    waitSeconds > 0 &&
    Date.now() < deadline &&
    state.blockers.every(isTransientMainBlocker)
  ) {
    if (!logged) {
      console.log(
        `merge-main: waiting up to ${waitSeconds}s for transient lock on '${mainBranch}' to clear...`
      );
      logged = true;
    }
    sleepMs(Math.min(POLL_INTERVAL_MS, Math.max(100, deadline - Date.now())));
    state = probeReadiness(unclaimedCommits);
  }
  return state;
};

const resolveAutoMergeableConflicts = (
  conflicted: readonly string[]
): readonly string[] => {
  if (!conflicted.includes(FRICTION_LEDGER_FILE)) {
    return conflicted;
  }
  console.log(
    `Auto-merging conflicted ${FRICTION_LEDGER_FILE} by friction_lesson id...`
  );
  const merged = resolveFrictionConflictInRepo(REPOSITORY, mergeFrictionJson);
  if (merged.resolved) {
    return conflicted.filter((f) => f !== FRICTION_LEDGER_FILE);
  }
  console.error(
    `Could not auto-merge ${FRICTION_LEDGER_FILE}: ${merged.error ?? "unknown error"}`
  );
  return conflicted;
};

const finalizeStagedMerge = (): {
  readonly conflictKind: MergeConflictKind;
  readonly ok: boolean;
} => {
  const gitDir = resolveGitDir(REPOSITORY);
  const sentinelPaths =
    gitDir === undefined ? [] : consumeMergedGeneratedPaths(gitDir);
  const conflicted = resolveAutoMergeableConflicts(
    gitLines(REPOSITORY, ["diff", "--name-only", "--diff-filter=U"])
  );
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
    return { conflictKind: "handwritten", ok: false };
  }
  const hasGenerated = plan.generatedPathsToStage.length > 0;
  const conflictKind: MergeConflictKind = hasGenerated ? "generated" : "none";
  if (plan.needsBuild && (plan.needsDocs || plan.needsHistory)) {
    console.log(
      "Rebuilding workspace before regenerating merged docs/history outputs..."
    );
    if (!runChecked(REPOSITORY, "bun", ["run", "build"])) {
      return { conflictKind, ok: false };
    }
  }
  if (plan.needsDocs) {
    console.log("Regenerating docs before merge commit...");
    if (!runChecked(REPOSITORY, "bun", ["run", "docs"])) {
      return { conflictKind, ok: false };
    }
  }
  if (plan.needsHistory) {
    console.log("Regenerating history outputs before merge commit...");
    if (!runChecked(REPOSITORY, "bun", ["run", "history", "write"])) {
      return { conflictKind, ok: false };
    }
  }
  const toStage = new Set<string>(plan.generatedPathsToStage);
  if (plan.needsHistory) {
    for (const file of HISTORY_OUTPUT_FILES) {
      toStage.add(file);
    }
  }
  if (toStage.size > 0 && !runChecked(REPOSITORY, "git", ["add", ...toStage])) {
    return { conflictKind, ok: false };
  }
  return {
    conflictKind,
    ok: runChecked(REPOSITORY, "git", ["commit", "--no-edit"]),
  };
};

const commitPostMergeGeneratedFiles = (): boolean => {
  const dirty = inspectWorktreeGitState(REPOSITORY).dirtyFiles;
  if (dirty.length === 0) {
    return true;
  }
  const { generated, handwritten } = classifyPostMergeDirtyFiles(
    dirty,
    generatedPathsOf(REPOSITORY)
  );
  if (handwritten.length > 0) {
    console.error(
      `merge-main stopped: ${handwritten.length} handwritten dirty file(s) after merge:\n  ${handwritten.join("\n  ")}`
    );
    return false;
  }
  if (generated.length === 0) {
    return true;
  }
  console.log(
    `Committing ${generated.length} generated post-merge file(s): ${generated.join(", ")}...`
  );
  if (!runChecked(REPOSITORY, "git", ["add", ...generated])) {
    return false;
  }
  return runChecked(REPOSITORY, "git", [
    "commit",
    "-m",
    "chore(history): regenerate generated outputs after merging main",
  ]);
};

const attemptMergeAndFastForward = (input: {
  readonly attempt: number;
  readonly branch: string;
  readonly mainPath: string;
  readonly maxRetries: number;
  readonly waitSeconds: number;
}): "complete" | "failed" | "retry" => {
  const { attempt, branch, mainPath, maxRetries, waitSeconds } = input;
  if (attempt > 0) {
    console.log(
      `Retrying merge-main (attempt ${attempt + 1}/${maxRetries + 1}) after concurrent '${mainBranch}' update...`
    );
  }
  let conflictKind: MergeConflictKind = "none";
  if (!isAncestor(REPOSITORY, mainBranch, "HEAD")) {
    const preGitDir = resolveGitDir(REPOSITORY);
    if (preGitDir !== undefined) {
      consumeMergedGeneratedPaths(preGitDir);
    }
    console.log(
      `Merging '${mainBranch}' into '${branch}' (--no-commit --no-ff)...`
    );
    spawnSync("git", ["merge", "--no-commit", "--no-ff", mainBranch], {
      cwd: REPOSITORY,
      stdio: "inherit",
    });
    const finalized = finalizeStagedMerge();
    conflictKind = finalized.conflictKind;
    if (!finalized.ok) {
      return "failed";
    }
  }

  if (!commitPostMergeGeneratedFiles()) {
    return "failed";
  }

  const afterCheck = waitForReadiness(waitSeconds);
  const ffSucceeded =
    afterCheck.ok &&
    runChecked(mainPath, "git", ["merge", "--ff-only", branch]);

  const decision = decideFastForwardRetry({
    attempt,
    ffSucceeded,
    mainReadyAfter: afterCheck.ok,
    maxRetries,
    mergeConflictKind: conflictKind,
  });
  if (decision === "complete") {
    console.log(
      `merge-main COMPLETE: '${mainBranch}' fast-forwarded to '${branch}'.`
    );
    return "complete";
  }
  if (decision === "retry") {
    return "retry";
  }
  if (decision === "abort-main-busy") {
    console.error(
      "merge-main synced your branch, but main became busy before fast-forward:"
    );
    for (const blocker of afterCheck.blockers) {
      console.error(`  - [${blocker.code}] ${blocker.detail}`);
    }
  } else if (decision === "abort-max-retries") {
    console.error(
      `Could not fast-forward '${mainBranch}' after ${maxRetries + 1} attempt(s). Re-run 'bun run merge-main'.`
    );
  }
  return "failed";
};

const reportOrTraceUnmappedTests = (
  checkOnly: boolean,
  traceUnmapped: boolean
): void => {
  const raw = readRawMap();
  if (raw === undefined) {
    return;
  }
  const unmapped = findUnmappedDiskTests(raw, testFiles());
  if (unmapped.length === 0) {
    return;
  }
  if (!checkOnly && traceUnmapped) {
    console.log(
      `Tracing ${unmapped.length} unmapped disk test(s) before merging...`
    );
    runChecked(REPOSITORY, "bun", [
      "run",
      "--cwd",
      "packages/metrics",
      "affected.ts",
      "--map",
      "--unmapped",
    ]);
    return;
  }
  const advisory = formatUnmappedTestsAdvisory(unmapped);
  if (advisory !== undefined) {
    console.log(advisory);
  }
};

export const runMergeMain = (
  argv: readonly string[] = process.argv.slice(2)
): void => {
  const { checkOnly, maxRetries, traceUnmapped, waitSeconds } =
    parseMergeMainArgs(argv);
  const initial = waitForReadiness(waitSeconds, true);
  if (!initial.ok) {
    console.error("merge-main BLOCKED:");
    for (const blocker of initial.blockers) {
      console.error(`  - [${blocker.code}] ${blocker.detail}`);
    }
    process.exitCode = 1;
    return;
  }
  reportOrTraceUnmappedTests(checkOnly, traceUnmapped);
  if (checkOnly) {
    console.log(
      `merge-main READY: branch '${initial.branch}' (${REPOSITORY}) -> '${mainBranch}' (${initial.mainPath}), retries=${maxRetries}.`
    );
    return;
  }

  installMergeDriver(REPOSITORY);
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const outcome = attemptMergeAndFastForward({
      attempt,
      branch: initial.branch,
      mainPath: initial.mainPath,
      maxRetries,
      waitSeconds,
    });
    if (outcome === "complete") {
      return;
    }
    if (outcome === "failed") {
      process.exitCode = 1;
      return;
    }
  }
};

if (import.meta.main) {
  runMergeMain();
}
