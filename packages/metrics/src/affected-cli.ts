/**
 * Core CLI logic for `bun run affected`, extracted into a testable module so reach mapping covers it directly via `affected.test.ts` instead of falling back to every test in `@lionlang/metrics`.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import {
  type Change,
  checkedOf,
  classifyMergeFiles,
  classifyScopedRootChange,
  isRuntimeRootFile,
  type MergeSpec,
  type Picked,
  packageFolder,
  pick,
  planCheckMutations,
  type Reached,
  type ReachMap,
  readWorkingTreeEntry,
} from "./affected.ts";
import {
  changedFilesForPackageScope,
  filterMutationsForCheckScope,
  sumSeconds as seconds,
  selectCheckMutations,
} from "./affected-check-scope.ts";
import {
  maybePersistSpine,
  refreshMapChanged,
  refreshMapOnly,
  refreshMapUntraced,
  runAutoTracePicked,
  runCheckMode,
  runReplayMode,
  spawnAsync,
} from "./affected-modes.ts";
import { resolveScopedNewFileConsumers } from "./affected-new-files.ts";
import {
  type AffectedCheckTiming as AffectedCheckTimingImpl,
  type AffectedCliOptions as AffectedCliOptionsImpl,
  type AffectedContext,
  canonicalCheckKey as canonicalCheckKeyImpl,
  findRuntimeFilesMissingDocs as findRuntimeFilesMissingDocsImpl,
  formatAffectedTimingSummary as formatAffectedTimingSummaryImpl,
  formatParallelProgress as formatParallelProgressImpl,
  formatReachMapStatus as formatReachMapStatusImpl,
  mapPackagesOf as mapPackagesOfImpl,
  type PackageRunPlan as PackageRunPlanImpl,
  type ParallelProgressDetails as ParallelProgressDetailsImpl,
  type PickedCommandResult,
  planPackageRuns as planPackageRunsImpl,
  printFailureSummary,
  runWithConcurrency as runWithConcurrencyImpl,
  selectAffectedConcurrency as selectAffectedConcurrencyImpl,
  selectContentionTimeoutScale as selectContentionTimeoutScaleImpl,
  selectRefreshTargets as selectRefreshTargetsImpl,
} from "./affected-planning.ts";
import {
  closurePassCacheKey,
  collectExtraClosureInputs,
  partitionPackageTestsByClosureCache,
  readClosurePassCache,
  recordClosurePassEntries,
} from "./affected-test-cache.ts";
import {
  shouldSkipVitestSpawn,
  uncachedTestCount,
} from "./affected-test-cache-kernel.ts";
import { probeReads, rulePredictions } from "./at-risk.ts";
import {
  resolveComputeSlotDir,
  selectVitestMaxWorkers as selectVitestMaxWorkersFromSlots,
  withComputeSlot,
} from "./compute-slots.ts";
import { hunksOf, touchedBy } from "./functions.ts";
import { assertWorktreeGitHealthy } from "./git-env.ts";
import { load } from "./lion.ts";
import type { Mutation } from "./mutation.ts";
import { MUTATIONS } from "./mutations.ts";
import {
  findReachIsolationViolations,
  findTestStragglers,
  findUnmappedDiskTests,
  mapReach,
  partitionPickedForAutoTrace,
  reachMapStatus,
  readMap,
  readRawMap,
  testFiles,
} from "./reach.ts";
import { CORE, gitLines as git, REPOSITORY } from "./sources.ts";
import {
  isSpilledIndexFresh,
  loadSpilledReachIndex,
  querySpilledAffected,
  saveSpilledReachIndex,
} from "./spine-reach.ts";
import { logCheck, readPassedChecksForTree } from "./telemetry.ts";
import { extractFailureHighlights as extractFailureHighlightsImpl } from "./vitest-failures.ts";

export type AffectedCliOptions = AffectedCliOptionsImpl;

export type PackageRunPlan = PackageRunPlanImpl;

export type ParallelProgressDetails = ParallelProgressDetailsImpl;

export type AffectedCheckTiming = AffectedCheckTimingImpl;

export const selectRefreshTargets = selectRefreshTargetsImpl;

export const formatReachMapStatus = formatReachMapStatusImpl;

export const mapPackagesOf = mapPackagesOfImpl;

export const planPackageRuns = planPackageRunsImpl;

export const runWithConcurrency = runWithConcurrencyImpl;

export const extractFailureHighlights = extractFailureHighlightsImpl;

export const findRuntimeFilesMissingDocs = findRuntimeFilesMissingDocsImpl;

export const selectAffectedConcurrency = selectAffectedConcurrencyImpl;

export const selectVitestMaxWorkers = selectVitestMaxWorkersFromSlots;

export const selectContentionTimeoutScale = selectContentionTimeoutScaleImpl;

export const formatParallelProgress = formatParallelProgressImpl;

export const formatAffectedTimingSummary = formatAffectedTimingSummaryImpl;

export const canonicalCheckKey = canonicalCheckKeyImpl;

const SPINE_DIR = join(REPOSITORY, "out/reach/spine");

export const PRECOMMIT_DOCS_CHECK =
  "packages/site-runtime: sh -c bun run build-docs.ts --check";

export const expandSpecTargets = (files: readonly string[]): string[] => {
  const expanded = new Set(files);
  for (const file of files) {
    if (!(file.startsWith("specs/") && file.endsWith(".lion.json"))) {
      continue;
    }
    const full = join(REPOSITORY, file);
    if (!existsSync(full)) {
      continue;
    }
    try {
      const parsed = JSON.parse(readFileSync(full, "utf8")) as {
        readonly target?: unknown;
      };
      if (typeof parsed.target === "string" && parsed.target.length > 0) {
        expanded.add(parsed.target);
      }
    } catch (_err) {}
  }
  return [...expanded];
};

const changedSince = (ref: string) =>
  expandSpecTargets([
    ...new Set([
      ...git("diff", "--name-only", ref),
      ...git("ls-files", "--others", "--exclude-standard"),
    ]),
  ]);

const shown = (ref: string, path: string): string | undefined => {
  const ran = spawnSync("git", ["show", `${ref}:${path}`], {
    cwd: REPOSITORY,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return ran.status === 0 ? ran.stdout : undefined;
};

const onDisk = (path: string): string | undefined =>
  readWorkingTreeEntry(join(REPOSITORY, path));

const scopedRootsOf = (
  files: readonly string[],
  packages: readonly string[],
  before: string,
  after?: string
): (readonly [string, readonly string[]])[] => {
  const out = [] as (readonly [string, readonly string[]])[];
  for (const file of files) {
    if (
      file !== "package.json" &&
      file !== "turbo.json" &&
      file !== "bun.lock"
    ) {
      continue;
    }
    const result = classifyScopedRootChange(
      file,
      shown(before, file),
      after === undefined ? onDisk(file) : shown(after, file),
      packages
    );
    if (result.scoped) {
      out.push([file, result.packages]);
    }
  }
  return out;
};

const byFunction = (
  id: string,
  files: readonly string[],
  before: string,
  after?: string,
  packages: readonly string[] = []
): Change => {
  const functions = [] as [string, string][];
  const whole = [] as string[];
  for (const file of files) {
    const diff = spawnSync(
      "git",
      [
        "diff",
        "-U0",
        before,
        ...(after === undefined ? [] : [after]),
        "--",
        file,
      ],
      { cwd: REPOSITORY, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
    ).stdout;
    const touched = touchedBy(
      file,
      shown(before, file),
      after === undefined ? onDisk(file) : shown(after, file),
      hunksOf(diff)
    );
    if (touched === "whole") {
      whole.push(file);
    } else {
      functions.push(
        ...touched.map((name) => [file, name] as [string, string])
      );
    }
  }
  const scopedRoot = scopedRootsOf(files, packages, before, after);
  return {
    files,
    functions,
    id,
    ...(scopedRoot.length === 0 ? {} : { scopedRoot }),
    whole,
  };
};

const changeOf = (
  id: string,
  files: readonly string[],
  before: string,
  map: ReachMap,
  useFunctions: boolean,
  after?: string,
  resolveNewFilesOnDisk?: boolean
): Change => {
  const packages = mapPackagesOf(map);
  const scopedNewFiles =
    (resolveNewFilesOnDisk ?? after === undefined)
      ? resolveScopedNewFileConsumers(REPOSITORY, files, map)
      : [];
  const newFileField = scopedNewFiles.length === 0 ? {} : { scopedNewFiles };
  if (useFunctions) {
    return {
      ...byFunction(id, files, before, after, packages),
      ...newFileField,
    };
  }
  const scopedRoot = scopedRootsOf(files, packages, before, after);
  return {
    files,
    id,
    ...newFileField,
    ...(scopedRoot.length === 0 ? {} : { scopedRoot }),
  };
};

const mutationFunctions = (mutation: Mutation): readonly string[] | "whole" => {
  const text = shown("HEAD", mutation.file);
  const at = text?.indexOf(mutation.find) ?? -1;
  if (text === undefined || at === -1) {
    return "whole";
  }
  const start = text.slice(0, at).split("\n").length;
  const count = mutation.find.split("\n").length;
  return touchedBy(mutation.file, text, text, [
    { after: [start, count], before: [start, count] },
  ]);
};

const defaultAffectedConcurrency = (): number =>
  selectAffectedConcurrency(
    cpus().length,
    loadavg()[0] ?? 0,
    process.env.LION_AFFECTED_CONCURRENCY
  );

const isCleanAgainstIndex = (): boolean =>
  git("diff", "--name-only").length === 0 &&
  git("ls-files", "--others", "--exclude-standard").length === 0;

const runPickedCommand = async (input: {
  readonly buffered: boolean;
  readonly cachedPasses: ReadonlySet<string>;
  readonly cmdIndex: number;
  readonly extraEnv?: Readonly<Record<string, string>>;
  readonly folder: string;
  readonly program: string;
  readonly totalCommands: number;
  readonly tree: string;
  readonly words: readonly string[];
}): Promise<PickedCommandResult> => {
  const __d0 = input;
  const buffered = __d0.buffered;
  const cachedPasses = __d0.cachedPasses;
  const cmdIndex = __d0.cmdIndex;
  const extraEnv = __d0.extraEnv;
  const folder = __d0.folder;
  const program = __d0.program;
  const totalCommands = __d0.totalCommands;
  const tree = __d0.tree;
  const words = __d0.words;
  const check = `${folder}: ${([program, ...words]).join(" ")}`;
  const cacheKey = canonicalCheckKey(folder, program, words);
  if (cachedPasses.has(cacheKey) || cachedPasses.has(check)) {
    console.log(
      buffered
        ? formatParallelProgress("cached", {
            check,
            index: cmdIndex,
            total: totalCommands,
            tree,
          })
        : `CACHED (${tree.slice(0, 7)}): ${check}`
    );
    return { timing: { cached: true, check, passed: true, seconds: 0 } };
  }
  if (buffered) {
    console.log(
      formatParallelProgress("start", {
        check,
        index: cmdIndex,
        total: totalCommands,
      })
    );
  }
  const started = performance.now();
  const ran = await spawnAsync(
    program,
    words,
    join(REPOSITORY, folder),
    buffered,
    extraEnv
  );
  const elapsed = Math.round((performance.now() - started) / 100) / 10;
  const passed = ran.status === 0;
  if (buffered) {
    console.log(
      formatParallelProgress("done", {
        check,
        index: cmdIndex,
        passed,
        seconds: elapsed,
        total: totalCommands,
      })
    );
    if (ran.output.length > 0) {
      process.stdout.write(`\n--- ${check} ---\n${ran.output}`);
    }
  }
  logCheck({ check: cacheKey, passed, seconds: elapsed, tree });
  return {
    ...(passed
      ? {}
      : { failure: { check, ...extractFailureHighlights(ran.output) } }),
    timing: { cached: false, check, passed, seconds: elapsed },
  };
};

export const preVerifiedChecksForTree = (
  tree: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): ReadonlySet<string> => {
  const passed = new Set<string>();
  if (
    tree.length > 0 &&
    tree !== "unknown" &&
    env.LION_DOCS_CHECKED_TREE === tree
  ) {
    passed.add(PRECOMMIT_DOCS_CHECK);
  }
  return passed;
};

const collectCachedPasses = (tree: string, noCache: boolean): Set<string> => {
  const cachedPasses = new Set<string>();
  if (noCache || tree === "unknown") {
    return cachedPasses;
  }
  if (isCleanAgainstIndex()) {
    for (const check of readPassedChecksForTree(tree)) {
      cachedPasses.add(check);
    }
  }
  for (const check of preVerifiedChecksForTree(tree)) {
    cachedPasses.add(check);
  }
  return cachedPasses;
};

const runNormalPicked = async (
  normal: readonly Reached[],
  cachedPasses: ReadonlySet<string>,
  tree: string,
  noCache = false,
  extraInputsByTest?: ReadonlyMap<string, readonly string[]>
): Promise<PickedCommandResult[]> => {
  if (normal.length === 0) {
    return [];
  }
  const closureDisabled = noCache || process.env.LION_AFFECTED_NO_CACHE === "1";
  const closureCachedKeys = closureDisabled
    ? new Set<string>()
    : readClosurePassCache(REPOSITORY);
  const hashMemo = new Map<string, string>();
  const partition = partitionPackageTestsByClosureCache(
    REPOSITORY,
    normal,
    closureCachedKeys,
    hashMemo,
    closureDisabled,
    extraInputsByTest
  );
  const closureCachedResults = [] as PickedCommandResult[];
  if (partition.cached.length > 0) {
    const cachedByPkg = new Map<string, number>();
    for (const item of partition.cached) {
      cachedByPkg.set(item.package, (cachedByPkg.get(item.package) ?? 0) + 1);
    }
    for (const pkg of [...cachedByPkg.keys()].sort()) {
      const count = cachedByPkg.get(pkg) ?? 0;
      closureCachedResults.push({
        timing: {
          cached: true,
          check: `${pkg}: ${count} test file(s) (closure cache)`,
          passed: true,
          seconds: 0,
        },
      });
    }
    const vitestTotal = normal.filter((t) => !t.test.includes(": ")).length;
    const remainingVitest = uncachedTestCount(
      vitestTotal,
      partition.cached.length
    );
    console.log(
      `Closure cache: ${partition.cached.length} of ${vitestTotal} Vitest test file(s) unchanged and already verified (${remainingVitest} remaining).`
    );
  }
  if (shouldSkipVitestSpawn(normal.length, partition.cached.length)) {
    return closureCachedResults;
  }
  const uncachedTests = partition.uncached;
  const slotDir = resolveComputeSlotDir(
    reachMapStatus(REPOSITORY).shared?.path,
    REPOSITORY
  );
  const ranResults = await withComputeSlot(slotDir, async (computeSlot) => {
    const packageCount = new Set(uncachedTests.map((t) => t.package)).size || 1;
    const concurrency = Math.min(defaultAffectedConcurrency(), packageCount);
    const maxWorkers = selectVitestMaxWorkers(
      cpus().length,
      concurrency,
      process.env.LION_VITEST_MAX_WORKERS,
      loadavg()[0] ?? 0,
      Math.max(1, computeSlot.activeSlots)
    );
    const timeoutScale = selectContentionTimeoutScale(
      concurrency,
      process.env.LION_TRACE_TIMEOUT_SCALE
    );
    const extraEnv =
      timeoutScale === undefined
        ? undefined
        : { LION_TRACE_TIMEOUT_SCALE: timeoutScale };
    const plans = planPackageRuns(uncachedTests, {
      fileExists: (rel) => existsSync(join(REPOSITORY, rel)),
      ...(maxWorkers === undefined ? {} : { maxWorkers }),
    });
    const totalCommands = plans.reduce(
      (sum, plan) => sum + plan.commands.length,
      0
    );
    const buffered = concurrency > 1;
    if (buffered) {
      const workerNote =
        maxWorkers === undefined ? "" : ` (--maxWorkers=${maxWorkers})`;
      console.log(
        `Running ${plans.length} affected packages (${totalCommands} commands) with concurrency ${concurrency}${workerNote}...`
      );
    }
    let commandCursor = 0;
    const results = await runWithConcurrency(
      plans,
      concurrency,
      async (plan) => {
        const groupResults = [] as PickedCommandResult[];
        for (const __item1 of plan.commands) {
          const program = __item1[0];
          const words = __item1.slice(1);
          commandCursor += 1;
          const cmdResult = await runPickedCommand({
            buffered,
            cachedPasses,
            cmdIndex: commandCursor,
            ...(extraEnv === undefined ? {} : { extraEnv }),
            folder: plan.folder,
            program,
            totalCommands,
            tree,
            words,
          });
          groupResults.push(cmdResult);
          if (
            cmdResult.timing.passed &&
            !closureDisabled &&
            program === "bunx" &&
            words[0] === "vitest"
          ) {
            const passedKeys = [] as string[];
            for (const t of uncachedTests) {
              if (t.package === plan.folder && !t.test.includes(": ")) {
                const digest = partition.digestsByTest.get(t.test);
                if (digest !== undefined) {
                  passedKeys.push(closurePassCacheKey(t.test, digest));
                }
              }
            }
            recordClosurePassEntries(REPOSITORY, passedKeys);
          }
        }
        return groupResults;
      }
    );
    return results.flat();
  });
  return [...closureCachedResults, ...ranResults];
};

const runPicked = async (
  tests: readonly Reached[],
  noCache = false,
  extraInputsByTest?: ReadonlyMap<string, readonly string[]>
) => {
  const wallStarted = performance.now();
  const tree = git("write-tree")[0] ?? "unknown";
  const cachedPasses = collectCachedPasses(tree, noCache);
  const raw = readRawMap();
  const __d2 = partitionPickedForAutoTrace(
    tests,
    new Set((raw?.tests ?? []).map((entry) => entry.test)),
    new Set(testFiles()),
    raw !== undefined && process.env.LION_AUTO_TRACE_UNTRACED !== "0"
  );
  const normal = __d2.normal;
  const toAutoTrace = __d2.toAutoTrace;
  const results = await runNormalPicked(
    normal,
    cachedPasses,
    tree,
    noCache,
    extraInputsByTest
  );
  if (toAutoTrace.length > 0 && raw !== undefined) {
    results.push(runAutoTracePicked(toAutoTrace, raw));
  }
  const allTimings = results.map((r) => r.timing);
  const allFailed = results
    .map((r) => r.failure)
    .filter((f) => f !== undefined);
  const totalSeconds = Math.round((performance.now() - wallStarted) / 100) / 10;
  if (allTimings.length > 0) {
    console.log(formatAffectedTimingSummary(allTimings, totalSeconds));
  }
  printFailureSummary(allFailed);
  process.exitCode = allFailed.length === 0 ? 0 : 1;
};

const nowSpine = async (options: AffectedCliOptions) => {
  const ref = options.against ?? "HEAD";
  const files = changedSince(ref);
  if (files.length === 0) {
    console.log(`Nothing changed since ${ref}.`);
    return;
  }
  const rawMap = readRawMap();
  let index = await Effect.runPromise(loadSpilledReachIndex(SPINE_DIR));
  if (rawMap !== undefined && !isSpilledIndexFresh(index, rawMap)) {
    index = await Effect.runPromise(saveSpilledReachIndex(rawMap, SPINE_DIR));
  } else if (index === undefined) {
    console.error(
      "There is no reach map or spine index. Make one with: bun run affected --map"
    );
    process.exitCode = 1;
    return;
  }
  const hasFunctions = index.spilledRelations.includes("reached_fn");
  const change = hasFunctions
    ? byFunction("now", files, ref)
    : { files, id: "now" };
  const result = await Effect.runPromise(
    querySpilledAffected(index, {
      files: change.whole ?? change.files,
      ...(change.functions === undefined
        ? {}
        : { functions: change.functions }),
    })
  );
  const metaMap = new Map((index.testsMeta ?? []).map((t) => [t.test, t]));
  const totalCount = index.testsMeta?.length ?? result.tests.length;
  const totalSeconds = (index.testsMeta ?? []).reduce(
    (sum, t) => sum + t.seconds,
    0
  );
  const pickedSeconds = result.tests.reduce(
    (sum, t) => sum + (metaMap.get(t)?.seconds ?? 0),
    0
  );
  console.log(
    `${files.length} files changed since ${ref}. On-disk LsmSpine semi-join pushdown (hydratedSpines: ${result.hydratedSpines}, spilled: ${index.spilledRelations.join(", ")}) reached ${result.tests.length} of ${totalCount} test files, ${Math.round(pickedSeconds)} of ${Math.round(totalSeconds)} s.`
  );
  for (const test of result.tests) {
    console.log(`  ${test}`);
  }
  if (options.run) {
    const pickedReached = result.tests.map((test) => {
      const m = metaMap.get(test);
      return {
        package: m?.package ?? packageFolder(test),
        packages: [],
        reaches: [],
        repository: false,
        seconds: m?.seconds ?? 0,
        test,
      };
    });
    await runPicked(pickedReached, options.noCache ?? false);
  }
};

const detectLiveMerge = ():
  | { readonly mergeBase: string; readonly mergeHead: string }
  | undefined => {
  const headCheck = spawnSync(
    "git",
    ["rev-parse", "--verify", "-q", "MERGE_HEAD"],
    { cwd: REPOSITORY, encoding: "utf8" }
  );
  if (headCheck.status !== 0) {
    return undefined;
  }
  const mergeHead = headCheck.stdout.trim();
  const baseCheck = spawnSync("git", ["merge-base", "HEAD", mergeHead], {
    cwd: REPOSITORY,
    encoding: "utf8",
  });
  const mergeBase = baseCheck.status === 0 ? baseCheck.stdout.trim() : "";
  return mergeHead && mergeBase ? { mergeBase, mergeHead } : undefined;
};

const readLiveMergeSets = (mergeBase: string, mergeHead: string) =>
  classifyMergeFiles({
    headToWt: git("diff", "--name-only", "HEAD"),
    mergeBaseToHead: git("diff", "--name-only", mergeBase, "HEAD"),
    mergeBaseToMergeHead: git("diff", "--name-only", mergeBase, mergeHead),
    mergeHeadToWt: git("diff", "--name-only", mergeHead),
    untracked: git("ls-files", "--others", "--exclude-standard"),
  });

const buildMergeChanges = (
  map: ReachMap,
  byFunctions: boolean,
  mergeBase: string,
  mergeHead: string
): {
  readonly changes: readonly Change[];
  readonly conflictChange: Change;
  readonly counts: {
    readonly conflict: number;
    readonly head: number;
    readonly other: number;
  };
  readonly spec: MergeSpec;
} => {
  const sets = readLiveMergeSets(mergeBase, mergeHead);
  const conflictFiles = expandSpecTargets(sets.conflict);
  const headFiles = expandSpecTargets(sets.head);
  const otherFiles = expandSpecTargets(sets.other);
  const conflictChange = changeOf(
    "merge_conflict",
    conflictFiles,
    "HEAD",
    map,
    byFunctions,
    undefined,
    true
  );
  const headChange = changeOf(
    "merge_head",
    headFiles,
    mergeBase,
    map,
    byFunctions,
    "HEAD",
    true
  );
  const otherChange = changeOf(
    "merge_other",
    otherFiles,
    mergeBase,
    map,
    byFunctions,
    mergeHead,
    true
  );
  return {
    changes: [conflictChange, headChange, otherChange],
    conflictChange,
    counts: {
      conflict: conflictFiles.length,
      head: headFiles.length,
      other: otherFiles.length,
    },
    spec: {
      conflict: "merge_conflict",
      head: "merge_head",
      id: "now",
      other: "merge_other",
    },
  };
};

const now = async (__p0: AffectedContext, options: AffectedCliOptions) => {
  const ask = __p0.ask;
  const byFunctions = __p0.byFunctions;
  const byTest = __p0.byTest;
  const checked = __p0.checked;
  const map = __p0.map;
  const explicitAgainst = options.against;
  const ref = explicitAgainst ?? "HEAD";
  const liveMerge =
    explicitAgainst === undefined ? detectLiveMerge() : undefined;
  let picked: Picked;
  let change: Change;
  let header: string;
  let scopedNewFiles = [] as (readonly [string, readonly string[]])[];
  if (liveMerge === undefined) {
    const files = changedSince(ref);
    change = changeOf("now", files, ref, map, byFunctions);
    if (change.files.length === 0) {
      console.log(`Nothing changed since ${ref}.`);
      return;
    }
    picked = await ask([change]);
    scopedNewFiles = [...(change.scopedNewFiles ?? [])];
    header = `${change.files.length} files changed since ${ref}.`;
  } else {
    const merge = buildMergeChanges(
      map,
      byFunctions,
      liveMerge.mergeBase,
      liveMerge.mergeHead
    );
    change = merge.conflictChange;
    picked = await ask(merge.changes, false, [merge.spec]);
    scopedNewFiles = merge.changes.flatMap((c) => [
      ...(c.scopedNewFiles ?? []),
    ]);
    header = `Merge commit (HEAD + ${liveMerge.mergeHead.slice(0, 7)}): ${merge.counts.conflict} conflict/edited, ${merge.counts.head} HEAD-branch, ${merge.counts.other} MERGE_HEAD-branch files.`;
  }
  const tests = (picked.tests.now ?? []).flatMap((t) => byTest.get(t) ?? []);
  console.log(
    `${header} They reach ${tests.length} of ${map.tests.length} test files and checks, ${Math.round(seconds(tests))} of ${Math.round(seconds(map.tests))} s, and ${(picked.mutations.now ?? []).length} of ${checked.length} mutations.`
  );
  const risked = picked.atRisk.now ?? [];
  console.log(
    risked.length === 0
      ? "They put no rule of the project record at risk."
      : `They put ${risked.length} rules of the project record at risk, whose probes read what they changed: ${risked.join(", ")}.`
  );
  const packages = new Set(map.tests.map((t) => t.package));
  const scopedByFile = new Map(change.scopedRoot ?? []);
  const reachOf = (file: string) => {
    if ([...packages].some((p) => file.startsWith(`${p}/`))) {
      return "its package's tests run";
    }
    const scopedPackages = scopedByFile.get(file);
    if (scopedPackages !== undefined) {
      return scopedPackages.length === 0
        ? "only the tests that run git reach it"
        : `scoped tests in ${scopedPackages.join(", ")} run`;
    }
    return isRuntimeRootFile(file)
      ? "every test runs"
      : "only the tests that run git reach it";
  };
  for (const file of picked.unmapped.now ?? []) {
    console.log(`  no test reached ${file}, so ${reachOf(file)}`);
  }
  for (const test of tests) {
    console.log(`  ${test.test}`);
  }
  if (options.run) {
    const extraInputs = collectExtraClosureInputs(
      tests,
      picked.unmapped.now ?? [],
      scopedNewFiles
    );
    await runPicked(tests, options.noCache ?? false, extraInputs);
  }
};

const modeDeps = () => ({ changeOf, changedSince, git, spineDir: SPINE_DIR });

const refreshMapUnmapped = (options: AffectedCliOptions) =>
  refreshMapUntraced(options, SPINE_DIR);

export const formatReachMapHealth = (
  raw: Pick<ReachMap, "tests">,
  diskTests: readonly string[]
): string[] => {
  const lines = [] as string[];
  const unmapped = findUnmappedDiskTests(raw, diskTests);
  const stragglers = findTestStragglers(raw);
  const isolation = findReachIsolationViolations(raw);
  if (unmapped.length === 0) {
    lines.push("Unmapped disk tests: 0");
  } else {
    lines.push(
      `Unmapped disk tests (${unmapped.length}, currently run as repository=true on every commit):`
    );
    for (const test of unmapped) {
      lines.push(`  - ${test}`);
    }
    lines.push(
      `  fix: bun run affected --map --unmapped (or: bun run affected --map --only ${unmapped.join(",")})`
    );
  }
  if (stragglers.length === 0) {
    lines.push("Test stragglers: 0");
  } else {
    lines.push(`Test stragglers (${stragglers.length}):`);
    for (const item of stragglers) {
      const pct = Math.round(item.share * 100);
      lines.push(
        `  - ${item.test}: ${Math.round(item.seconds)}s (${pct}% of ${item.package}, ${item.reasons.join("+")})`
      );
    }
  }
  if (isolation.length > 0) {
    lines.push(`Reach isolation violations (${isolation.length}):`);
    for (const v of isolation) {
      lines.push(`  - ${v.test} -> ${v.reached}`);
    }
  }
  return lines;
};

const handleStatusOrStragglers = (options: AffectedCliOptions): void => {
  const status = reachMapStatus();
  if (options.status) {
    for (const line of formatReachMapStatus(status)) {
      console.log(line);
    }
  }
  const raw = readRawMap();
  if (raw !== undefined) {
    for (const line of formatReachMapHealth(raw, testFiles())) {
      console.log(line);
    }
  } else if (options.stragglers) {
    console.error(
      "There is no reach map. Make one with: bun run affected --map"
    );
    process.exitCode = 1;
    return;
  }
  if (status.active === "none") {
    process.exitCode = 1;
  }
};

export const validateAffectedArgs = (
  options: AffectedCliOptions
): string | undefined => {
  if ((options.unknownFlags?.length ?? 0) > 0) {
    return `Unknown flag(s) for affected: ${((options.unknownFlags ?? []).map((f) => `--${f}`)).join(", ")}`;
  }
  if ((options.unexpectedArgs?.length ?? 0) > 0) {
    return `Unexpected positional argument(s) for affected: ${(options.unexpectedArgs ?? []).join(", ")} (pass test targets after --only)`;
  }
  return undefined;
};

const resolveScopedMutations = (
  options: AffectedCliOptions
): readonly Mutation[] => {
  if (options.check && options.changedPackages) {
    const scopedFiles = changedFilesForPackageScope(options.against, {
      changedSince,
      classifyLiveMerge: readLiveMergeSets,
      detectLiveMerge,
      expandSpecTargets,
      mergeBaseMain: () => git("merge-base", "main", "HEAD")[0] || "HEAD",
    });
    return planCheckMutations(MUTATIONS, new Map(), scopedFiles).active;
  }
  return selectCheckMutations(options, MUTATIONS, () =>
    changedSince(options.against ?? "HEAD")
  );
};

export const runAffectedCli = async (
  options: AffectedCliOptions
): Promise<void> => {
  assertWorktreeGitHealthy(REPOSITORY);
  const argError = validateAffectedArgs(options);
  if (argError !== undefined) {
    console.error(argError);
    process.exitCode = 1;
    return;
  }
  if (options.status || options.stragglers) {
    handleStatusOrStragglers(options);
    return;
  }
  if (options.map) {
    if (options.unmapped) {
      await refreshMapUnmapped(options);
      return;
    }
    if (options.only !== undefined) {
      await refreshMapOnly(options, options.only, SPINE_DIR);
      return;
    }
    if (options.untraced) {
      await refreshMapUntraced(options, SPINE_DIR);
      return;
    }
    if (options.changed) {
      await refreshMapChanged(options, modeDeps());
      return;
    }
    const map = mapReach(REPOSITORY, console.log, { resume: options.resume });
    if ("refused" in map) {
      console.error(`\n${map.refused}`);
      process.exitCode = 1;
      return;
    }
    const spineNote = await maybePersistSpine(map, options.spine, SPINE_DIR);
    console.log(
      `\nMapped ${map.tests.length} test files and checks at ${map.commit.slice(0, 7)}: ${Math.round(seconds(map.tests))} s in all (${spineNote}).`
    );
    return;
  }
  if (options.spine) {
    await nowSpine(options);
    return;
  }
  const map = readMap();
  if (map === undefined) {
    console.error(
      "There is no reach map. Make one with: bun run affected --map"
    );
    process.exitCode = 1;
    return;
  }
  const byFunctions = map.tests.some((t) => t.functions !== undefined);
  const lion = await Effect.runPromise(load(join(REPOSITORY, CORE)));
  const scopedMutations = resolveScopedMutations(options);
  const checked = filterMutationsForCheckScope(scopedMutations, undefined).map(
    (mutation) =>
      byFunctions
        ? { ...checkedOf(mutation), functions: mutationFunctions(mutation) }
        : checkedOf(mutation)
  );
  const context = {
    ask: (
      changes: readonly Change[],
      asMutations = false,
      merges: readonly MergeSpec[] = []
    ) =>
      Effect.runPromise(
        pick(
          lion,
          map,
          changes,
          checked,
          asMutations ? checked : [],
          {
            predicts: rulePredictions(REPOSITORY),
            reads: probeReads(REPOSITORY),
          },
          merges
        )
      ),
    byFunctions,
    byTest: new Map(map.tests.map((t) => [t.test, t])),
    checked,
    map,
  };
  if (options.check) {
    await runCheckMode(context, scopedMutations);
  } else if (options.replay === undefined) {
    await now(context, options);
  } else {
    await runReplayMode(context, options.replay, modeDeps());
  }
};
