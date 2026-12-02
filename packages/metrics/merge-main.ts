/**
 * Worktree-safe helper for syncing a feature branch with `main` and
 * fast-forwarding `main` without clobbering concurrent sessions.
 *
 *   bun run merge-main --check        Inspect readiness of current + main worktrees
 *   bun run merge-main [--retries N]  Sync with main, resolve generated conflicts,
 *                                     commit with full hooks, and ff-only main
 *                                     (bounded auto-retry on transient ff races)
 *   bun run merge-main --wait [sec]   Wait up to `sec` (default 120) if `main` has
 *                                     a transient MERGE_HEAD / index.lock blocker
 */
import { spawnSync } from "node:child_process";
import { installMergeDriver } from "./src/merge-driver.ts";
import {
  decideFastForwardRetry,
  evaluateMergeReadiness,
  findMainWorktree,
  inspectWorktreeGitState,
  isTransientMainBlocker,
  type MergeBlocker,
  type MergeConflictKind,
  parseMergeMainArgs,
  parseWorktreeList,
} from "./src/merge-main.ts";
import { classifyConflicts, generatedPathsOf } from "./src/regen.ts";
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

const runChecked = (
  cwd: string,
  command: string,
  cmdArgs: readonly string[]
): boolean => {
  const res = spawnSync(command, cmdArgs, { cwd, stdio: "inherit" });
  return res.status === 0;
};

interface ReadinessCheck {
  readonly blockers: readonly MergeBlocker[];
  readonly branch: string;
  readonly mainPath: string;
  readonly ok: boolean;
}

const probeReadiness = (): ReadinessCheck => {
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
  return {
    blockers: readiness.blockers,
    branch: currentState.branch ?? "",
    mainPath: mainEntry?.path ?? "",
    ok: readiness.ready,
  };
};

const waitForReadiness = (waitSeconds: number): ReadinessCheck => {
  const deadline = Date.now() + waitSeconds * 1000;
  let state = probeReadiness();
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
    state = probeReadiness();
  }
  return state;
};

const resolveMergeConflictsOrAbort = (): {
  readonly conflictKind: MergeConflictKind;
  readonly ok: boolean;
} => {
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
    return { conflictKind: "handwritten", ok: false };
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
      return { conflictKind: "generated", ok: false };
    }
    if (!runChecked(REPOSITORY, "git", ["add", ...generated])) {
      return { conflictKind: "generated", ok: false };
    }
  }
  const committed = runChecked(REPOSITORY, "git", ["commit", "--no-edit"]);
  return {
    conflictKind: generated.length > 0 ? "generated" : "none",
    ok: committed,
  };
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
  console.log(`Merging '${mainBranch}' into '${branch}'...`);
  const mergeRes = spawnSync("git", ["merge", mainBranch, "--no-edit"], {
    cwd: REPOSITORY,
    stdio: "inherit",
  });
  let conflictKind: MergeConflictKind = "none";
  if (mergeRes.status !== 0) {
    const resolved = resolveMergeConflictsOrAbort();
    conflictKind = resolved.conflictKind;
    if (!resolved.ok) {
      return "failed";
    }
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

export const runMergeMain = (
  argv: readonly string[] = process.argv.slice(2)
): void => {
  const { checkOnly, maxRetries, waitSeconds } = parseMergeMainArgs(argv);
  const initial = waitForReadiness(waitSeconds);
  if (!initial.ok) {
    console.error("merge-main BLOCKED:");
    for (const blocker of initial.blockers) {
      console.error(`  - [${blocker.code}] ${blocker.detail}`);
    }
    process.exitCode = 1;
    return;
  }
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
