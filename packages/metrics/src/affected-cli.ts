/**
 * Core CLI logic for `bun run affected`, extracted into a testable module so
 * reach mapping covers it directly via `affected.test.ts` instead of falling
 * back to every test in `@lionlang/metrics`.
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
  type FailedCheckSummary,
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
import { CORE, REPOSITORY } from "./sources.ts";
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

const git = (...words: string[]) =>
  spawnSync("git", words, { cwd: REPOSITORY, encoding: "utf8" })
    .stdout.split("\n")
    .filter((line) => line !== "");

/** Maps any changed `specs/*.lion.json` file to its declared generated target `.ts` path. */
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
    } catch {
      // Ignore malformed JSON while editing; tests/extract will report it.
    }
  }
  return [...expanded];
};

/** The files changed since a commit, in the working tree, new files included. */
const changedSince = (ref: string) =>
  expandSpecTargets([
    ...new Set([
      ...git("diff", "--name-only", ref),
      ...git("ls-files", "--others", "--exclude-standard"),
    ]),
  ]);

/** A file's text at a commit, or none where it is not there. */
const shown = (ref: string, path: string): string | undefined => {
  const ran = spawnSync("git", ["show", `${ref}:${path}`], {
    cwd: REPOSITORY,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return ran.status === 0 ? ran.stdout : undefined;
};

/** A file's text in the working tree, or symlink target / none where absent. */
const onDisk = (path: string): string | undefined =>
  readWorkingTreeEntry(join(REPOSITORY, path));

/** Classifies root config edits (`package.json`, `turbo.json`, `bun.lock`) whose diff is scoped to specific packages. */
const scopedRootsOf = (
  files: readonly string[],
  packages: readonly string[],
  before: string,
  after?: string
): (readonly [string, readonly string[]])[] => {
  const out: (readonly [string, readonly string[]])[] = [];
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

/**
 * A change read by function: the named functions its hunks touch in each
 * file, and the files it changes whole. `after` is the commit it ends at,
 * or the working tree when there is none.
 */
const byFunction = (
  id: string,
  files: readonly string[],
  before: string,
  after?: string,
  packages: readonly string[] = []
): Change => {
  const functions: [string, string][] = [];
  const whole: string[] = [];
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
      functions.push(...touched.map((name): [string, string] => [file, name]));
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
  after?: string
): Change => {
  const packages = mapPackagesOf(map);
  const scopedNewFiles =
    after === undefined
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

/** The named functions a listed mutation's text is in, at HEAD. */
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

/** True when the working tree matches the staged git index with no untracked files. */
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
  const {
    buffered,
    cachedPasses,
    cmdIndex,
    extraEnv,
    folder,
    program,
    totalCommands,
    tree,
    words,
  } = input;
  const check = `${folder}: ${[program, ...words].join(" ")}`;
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
    return {
      timing: { cached: true, check, passed: true, seconds: 0 },
    };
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
  logCheck({
    check: cacheKey,
    passed,
    seconds: elapsed,
    tree,
  });
  return {
    ...(passed
      ? {}
      : { failure: { check, ...extractFailureHighlights(ran.output) } }),
    timing: { cached: false, check, passed, seconds: elapsed },
  };
};

/** Exact `affected --run` check identifier for `packages/site-runtime` docs verification. */
export const PRECOMMIT_DOCS_CHECK =
  "packages/site-runtime: sh -c bun run build-docs.ts --check";

/**
 * Returns checks already verified on the exact same staged `tree` earlier in
 * `.husky/pre-commit` (e.g. `docs --check` via `LION_DOCS_CHECKED_TREE`) so
 * `affected --run` does not execute the identical check twice.
 */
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
  tree: string
): Promise<PickedCommandResult[]> => {
  if (normal.length === 0) {
    return [];
  }
  const slotDir = resolveComputeSlotDir(
    reachMapStatus(REPOSITORY).shared?.path,
    REPOSITORY
  );
  return await withComputeSlot(slotDir, async (computeSlot) => {
    const packageCount = new Set(normal.map((t) => t.package)).size || 1;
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
    const plans = planPackageRuns(normal, {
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
        const groupResults: PickedCommandResult[] = [];
        for (const [program, ...words] of plan.commands) {
          commandCursor += 1;
          groupResults.push(
            await runPickedCommand({
              buffered,
              cachedPasses,
              cmdIndex: commandCursor,
              ...(extraEnv === undefined ? {} : { extraEnv }),
              folder: plan.folder,
              program,
              totalCommands,
              tree,
              words,
            })
          );
        }
        return groupResults;
      }
    );
    return results.flat();
  });
};

/** Runs picked packages concurrently (bounded), auto-tracing untraced vitest files into the shared map and printing slowest checks. */
const runPicked = async (tests: readonly Reached[], noCache = false) => {
  const wallStarted = performance.now();
  const tree = git("write-tree")[0] ?? "unknown";
  const cachedPasses = collectCachedPasses(tree, noCache);
  const raw = readRawMap();
  const { normal, toAutoTrace } = partitionPickedForAutoTrace(
    tests,
    new Set((raw?.tests ?? []).map((entry) => entry.test)),
    new Set(testFiles()),
    raw !== undefined && process.env.LION_AUTO_TRACE_UNTRACED !== "0"
  );
  const results = await runNormalPicked(normal, cachedPasses, tree);
  if (toAutoTrace.length > 0 && raw !== undefined) {
    results.push(runAutoTracePicked(toAutoTrace, raw));
  }
  const allTimings = results.map((r) => r.timing);
  const allFailed = results
    .map((r) => r.failure)
    .filter((f): f is FailedCheckSummary => f !== undefined);
  const totalSeconds = Math.round((performance.now() - wallStarted) / 100) / 10;
  if (allTimings.length > 0) {
    console.log(formatAffectedTimingSummary(allTimings, totalSeconds));
  }
  printFailureSummary(allFailed);
  process.exitCode = allFailed.length === 0 ? 0 : 1;
};

/** Queries affected tests via persistent on-disk LsmSpine semi-join pushdown (`--spine`). */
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
    const pickedReached: Reached[] = result.tests.map((test) => {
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

/** Detects an active 2-parent merge commit (`MERGE_HEAD` + `merge-base`). */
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

/** Builds the 3-way merge changes + `MergeSpec` for an active merge commit. */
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
    byFunctions
  );
  const headChange = changeOf(
    "merge_head",
    headFiles,
    mergeBase,
    map,
    byFunctions,
    "HEAD"
  );
  const otherChange = changeOf(
    "merge_other",
    otherFiles,
    mergeBase,
    map,
    byFunctions,
    mergeHead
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

/** Says what the changes since a commit reach, and runs it when asked. */
const now = async (
  { ask, byFunctions, byTest, checked, map }: AffectedContext,
  options: AffectedCliOptions
) => {
  const explicitAgainst = options.against;
  const ref = explicitAgainst ?? "HEAD";
  const liveMerge =
    explicitAgainst === undefined ? detectLiveMerge() : undefined;

  let picked: Picked;
  let change: Change;
  let header: string;
  if (liveMerge === undefined) {
    const files = changedSince(ref);
    change = changeOf("now", files, ref, map, byFunctions);
    if (change.files.length === 0) {
      console.log(`Nothing changed since ${ref}.`);
      return;
    }
    picked = await ask([change]);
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
    await runPicked(tests, options.noCache ?? false);
  }
};

const modeDeps = () => ({
  changeOf,
  changedSince,
  git,
  spineDir: SPINE_DIR,
});

/** Alias for `--map --unmapped` delegating to `refreshMapUntraced`. */
const refreshMapUnmapped = (options: AffectedCliOptions) =>
  refreshMapUntraced(options, SPINE_DIR);

/** Formats straggler, unmapped-test, and reach-isolation diagnostics from a raw reach map. */
export const formatReachMapHealth = (
  raw: Pick<ReachMap, "tests">,
  diskTests: readonly string[]
): string[] => {
  const lines: string[] = [];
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

/** Returns a fail-fast validation error when unknown flags or unexpected positional args were passed. */
export const validateAffectedArgs = (
  options: AffectedCliOptions
): string | undefined => {
  if ((options.unknownFlags?.length ?? 0) > 0) {
    return `Unknown flag(s) for affected: ${(options.unknownFlags ?? []).map((f) => `--${f}`).join(", ")}`;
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

/** Executes `bun run affected` with parsed CLI flags. */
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
  // Keep filterMutationsForCheckScope directly referenced for static probe traceability.
  const checked = filterMutationsForCheckScope(scopedMutations, undefined).map(
    (mutation) =>
      byFunctions
        ? { ...checkedOf(mutation), functions: mutationFunctions(mutation) }
        : checkedOf(mutation)
  );
  const context: AffectedContext = {
    ask: (changes, asMutations = false, merges = []) =>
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
