/**
 * Builds the reach map: runs each package's tests once with
 * `reach-trace.ts` as a setup file, and writes what every test file reached,
 * with how long it took, to `out/reach/map.json`. The commands a package's
 * test script runs besides vitest, such as the record's check, read the
 * whole repository, so each is a check that every change reaches.
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { Reached, ReachMap } from "./affected.ts";
import { plainName } from "./functions.ts";
import { gitEnvForCwd } from "./git-env.ts";
import {
  findReachIsolationViolations as findReachIsolationViolationsImpl,
  findTestStragglers as findTestStragglersImpl,
  findUnmappedDiskTests as findUnmappedDiskTestsImpl,
  type ReachIsolationViolation,
  type StragglerBudget,
  type TestStraggler,
} from "./reach-health.ts";
import {
  mergeOrderForMaps,
  shouldPreserveReachEntry,
  shouldPruneOnRefresh,
} from "./reach-map-merge-kernel.ts";
import {
  findUntracedTests as findUntracedTestsImpl,
  knownFilesForMap as knownFilesForMapImpl,
  type MapFileStat,
  parseOnlyTargets as parseOnlyTargetsImpl,
  partitionPickedForAutoTrace as partitionPickedForAutoTraceImpl,
  selectNewestMapPath as selectNewestMapPathImpl,
  sortReachedEntries,
  unionReachMaps as unionReachMapsImpl,
} from "./reach-map-ops.ts";
import {
  type PackageCheckpoint,
  type PackageTestSpec,
  partitionPackageTasks as partitionPackageTasksImpl,
  reachedOfWithHelpers,
  repositoryPath as repositoryPathImpl,
  selectPackagesToTrace as selectPackagesToTraceImpl,
  sourceOf as sourceOfImpl,
  type Traced,
  testScript as testScriptImpl,
  touchesRepositoryWithCanonical,
} from "./reach-targeting.ts";

export type {
  CommandInvocation,
  PackageCheckpoint,
  PackageTestSpec,
  Traced,
} from "./reach-targeting.ts";

import { REPOSITORY } from "./sources.ts";
import {
  loadScaledTimeout as loadScaledTimeoutImpl,
  scaledTestTimeout as scaledTestTimeoutImpl,
  scaleTestTimeout as scaleTestTimeoutImpl,
  traceTimeoutScale as traceTimeoutScaleImpl,
} from "./timeout.ts";
import {
  extractVitestJsonFailures,
  formatCommandFailureTail,
  formatVitestFailureReport,
} from "./vitest-failures.ts";

/** Where the map and the traces it is built from are kept. */
export const REACH = join(REPOSITORY, "out/reach");
/** The map `bun run affected` reads. */
export const MAP = join(REACH, "map.json");
const TRACER = join(import.meta.dirname, "reach-trace.ts");

/** Git common directory of `root`, when `root` is inside a git repository/worktree. */
export const gitCommonDir = (root: string = REPOSITORY): string | undefined => {
  const res = spawnSync("git", ["rev-parse", "--git-common-dir"], {
    cwd: root,
    encoding: "utf8",
    env: gitEnvForCwd(root),
  });
  const commonDir = res.status === 0 ? res.stdout.trim() : "";
  return commonDir.length > 0 ? resolve(root, commonDir) : undefined;
};

/** Shared cross-worktree reach map stored in git's common dir when available. */
export const sharedReachMapPath = (
  root: string = REPOSITORY
): string | undefined => {
  const common = gitCommonDir(root);
  return common === undefined ? undefined : join(common, "lion-reach-map.json");
};

const canonicalPath = (target: string): string => {
  const resolved = resolve(target);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
};

/**
 * Reports whether a traced test ran `git` against the repository (`root` or
 * its git common directory). Pure targeting logic lives in `./reach-targeting.ts`
 * (generated from `specs/metrics/reach-targeting.lion.json`).
 */
export const touchesRepository = (
  root: string,
  traced: Pick<Traced, "commands" | "invocations">,
  commonDir?: string
): boolean =>
  touchesRepositoryWithCanonical(root, traced, canonicalPath, commonDir);

/** A location as a path of the repository, or undefined when outside it, in `node_modules`, or under `out/`. */
export const repositoryPath = repositoryPathImpl;

/** A file a test ran, as the source it was built from or its whole package. */
export const sourceOf = sourceOfImpl;

/** One test file's record in the map, from what the tracer wrote. */
export const reachedOf = (
  root: string,
  folder: string,
  traced: Traced,
  seconds: number,
  exists: (path: string) => boolean,
  commonDir?: string
): Reached => ({
  ...reachedOfWithHelpers(
    root,
    folder,
    traced,
    seconds,
    exists,
    TRACER,
    plainName,
    canonicalPath,
    commonDir
  ),
  repository: touchesRepository(root, traced, commonDir),
});

/** The parts of a package's test script: whether it runs vitest, and its other commands. */
export const testScript = testScriptImpl;

/** Timeout multiplier applied to vitest runs while V8 coverage tracing is active. */
export const TRACE_TIMEOUT_SCALE = 4;

/** Minimum vitest timeout (ms) while V8 coverage tracing is active. */
export const MIN_TRACE_TEST_TIMEOUT_MS = 360_000;

/** Computes the vitest timeout under V8 coverage tracing without weakening normal runs. */
export const scaledTraceTimeout = (
  baseTimeoutMs: number,
  scale: number = TRACE_TIMEOUT_SCALE
): number => {
  const safeBase = Number.isFinite(baseTimeoutMs)
    ? Math.max(0, baseTimeoutMs)
    : 0;
  const safeScale = Number.isFinite(scale) ? Math.max(1, scale) : 1;
  return Math.max(Math.round(safeBase * safeScale), MIN_TRACE_TEST_TIMEOUT_MS);
};

/** Re-exported from `./timeout.ts` for backwards compatibility. */
export const traceTimeoutScale = traceTimeoutScaleImpl;

/** Re-exported from `./timeout.ts` for backwards compatibility. */
export const scaledTestTimeout = scaledTestTimeoutImpl;

/** Re-exported from `./timeout.ts` for backwards compatibility. */
export const scaleTestTimeout = scaleTestTimeoutImpl;

/** A vitest config that is the package's own with the tracer and scaled timeouts added. */
export const wrapperConfig = (
  packageRoot: string,
  scale: number = TRACE_TIMEOUT_SCALE
) => {
  const own = join(packageRoot, "vitest.config.ts");
  const base = existsSync(own)
    ? `import base from ${JSON.stringify(own)};`
    : "const base = {};";
  const safeScale = Math.max(1, scale);
  return [
    'import { mergeConfig } from "vitest/config";',
    base,
    "const baseTest = (base as { test?: { hookTimeout?: number; testTimeout?: number } }).test ?? {};",
    `const scaled = (ms: number) => Math.max(Math.round(ms * ${safeScale}), ${MIN_TRACE_TEST_TIMEOUT_MS});`,
    `export default mergeConfig(base, { test: { hookTimeout: scaled(baseTest.hookTimeout ?? 10_000), setupFiles: [${JSON.stringify(TRACER)}], testTimeout: scaled(baseTest.testTimeout ?? 5_000) } });`,
    "",
  ].join("\n");
};

interface VitestReport {
  readonly testResults: readonly {
    readonly endTime: number;
    readonly name: string;
    readonly startTime: number;
  }[];
}

/** Runs a package's tests with the tracer, and gives each test file's record. */
const traceVitest = (
  root: string,
  folder: string,
  log: (line: string) => void,
  files?: readonly string[]
): {
  readonly failures: readonly string[];
  readonly passed: boolean;
  readonly reached: Reached[];
} => {
  const name = folder.split("/")[1] as string;
  const traces = join(REACH, name);
  rmSync(traces, { force: true, recursive: true });
  mkdirSync(traces, { recursive: true });
  const config = join(REACH, `${name}.config.ts`);
  writeFileSync(config, wrapperConfig(join(root, folder)));
  const report = join(REACH, `${name}.durations.json`);
  const started = Date.now();
  const ran = spawnSync(
    "bunx",
    [
      "vitest",
      "run",
      "--config",
      config,
      "--reporter=json",
      `--outputFile=${report}`,
      ...(files ?? []),
    ],
    {
      cwd: join(root, folder),
      encoding: "utf8",
      env: {
        ...process.env,
        LION_REACH_DIR: traces,
        LION_TRACE_TIMEOUT_SCALE: String(TRACE_TIMEOUT_SCALE),
      },
    }
  );
  const scope =
    files !== undefined && files.length > 0 ? ` (${files.length} files)` : "";
  const passed = ran.status === 0;
  log(
    `${folder}: vitest${scope} ${passed ? "passed" : "failed"} in ${Math.round((Date.now() - started) / 1000)} s`
  );
  const durations = new Map<string, number>();
  let parsedReport: VitestReport | undefined;
  if (existsSync(report)) {
    try {
      parsedReport = JSON.parse(readFileSync(report, "utf8")) as VitestReport;
      for (const result of parsedReport.testResults ?? []) {
        durations.set(result.name, (result.endTime - result.startTime) / 1000);
      }
    } catch {
      // Fall back to stderr/stdout failure tail if Vitest crashed mid-report.
    }
  }
  const failures: readonly string[] = passed
    ? []
    : (() => {
        const jsonSummary = extractVitestJsonFailures(parsedReport, {
          rootDir: root,
        });
        const formatted =
          jsonSummary.totalFailed > 0
            ? formatVitestFailureReport(jsonSummary)
            : formatCommandFailureTail(
                [ran.stderr ?? "", ran.stdout ?? ""].filter(Boolean).join("\n")
              );
        for (const line of formatted) {
          log(line);
        }
        return formatted;
      })();
  const exists = (path: string) => existsSync(join(root, path));
  const commonDir = gitCommonDir(root);
  const reached = readdirSync(traces)
    .filter((file) => file.endsWith(".json"))
    .map((file) => {
      const traced = JSON.parse(
        readFileSync(join(traces, file), "utf8")
      ) as Traced;
      return reachedOf(
        root,
        folder,
        traced,
        durations.get(traced.test) ?? 0,
        exists,
        commonDir
      );
    });
  return { failures, passed, reached };
};

/**
 * Why a map would be wrong to write: a package whose vitest run failed,
 * since a test file that failed may have written no trace, and a test the
 * map lacks is never picked. Nothing when every run passed.
 */
export const refusedMap = (
  runs: readonly {
    readonly failures?: readonly string[];
    readonly folder: string;
    readonly passed: boolean;
  }[]
): string | undefined => {
  const failedRuns = runs.filter((run) => !run.passed);
  const failed = failedRuns.map((run) => run.folder);
  const details = failedRuns
    .filter((run) => (run.failures?.length ?? 0) > 0)
    .map((run) => `${run.folder}:\n${(run.failures ?? []).join("\n")}`);
  return failed.length === 0
    ? undefined
    : [
        `The tests of ${failed.join(", ")} failed, so the map would lack what their failing files reached. No map was written: make the tests pass, with nothing else running, and map again.`,
        ...details,
      ].join("\n");
};

/** Runs one command of a test script, and gives its record: a check every change reaches. */
const timeCommand = (
  root: string,
  folder: string,
  command: string,
  log: (line: string) => void
): {
  readonly failures: readonly string[];
  readonly passed: boolean;
  readonly reached: Reached;
} => {
  const started = Date.now();
  const ran = spawnSync("sh", ["-c", command], {
    cwd: join(root, folder),
    encoding: "utf8",
  });
  const seconds = (Date.now() - started) / 1000;
  const passed = ran.status === 0;
  log(
    `${folder}: ${command} ${passed ? "passed" : "failed"} in ${Math.round(seconds)} s`
  );
  const failures = passed
    ? []
    : formatCommandFailureTail(
        [ran.stderr ?? "", ran.stdout ?? ""].filter(Boolean).join("\n")
      );
  for (const line of failures) {
    log(line);
  }
  return {
    failures,
    passed,
    reached: {
      package: folder,
      packages: [],
      reaches: [],
      repository: true,
      seconds,
      test: `${folder}: ${command}`,
    },
  };
};

const isCommandTest = (test: string): boolean => test.includes(": ");

const sortReached = sortReachedEntries;

/** Additively unions two reach maps: `overlay` wins on colliding test keys while preserving all non-overlapping entries from `base`. */
export const unionReachMaps = unionReachMapsImpl;

/** Returns sorted present test files that do not yet have an entry in `rawMap`. */
export const findUntracedTests = findUntracedTestsImpl;

/** Splits picked checks for `affected --run` into `normal` vs `toAutoTrace`. */
export const partitionPickedForAutoTrace = partitionPickedForAutoTraceImpl;

/** Parses a comma-separated `--only` list of test paths (or unique path suffixes) against known `present` test files. */
export const parseOnlyTargets = parseOnlyTargetsImpl;

export type { MapFileStat } from "./reach-map-ops.ts";

/** Selects the newest reach map between worktree-local `out/reach/map.json` and shared `lion-reach-map.json`. */
export const selectNewestMapPath = selectNewestMapPathImpl;

/** Computes known repository files for a persisted reach map, unioning `commitFiles` with every file traced in `raw.tests`. */
export const knownFilesForMap = knownFilesForMapImpl;

let atomicWriteSeq = 0;

/** Writes a file atomically via same-directory temp file + rename so concurrent worktrees never observe partial JSON. */
export const writeFileAtomic = (targetPath: string, content: string): void => {
  atomicWriteSeq += 1;
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${atomicWriteSeq}.tmp`;
  writeFileSync(tmpPath, content);
  renameSync(tmpPath, targetPath);
};

const readReachMapFile = (path: string | undefined): ReachMap | undefined => {
  if (path === undefined || !existsSync(path)) {
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8")) as ReachMap;
  } catch {
    return undefined;
  }
};

const LOCK_SLEEP = new Int32Array(new SharedArrayBuffer(4));

const sleepSyncMs = (ms: number): void => {
  Atomics.wait(LOCK_SLEEP, 0, 0, Math.max(1, ms));
};

const withSharedMapLock = <T>(
  sharedPath: string,
  fn: () => T,
  timeoutMs = 5000
): T => {
  const lockDir = `${sharedPath}.lock`;
  const deadline = Date.now() + timeoutMs;
  let acquired = false;
  let backoffMs = 5;
  while (!acquired) {
    try {
      mkdirSync(lockDir);
      acquired = true;
    } catch {
      try {
        if (Date.now() - statSync(lockDir).mtimeMs > 15_000) {
          rmSync(lockDir, { force: true, recursive: true });
          continue;
        }
      } catch {
        continue;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(
          `Timed out acquiring shared reach-map lock ${lockDir} after ${timeoutMs}ms`
        );
      }
      sleepSyncMs(Math.min(backoffMs, remaining));
      backoffMs = Math.min(50, backoffMs * 2);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lockDir, { force: true, recursive: true });
  }
};

const writeReachMap = (
  root: string,
  map: ReachMap,
  options?: { readonly unionShared?: boolean }
): void => {
  mkdirSync(REACH, { recursive: true });
  const shared = sharedReachMapPath(root);
  if (shared !== undefined) {
    try {
      const synced = withSharedMapLock(shared, () => {
        const latestShared =
          options?.unionShared === false ? undefined : readReachMapFile(shared);
        const merged =
          latestShared === undefined
            ? map
            : unionReachMaps(latestShared, map, map.commit);
        const serialized = `${JSON.stringify(merged, null, 2)}\n`;
        writeFileAtomic(shared, serialized);
        return serialized;
      });
      writeFileAtomic(MAP, synced);
      return;
    } catch {
      // Ignore read-only git common dir; fall back to writing local MAP.
    }
  }
  writeFileAtomic(MAP, `${JSON.stringify(map, null, 2)}\n`);
};

/**
 * Purely merges newly traced test records into an existing reach map:
 * preserves untouched test files that still exist on disk and non-file command
 * checks, overwrites re-traced entries, prunes deleted test files, and updates
 * the map commit.
 */
export const mergeReachMap = (
  existing: ReachMap,
  updated: readonly Reached[],
  presentTests: ReadonlySet<string>,
  commit: string,
  options?: { readonly pruneMissing?: boolean }
): ReachMap => {
  const pruneMissing = options?.pruneMissing ?? true;
  const byTest = new Map<string, Reached>();
  for (const entry of existing.tests) {
    if (
      shouldPreserveReachEntry(
        isCommandTest(entry.test),
        presentTests.has(entry.test),
        pruneMissing
      )
    ) {
      byTest.set(entry.test, entry);
    }
  }
  for (const entry of updated) {
    if (
      shouldPreserveReachEntry(
        isCommandTest(entry.test),
        presentTests.has(entry.test),
        pruneMissing
      )
    ) {
      byTest.set(entry.test, entry);
    }
  }
  return {
    commit,
    tests: sortReached([...byTest.values()]),
  };
};

const packageHasVitest = (root: string, folder: string): boolean => {
  const manifest = join(root, folder, "package.json");
  if (!existsSync(manifest)) {
    return false;
  }
  const script = (
    JSON.parse(readFileSync(manifest, "utf8")) as {
      scripts?: Record<string, string>;
    }
  ).scripts?.test;
  return script !== undefined && testScript(script).vitest;
};

/** Re-exported from `./timeout.ts` for backwards compatibility. */
export const loadScaledTimeout = loadScaledTimeoutImpl;

/**
 * Incrementally refreshes the reach map by re-tracing only `targetTests`
 * (grouped by package) and merging them into `existing` via `mergeReachMap`.
 */
export const mapReachChanged = (
  root: string,
  existing: ReachMap,
  targetTests: readonly string[],
  log: (line: string) => void = console.log,
  options?: {
    readonly preserveCommit?: boolean;
    readonly pruneMissing?: boolean;
  }
): ReachMap | { readonly refused: string } => {
  mkdirSync(REACH, { recursive: true });
  const present = new Set(testFiles(root));
  const byFolder = new Map<string, string[]>();
  for (const test of new Set(targetTests)) {
    if (isCommandTest(test) || !present.has(test)) {
      continue;
    }
    const folder = test.split("/").slice(0, 2).join("/");
    if (!packageHasVitest(root, folder)) {
      continue;
    }
    const rel = test.slice(folder.length + 1);
    const list = byFolder.get(folder) ?? [];
    list.push(rel);
    byFolder.set(folder, list);
  }
  const updated: Reached[] = [];
  const runs: {
    readonly failures?: readonly string[];
    readonly folder: string;
    readonly passed: boolean;
  }[] = [];
  for (const folder of [...byFolder.keys()].sort()) {
    const relFiles = (byFolder.get(folder) ?? []).sort();
    const traced = traceVitest(root, folder, log, relFiles);
    runs.push({
      failures: traced.failures,
      folder,
      passed: traced.passed,
    });
    updated.push(...traced.reached);
  }
  const refused = refusedMap(runs);
  if (refused !== undefined) {
    return { refused };
  }
  const latestExisting = readRawMap() ?? existing;
  const commit =
    options?.preserveCommit === true && latestExisting.commit.length > 0
      ? latestExisting.commit
      : spawnSync("git", ["rev-parse", "HEAD"], {
          cwd: root,
          encoding: "utf8",
          env: gitEnvForCwd(root),
        }).stdout.trim();
  const pruneMissing = shouldPruneOnRefresh(
    options?.preserveCommit === true,
    options?.pruneMissing === true
  );
  const merged = mergeReachMap(latestExisting, updated, present, commit, {
    pruneMissing,
  });
  writeReachMap(root, merged, { unionShared: true });
  return merged;
};

const CHECKPOINTS = join(REACH, "checkpoints");

/** Partitions package test scripts into fast non-Vitest shell checks and Vitest package folders. */
export const partitionPackageTasks = partitionPackageTasksImpl;

/** Selects which Vitest package folders still need tracing vs which checkpoints can be reused. */
export const selectPackagesToTrace = selectPackagesToTraceImpl;

const checkpointPath = (folder: string): string =>
  join(CHECKPOINTS, `${folder.replaceAll("/", "__")}.json`);

const savePackageCheckpoint = (checkpoint: PackageCheckpoint): void => {
  mkdirSync(CHECKPOINTS, { recursive: true });
  writeFileSync(
    checkpointPath(checkpoint.folder),
    `${JSON.stringify(checkpoint, null, 2)}\n`
  );
};

const loadPackageCheckpoints = (): Map<string, PackageCheckpoint> => {
  const out = new Map<string, PackageCheckpoint>();
  if (!existsSync(CHECKPOINTS)) {
    return out;
  }
  for (const file of readdirSync(CHECKPOINTS)) {
    if (!file.endsWith(".json")) {
      continue;
    }
    try {
      const parsed = JSON.parse(
        readFileSync(join(CHECKPOINTS, file), "utf8")
      ) as PackageCheckpoint;
      if (
        typeof parsed.folder === "string" &&
        typeof parsed.commit === "string" &&
        Array.isArray(parsed.reached)
      ) {
        out.set(parsed.folder, parsed);
      }
    } catch {
      // Ignore corrupt checkpoint files; package will be re-traced.
    }
  }
  return out;
};

/**
 * Runs every package's tests once, traced, and writes the map, or says why
 * it wrote none. Fast non-Vitest commands run first to fail fast; passing
 * Vitest packages are checkpointed under `out/reach/checkpoints/` so
 * `{ resume: true }` can reuse them for the same commit.
 */
export const mapReach = (
  root: string = REPOSITORY,
  log: (line: string) => void = console.log,
  options: { readonly resume?: boolean } = {}
): ReachMap | { readonly refused: string } => {
  mkdirSync(REACH, { recursive: true });
  const commit = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    env: gitEnvForCwd(root),
  }).stdout.trim();
  const specs: PackageTestSpec[] = [];
  for (const name of readdirSync(join(root, "packages")).sort()) {
    const folder = `packages/${name}`;
    const manifest = join(root, folder, "package.json");
    if (!existsSync(manifest)) {
      continue;
    }
    const script = (
      JSON.parse(readFileSync(manifest, "utf8")) as {
        scripts?: Record<string, string>;
      }
    ).scripts?.test;
    if (script === undefined) {
      continue;
    }
    const { commands, vitest } = testScript(script);
    specs.push({ commands, folder, vitest });
  }

  const { commands, vitestFolders } = partitionPackageTasks(specs);
  const tests: Reached[] = [];
  const runs: {
    readonly failures?: readonly string[];
    readonly folder: string;
    readonly passed: boolean;
  }[] = [];

  // Phase 1: run fast non-Vitest commands first so failures surface in seconds.
  for (const { command, folder } of commands) {
    const checked = timeCommand(root, folder, command, log);
    runs.push({
      failures: checked.failures,
      folder: `${folder} (${command})`,
      passed: checked.passed,
    });
    tests.push(checked.reached);
  }
  const commandRefused = refusedMap(runs);
  if (commandRefused !== undefined) {
    return { refused: commandRefused };
  }

  // Phase 2: trace Vitest packages, reusing same-commit checkpoints if --resume.
  const checkpoints = loadPackageCheckpoints();
  const { reusable, toTrace } = selectPackagesToTrace(
    vitestFolders,
    checkpoints,
    commit,
    options.resume === true
  );
  tests.push(...reusable);
  if (options.resume === true && reusable.length > 0) {
    const reusedCount = vitestFolders.length - toTrace.length;
    log(
      `Reused ${reusedCount} package checkpoint(s) (${reusable.length} test files) at ${commit.slice(0, 7)}.`
    );
  }
  for (const folder of toTrace) {
    const traced = traceVitest(root, folder, log);
    runs.push({
      failures: traced.failures,
      folder,
      passed: traced.passed,
    });
    tests.push(...traced.reached);
    if (traced.passed) {
      savePackageCheckpoint({ commit, folder, reached: traced.reached });
    }
  }
  const refused = refusedMap(runs);
  if (refused !== undefined) {
    return { refused };
  }
  const map: ReachMap = {
    commit,
    tests: sortReached(tests),
  };
  writeReachMap(root, map);
  return map;
};

/**
 * The map with the test files there are now: a test file the map lacks,
 * such as one written after the map was made, may reach any file, as a test
 * that runs git does, so every change picks it. It counts as slow as the
 * slowest mapped test of its package, or of all where its package has none,
 * so a map left stale never makes the time picked look smaller. The rest
 * are as mapped.
 */
export const withTestFiles = (
  map: ReachMap,
  tests: readonly string[]
): ReachMap => {
  const mapped = new Set(map.tests.map((t) => t.test));
  const slowest = (tests: readonly Reached[]) =>
    tests.reduce((most, t) => Math.max(most, t.seconds), 0);
  const slowestIn = (folder: string) => {
    const mine = map.tests.filter((t) => t.package === folder);
    return slowest(mine.length > 0 ? mine : map.tests);
  };
  return {
    commit: map.commit,
    tests: [
      ...map.tests,
      ...tests
        .filter((test) => !mapped.has(test))
        .map((test): Reached => {
          const folder = test.split("/").slice(0, 2).join("/");
          return {
            package: folder,
            packages: [],
            reaches: [],
            repository: true,
            seconds: slowestIn(folder),
            test,
          };
        }),
    ],
  };
};

/** The vitest files of each package, `packages/<p>/src/**\/*.test.ts(x)`, by path from `root`. */
export const testFiles = (root: string = REPOSITORY): string[] => {
  const found: string[] = [];
  const visit = (folder: string) => {
    for (const entry of readdirSync(join(root, folder), {
      withFileTypes: true,
    })) {
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") {
          visit(path);
        }
      } else if (TEST_FILE.test(entry.name)) {
        found.push(path);
      }
    }
  };
  const packages = join(root, "packages");
  for (const name of existsSync(packages) ? readdirSync(packages) : []) {
    if (existsSync(join(packages, name, "src"))) {
      visit(`packages/${name}/src`);
    }
  }
  return found.sort();
};
const TEST_FILE = /\.test\.tsx?$/;

/** The files the repository held at a commit, or undefined when git lacks it. */
export const filesAt = (commit: string): string[] | undefined => {
  const listed = spawnSync("git", ["ls-tree", "-r", "--name-only", commit], {
    cwd: REPOSITORY,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  return listed.status === 0
    ? listed.stdout.split("\n").filter((line) => line !== "")
    : undefined;
};

const statIfPresent = (path: string | undefined): MapFileStat | undefined => {
  if (path === undefined || !existsSync(path)) {
    return undefined;
  }
  return { mtimeMs: statSync(path).mtimeMs, path };
};

export interface ReachMapInfo {
  readonly commit: string;
  readonly mtimeMs: number;
  readonly path: string;
  readonly testCount: number;
}

export interface ReachMapStatus {
  readonly active: "local" | "none" | "shared";
  readonly local: ReachMapInfo | undefined;
  readonly shared: ReachMapInfo | undefined;
}

const readMapInfo = (path: string | undefined): ReachMapInfo | undefined => {
  const stat = statIfPresent(path);
  if (stat === undefined) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(readFileSync(stat.path, "utf8")) as ReachMap;
    return {
      commit: parsed.commit,
      mtimeMs: stat.mtimeMs,
      path: stat.path,
      testCount: parsed.tests.length,
    };
  } catch {
    return undefined;
  }
};

/** Reports local and shared reach map presence, commits, and which map is active. */
export const reachMapStatus = (root: string = REPOSITORY): ReachMapStatus => {
  const localPath = join(root, "out/reach/map.json");
  const sharedPath = sharedReachMapPath(root);
  const local = readMapInfo(localPath);
  const shared = readMapInfo(sharedPath);
  const selected = selectNewestMapPath(
    local === undefined
      ? undefined
      : { mtimeMs: local.mtimeMs, path: local.path },
    shared === undefined
      ? undefined
      : { mtimeMs: shared.mtimeMs, path: shared.path }
  );
  let active: ReachMapStatus["active"] = "none";
  if (selected !== undefined) {
    active = selected.path === localPath ? "local" : "shared";
  }
  return { active, local, shared };
};

/**
 * The persisted reach map as written by `--map`, union-merging `local` and
 * `shared` when both exist (newer map wins on colliding test keys) so sibling
 * worktrees never lose each other's traced entries.
 */
export const readRawMap = (root: string = REPOSITORY): ReachMap | undefined => {
  const localPath =
    root === REPOSITORY ? MAP : join(root, "out/reach/map.json");
  const sharedPath = sharedReachMapPath(root);
  const localStat = statIfPresent(localPath);
  const sharedStat = statIfPresent(sharedPath);
  const localMap = localStat ? readReachMapFile(localStat.path) : undefined;
  const sharedMap = sharedStat ? readReachMapFile(sharedStat.path) : undefined;
  if (localMap === undefined) {
    return sharedMap;
  }
  if (sharedMap === undefined) {
    if (sharedPath !== undefined) {
      try {
        copyFileSync(localPath, sharedPath);
      } catch {
        // Ignore read-only git common dir; local map is still readable.
      }
    }
    return localMap;
  }
  const order = mergeOrderForMaps(
    localStat?.mtimeMs ?? 0,
    sharedStat?.mtimeMs ?? 0
  );
  return order === "local-wins"
    ? unionReachMaps(sharedMap, localMap, localMap.commit)
    : unionReachMaps(localMap, sharedMap, sharedMap.commit);
};

export const readMap = (): ReachMap | undefined => {
  const raw = readRawMap();
  if (raw === undefined) {
    return;
  }
  const map = withTestFiles(raw, testFiles());
  const files = knownFilesForMap(raw, filesAt(map.commit));
  return files === undefined ? map : { ...map, files };
};

/**
 * Surfaces test files in a reach map that exceed either a duration ceiling or a
 * package wall-clock share ceiling, sorted slowest-first.
 */
export const findTestStragglers = (
  map: Pick<ReachMap, "tests">,
  budget?: StragglerBudget
): readonly TestStraggler[] => findTestStragglersImpl(map, budget);

/**
 * Returns test files present on disk that are missing from `map.tests` (and
 * would otherwise run conservatively as `repository: true` on every commit).
 */
export const findUnmappedDiskTests = (
  map: Pick<ReachMap, "tests">,
  diskTests: readonly string[]
): readonly string[] => findUnmappedDiskTestsImpl(map, diskTests);

/**
 * Detects cross-package or blast-radius reach-map isolation violations.
 */
export const findReachIsolationViolations = (
  map: Pick<ReachMap, "tests">
): readonly ReachIsolationViolation[] => findReachIsolationViolationsImpl(map);
