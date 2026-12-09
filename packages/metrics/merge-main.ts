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
 *   bun run merge-main --wait [sec]   Wait up to `sec` (default 120) if `main` or
 *                                     the shared merge-queue `.merge.lock` is busy
 *   bun run merge-main --via-merge-queue
 *                                     Delegate branch landing to `bun run packages/metrics/merge-queue.ts`
 *                                     with `--auto-resolve-conflicts` and sync worktree
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HISTORY_OUTPUT_FILES } from "./src/generated-paths.ts";
import { assertWorktreeGitHealthy, gitEnvForCwd } from "./src/git-env.ts";
import {
  consumeMergedGeneratedPaths,
  installMergeDriver,
  isArtifactGeneratedPath,
  isDocGeneratedPath,
  resolveGitDir,
  syncVitestCacheWithLockfile,
} from "./src/merge-driver.ts";
import {
  classifyPostMergeDirtyFiles,
  decideFastForwardRetry,
  detectLiftedMergeClobbers,
  discoverBuiltPackagePrefixes,
  evaluateMergeReadiness,
  findAccidentalBareMainWorktree,
  findMainWorktree,
  formatConflictRecoveryChecklist,
  formatLiftedMergeClobberError,
  formatUnmappedTestsAdvisory,
  inspectWorktreeGitState,
  isTransientMainBlocker,
  type LiftedMergeClobber,
  type MergeBlocker,
  type MergeConflictKind,
  parseMergeMainArgs,
  parseUnclaimedCommitsOutput,
  parseWorktreeList,
  planPreCommitMergeRegen,
  touchesSpecManifestFiles,
} from "./src/merge-main.ts";
import { findUnmappedDiskTests, readRawMap, testFiles } from "./src/reach.ts";
import {
  extractSpecTarget,
  generatedPathsOf,
  resolveFrictionConflictsInRepo,
} from "./src/regen.ts";
import {
  acquireSharedMergeLockBlocking,
  DEFAULT_SHARED_MERGE_LOCK_WAIT_MS,
  inspectSharedMergeLock,
  resolveSharedMergeLockPath,
} from "./src/shared-merge-lock.ts";
import { REPOSITORY } from "./src/sources.ts";
import {
  buildSpecTargetManifest,
  SPEC_TARGETS_MANIFEST_FILE,
  syncSpecTargetManifest,
} from "./src/spec-manifest.ts";

const mainBranch = "main";
const LINE_SPLIT_RE = /\r?\n/;
const POLL_INTERVAL_MS = 2000;
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

const sleepMs = (ms: number): void => {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
};

const gitOut = (cwd: string, gitArgs: readonly string[]): string =>
  spawnSync("git", gitArgs, {
    cwd,
    encoding: "utf8",
    env: gitEnvForCwd(cwd),
  }).stdout.trim();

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
    env: gitEnvForCwd(cwd),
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
  unclaimedCommits?: readonly string[],
  continueMerge = false
): ReadinessCheck => {
  const porcelain = gitOut(REPOSITORY, ["worktree", "list", "--porcelain"]);
  const entries = parseWorktreeList(porcelain);
  const mainEntry = findMainWorktree(entries, mainBranch);
  const bareMainEntry =
    mainEntry === undefined
      ? findAccidentalBareMainWorktree(entries, (dir) =>
          existsSync(join(dir, "package.json"))
        )
      : undefined;
  const currentState = inspectWorktreeGitState(REPOSITORY);
  const mainState =
    mainEntry === undefined
      ? undefined
      : inspectWorktreeGitState(mainEntry.path);
  const readiness = evaluateMergeReadiness({
    ...(bareMainEntry === undefined
      ? {}
      : { bareMainPath: bareMainEntry.path }),
    continueMerge,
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
  checkUnclaimed = false,
  continueMerge = false
): ReadinessCheck => {
  const unclaimedCommits = checkUnclaimed ? probeUnclaimedCommits() : undefined;
  const deadline = Date.now() + waitSeconds * 1000;
  let state = probeReadiness(unclaimedCommits, continueMerge);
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
    state = probeReadiness(unclaimedCommits, continueMerge);
  }
  return state;
};

const resolveAutoMergeableConflicts = (
  conflicted: readonly string[]
): readonly string[] => {
  const { failed, remaining, resolved } = resolveFrictionConflictsInRepo(
    REPOSITORY,
    conflicted
  );
  for (const path of resolved) {
    console.log(
      `Auto-merged conflicted ${path} via semantic 3-way union merge.`
    );
  }
  for (const item of failed) {
    console.error(`Could not auto-merge ${item.path}: ${item.error}`);
  }
  return remaining;
};

export const buildPreCommitRegenSteps = (
  plan: ReturnType<typeof planPreCommitMergeRegen>
): readonly {
  readonly args: readonly string[];
  readonly message: string;
  readonly run: boolean;
}[] => {
  const runFullBuild =
    plan.needsBuild &&
    (plan.needsArtifacts ||
      plan.needsDocs ||
      plan.needsHistory ||
      plan.needsReanchor);
  return [
    {
      args: ["install", "--frozen-lockfile"],
      message:
        "Installing updated workspace dependencies (bun install --frozen-lockfile) before merge commit...",
      run: plan.needsInstall,
    },
    {
      args: ["run", "extract", "--changed"],
      message:
        "Re-extracting merged Lion specs (bun run extract --changed) before build/docs/history...",
      run: plan.needsExtract,
    },
    {
      args: ["run", "build"],
      message:
        "Rebuilding workspace before regenerating merged docs/artifacts/history/mutation outputs...",
      run: runFullBuild,
    },
    {
      args: ["run", "packages/metrics/mutate.ts", "--reanchor", "--write"],
      message:
        "Auto-reanchoring any formatting-drift mutations before merge commit...",
      run: plan.needsReanchor,
    },
    {
      args: ["run", "docs"],
      message: "Regenerating docs before merge commit...",
      run: plan.needsDocs,
    },
    {
      args: ["run", "--cwd", "packages/site-runtime", "artifacts"],
      message: "Regenerating site artifacts before merge commit...",
      run: plan.needsArtifacts,
    },
    {
      args: ["run", "history", "write"],
      message: "Regenerating history outputs before merge commit...",
      run: plan.needsHistory,
    },
  ];
};

const runPreCommitRegenSteps = (
  plan: ReturnType<typeof planPreCommitMergeRegen>
): boolean => {
  for (const step of buildPreCommitRegenSteps(plan)) {
    if (!step.run) {
      continue;
    }
    console.log(step.message);
    if (!runChecked(REPOSITORY, "bun", step.args)) {
      return false;
    }
  }
  if (plan.needsInstall) {
    const cacheSync = syncVitestCacheWithLockfile(
      REPOSITORY,
      resolveGitDir(REPOSITORY),
      true
    );
    if (cacheSync.cleared.length > 0) {
      console.log(
        `Cleared ${cacheSync.cleared.length} stale Vitest/Vite cache(s) after dependency update.`
      );
    }
  }
  return true;
};

const collectOutputsToStage = (
  generatedTargets: ReadonlySet<string>,
  matches: (file: string) => boolean
): readonly string[] => {
  const out = new Set<string>();
  for (const file of generatedTargets) {
    if (matches(file) && existsSync(join(REPOSITORY, file))) {
      out.add(file);
    }
  }
  const dirty = [
    ...gitLines(REPOSITORY, ["diff", "--name-only"]),
    ...gitLines(REPOSITORY, ["ls-files", "--others", "--exclude-standard"]),
  ];
  for (const file of dirty) {
    if (matches(file)) {
      out.add(file);
    }
  }
  return [...out];
};

const collectExtractedTargetsToStage = (
  specTargets: ReadonlySet<string>
): readonly string[] => {
  const dirty = [
    ...gitLines(REPOSITORY, ["diff", "--name-only"]),
    ...gitLines(REPOSITORY, ["ls-files", "--others", "--exclude-standard"]),
  ];
  return dirty.filter((file) => specTargets.has(file));
};

const collectLiftedMergeClobbers = (): readonly LiftedMergeClobber[] => {
  const mergeBase = gitOut(REPOSITORY, ["merge-base", "HEAD", "MERGE_HEAD"]);
  if (mergeBase.length === 0) {
    return [];
  }
  const branchAddedSpecPaths = gitLines(REPOSITORY, [
    "diff",
    "--name-only",
    "--diff-filter=A",
    mergeBase,
    "HEAD",
    "--",
    "specs/",
  ]);
  const branchAddedSpecs: LiftedMergeClobber[] = [];
  for (const specPath of branchAddedSpecPaths) {
    if (!specPath.endsWith(".lion.json")) {
      continue;
    }
    const full = join(REPOSITORY, specPath);
    if (!existsSync(full)) {
      continue;
    }
    const targetPath = extractSpecTarget(readFileSync(full, "utf8"));
    if (targetPath !== undefined) {
      branchAddedSpecs.push({ specPath, targetPath });
    }
  }
  if (branchAddedSpecs.length === 0) {
    return [];
  }
  const mergeHeadModifiedFiles = gitLines(REPOSITORY, [
    "diff",
    "--name-only",
    mergeBase,
    "MERGE_HEAD",
  ]);
  const mergeHeadModifiedSpecs = mergeHeadModifiedFiles.filter(
    (file) => file.startsWith("specs/") && file.endsWith(".lion.json")
  );
  return detectLiftedMergeClobbers({
    branchAddedSpecs,
    mergeHeadModifiedFiles,
    mergeHeadModifiedSpecs,
  });
};

const checkPreRegenMergeGuards = (
  plan: ReturnType<typeof planPreCommitMergeRegen>,
  conflicted: readonly string[],
  generatedTargets: ReadonlySet<string>,
  allowLiftedClobberSkip: boolean
):
  | { readonly conflictKind: MergeConflictKind; readonly ok: boolean }
  | undefined => {
  if (plan.handwrittenConflicts.length > 0) {
    const checklist = formatConflictRecoveryChecklist(plan);
    console.error(
      `merge-main stopped: ${plan.handwrittenConflicts.length} handwritten conflict(s) require manual resolution:\n  ${plan.handwrittenConflicts.join("\n  ")}\nNext steps:\n  ${checklist.join("\n  ")}`
    );
    return { conflictKind: "handwritten", ok: false };
  }
  if (!allowLiftedClobberSkip && plan.needsExtract) {
    const clobberError = formatLiftedMergeClobberError(
      collectLiftedMergeClobbers()
    );
    if (clobberError !== undefined) {
      console.error(clobberError);
      return { conflictKind: "handwritten", ok: false };
    }
  }
  const conflictedGenerated = conflicted.filter((file) =>
    generatedTargets.has(file)
  );
  if (
    conflictedGenerated.length > 0 &&
    !runChecked(REPOSITORY, "git", [
      "checkout",
      "--ours",
      "--",
      ...conflictedGenerated,
    ])
  ) {
    return { conflictKind: "generated", ok: false };
  }
  return undefined;
};

const collectMergeFilesToStage = (
  plan: ReturnType<typeof planPreCommitMergeRegen>,
  specTargets: ReadonlySet<string>,
  generatedTargets: ReadonlySet<string>,
  touchesSpecManifest: boolean
): Set<string> =>
  new Set<string>([
    ...plan.generatedPathsToStage,
    ...(plan.needsExtract ? collectExtractedTargetsToStage(specTargets) : []),
    ...(touchesSpecManifest
      ? [SPEC_TARGETS_MANIFEST_FILE, ".gitattributes", "biome.jsonc"]
      : []),
    ...(plan.needsReanchor ? ["packages/metrics/src/mutations.ts"] : []),
    ...(plan.needsDocs
      ? collectOutputsToStage(generatedTargets, isDocGeneratedPath)
      : []),
    ...(plan.needsArtifacts
      ? collectOutputsToStage(generatedTargets, isArtifactGeneratedPath)
      : []),
    ...(plan.needsHistory ? HISTORY_OUTPUT_FILES : []),
  ]);

const finalizeStagedMerge = (
  allowLiftedClobberSkip = false
): {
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
  const generatedTargets = generatedPathsOf(REPOSITORY);
  const specTargets = new Set(
    buildSpecTargetManifest(REPOSITORY).entries.map((entry) => entry.target)
  );
  const plan = planPreCommitMergeRegen({
    buildPrefixes: discoverBuiltPackagePrefixes(REPOSITORY),
    changedFiles,
    conflicted,
    generatedTargets,
    sentinelPaths,
    specTargets,
  });

  const guardHalt = checkPreRegenMergeGuards(
    plan,
    conflicted,
    generatedTargets,
    allowLiftedClobberSkip
  );
  if (guardHalt !== undefined) {
    return guardHalt;
  }
  const conflictKind: MergeConflictKind =
    plan.generatedPathsToStage.length > 0 ? "generated" : "none";
  const touchesSpecManifest = touchesSpecManifestFiles([
    ...changedFiles,
    ...sentinelPaths,
    ...plan.generatedPathsToStage,
  ]);
  if (touchesSpecManifest) {
    console.log(
      "Synchronizing policy/spec-targets.json, .gitattributes, and biome.jsonc before merge regen..."
    );
    syncSpecTargetManifest(REPOSITORY, false);
  }
  if (!runPreCommitRegenSteps(plan)) {
    return { conflictKind, ok: false };
  }
  const toStage = collectMergeFilesToStage(
    plan,
    specTargets,
    generatedTargets,
    touchesSpecManifest
  );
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
  readonly continueMerge: boolean;
  readonly mainPath: string;
  readonly maxRetries: number;
  readonly waitSeconds: number;
}): "complete" | "failed" | "retry" => {
  const { attempt, branch, continueMerge, mainPath, maxRetries, waitSeconds } =
    input;
  if (attempt > 0) {
    console.log(
      `Retrying merge-main (attempt ${attempt + 1}/${maxRetries + 1}) after concurrent '${mainBranch}' update...`
    );
  }
  let conflictKind: MergeConflictKind = "none";
  if (continueMerge && attempt === 0) {
    console.log(
      `Continuing resolved merge into '${branch}' (install/build/regen/commit)...`
    );
    const finalized = finalizeStagedMerge(true);
    conflictKind = finalized.conflictKind;
    if (!finalized.ok) {
      return "failed";
    }
  } else if (!isAncestor(REPOSITORY, mainBranch, "HEAD")) {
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

const runViaMergeQueue = (branch: string): boolean => {
  const preHead = gitOut(REPOSITORY, ["rev-parse", "HEAD"]);
  console.log(
    `Delegating '${branch}' to speculative merge-queue (--via-merge-queue)...`
  );
  const mqOk = runChecked(REPOSITORY, "bun", [
    "run",
    "packages/metrics/merge-queue.ts",
    "--branches",
    branch,
    "--auto-resolve-conflicts",
  ]);
  if (!mqOk) {
    return false;
  }
  const postHead = gitOut(REPOSITORY, ["rev-parse", "HEAD"]);
  if (postHead.length > 0 && postHead !== preHead) {
    runChecked(REPOSITORY, "git", ["read-tree", "-u", "--reset", "HEAD"]);
  }
  return true;
};

const runLockedMergeLoop = (input: {
  readonly branch: string;
  readonly continueMerge: boolean;
  readonly mainPath: string;
  readonly maxRetries: number;
  readonly sharedLockPath: string;
  readonly waitSeconds: number;
}): boolean => {
  const lockWaitMs =
    input.waitSeconds > 0
      ? input.waitSeconds * 1000
      : DEFAULT_SHARED_MERGE_LOCK_WAIT_MS;
  const lock = acquireSharedMergeLockBlocking({
    holder: "merge-main",
    lockPath: input.sharedLockPath,
    waitMs: lockWaitMs,
  });
  if (!lock.acquired) {
    console.error(
      `merge-main BLOCKED: shared merge-queue lock (${input.sharedLockPath}) is held by live PID ${lock.holderPid ?? "unknown"} after waiting ${Math.round(lock.waitedMs / 1000)}s. Retry with '--wait <seconds>' or delegate via 'bun run merge-main --via-merge-queue'.`
    );
    return false;
  }
  try {
    installMergeDriver(REPOSITORY);
    for (let attempt = 0; attempt <= input.maxRetries; attempt += 1) {
      const outcome = attemptMergeAndFastForward({
        attempt,
        branch: input.branch,
        continueMerge: input.continueMerge,
        mainPath: input.mainPath,
        maxRetries: input.maxRetries,
        waitSeconds: input.waitSeconds,
      });
      if (outcome === "complete") {
        return true;
      }
      if (outcome === "failed") {
        return false;
      }
    }
    return false;
  } finally {
    lock.release();
  }
};

export const runMergeMain = (
  argv: readonly string[] = process.argv.slice(2)
): void => {
  assertWorktreeGitHealthy(REPOSITORY);
  const {
    checkOnly,
    continueMerge,
    maxRetries,
    traceUnmapped,
    viaMergeQueue,
    waitSeconds,
  } = parseMergeMainArgs(argv);
  const initial = waitForReadiness(waitSeconds, true, continueMerge);
  if (!initial.ok) {
    console.error("merge-main BLOCKED:");
    for (const blocker of initial.blockers) {
      console.error(`  - [${blocker.code}] ${blocker.detail}`);
    }
    process.exitCode = 1;
    return;
  }
  reportOrTraceUnmappedTests(checkOnly, traceUnmapped);
  const sharedLockPath = resolveSharedMergeLockPath(REPOSITORY);
  if (checkOnly) {
    const lockInfo = inspectSharedMergeLock(sharedLockPath);
    const lockNote = lockInfo.alive
      ? `, sharedLock=busy(pid=${lockInfo.pid ?? "unknown"}, holder=${lockInfo.holder ?? "merge-queue"})`
      : ", sharedLock=free";
    console.log(
      `merge-main READY: branch '${initial.branch}' (${REPOSITORY}) -> '${mainBranch}' (${initial.mainPath}), retries=${maxRetries}${continueMerge ? ", mode=continue" : ""}${viaMergeQueue ? ", mode=via-merge-queue" : ""}${lockNote}.`
    );
    return;
  }

  const ok = viaMergeQueue
    ? runViaMergeQueue(initial.branch)
    : runLockedMergeLoop({
        branch: initial.branch,
        continueMerge,
        mainPath: initial.mainPath,
        maxRetries,
        sharedLockPath,
        waitSeconds,
      });
  if (!ok) {
    process.exitCode = 1;
  }
};

if (import.meta.main) {
  runMergeMain();
}
