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
import {
  basename,
  delimiter,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import { fileURLToPath } from "node:url";
import type { Reached, ReachMap } from "./affected.ts";
import { plainName } from "./functions.ts";
import {
  findReachIsolationViolations as findReachIsolationViolationsImpl,
  findTestStragglers as findTestStragglersImpl,
  findUnmappedDiskTests as findUnmappedDiskTestsImpl,
  type ReachIsolationViolation,
  type StragglerBudget,
  type TestStraggler,
} from "./reach-health.ts";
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

/** One child-process invocation recorded by `reach-trace.ts`. */
export interface CommandInvocation {
  readonly args?: readonly string[];
  readonly command: string;
  readonly cwd: string;
  readonly gitEnv?: Readonly<Record<string, string>>;
  readonly shell?: boolean;
}

/** What the tracer wrote for one test file. */
export interface Traced {
  /** The named functions that ran as the imports loaded, by script. */
  readonly atLoad?: Readonly<Record<string, readonly string[]>>;
  readonly commands: readonly string[];
  /** Structured command invocations with cwd, args, and `GIT_*` environment. */
  readonly invocations?: readonly CommandInvocation[];
  /** The named functions the tests ran, by the script they are in. */
  readonly ran?: Readonly<Record<string, readonly string[]>>;
  readonly read: readonly string[];
  readonly scripts: readonly string[];
  readonly test: string;
}

const canonicalPath = (target: string): string => {
  const resolved = resolve(target);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
};

const isWithinPath = (base: string, target: string): boolean => {
  const rel = relative(base, target);
  return rel === "" || !(rel.startsWith("..") || isAbsolute(rel));
};

const GIT_SHELL_TOKEN = /(?:^|[\s;|&(/'"`])git(?:\.exe)?(?=$|[\s;|&)'"`])/;
const GIT_SHELL_REDIRECT = /(?:^|\s)(?:-C\b|--git-dir\b|--work-tree\b|\.\.)/;

const isGitInvocation = (invocation: CommandInvocation): boolean => {
  if (invocation.shell === true) {
    return GIT_SHELL_TOKEN.test(invocation.command);
  }
  const name = basename(invocation.command);
  return name === "git" || name === "git.exe";
};

const envTargetsRepository = (
  invocation: CommandInvocation,
  inRepo: (target: string) => boolean
): boolean => {
  if (invocation.gitEnv === undefined) {
    return false;
  }
  for (const [key, value] of Object.entries(invocation.gitEnv)) {
    const entries =
      key === "GIT_ALTERNATE_OBJECT_DIRECTORIES"
        ? value.split(delimiter)
        : [value];
    for (const entry of entries) {
      if (entry.length > 0 && inRepo(resolve(invocation.cwd, entry))) {
        return true;
      }
    }
  }
  return false;
};

const PATH_VALUE_FLAGS = new Set(["--git-dir", "--work-tree"]);
const PATH_PREFIX_FLAGS = ["--git-dir=", "--work-tree="] as const;

const argCandidates = (arg: string, currentCwd: string): string[] => {
  const out: string[] = [];
  if (arg.length > 0) {
    out.push(resolve(currentCwd, arg));
  }
  const eq = arg.indexOf("=");
  if (eq >= 0) {
    const val = arg.slice(eq + 1);
    if (val.length > 0) {
      out.push(resolve(currentCwd, val));
    }
  }
  return out;
};

const stepArg = (
  arg: string,
  next: string | undefined,
  currentCwd: string
): {
  readonly cwd: string;
  readonly paths: readonly string[];
  readonly skip: number;
} => {
  if (arg === "-C" && next !== undefined) {
    const cwd = resolve(currentCwd, next);
    return { cwd, paths: [cwd], skip: 1 };
  }
  if (arg.startsWith("-C") && arg.length > 2) {
    const cwd = resolve(currentCwd, arg.slice(2));
    return { cwd, paths: [cwd], skip: 0 };
  }
  if (PATH_VALUE_FLAGS.has(arg) && next !== undefined) {
    return { cwd: currentCwd, paths: [resolve(currentCwd, next)], skip: 1 };
  }
  const prefix = PATH_PREFIX_FLAGS.find((flag) => arg.startsWith(flag));
  if (prefix !== undefined) {
    const val = arg.slice(prefix.length);
    return {
      cwd: currentCwd,
      paths: val.length > 0 ? [resolve(currentCwd, val)] : [],
      skip: 0,
    };
  }
  return {
    cwd: currentCwd,
    paths: argCandidates(arg, currentCwd),
    skip: 0,
  };
};

const argsTargetRepository = (
  invocation: CommandInvocation,
  inRepo: (target: string) => boolean
): boolean => {
  const args = invocation.args ?? [];
  let currentCwd = invocation.cwd;
  for (let i = 0; i < args.length; i += 1) {
    const step = stepArg(args[i] ?? "", args[i + 1], currentCwd);
    currentCwd = step.cwd;
    if (step.paths.some(inRepo)) {
      return true;
    }
    i += step.skip;
  }
  return false;
};

/**
 * Reports whether a traced test ran `git` against the repository (`root` or
 * its git common directory). `git` invocations isolated inside external temp
 * folders do not count as reading the repository. Legacy traces lacking
 * `invocations` fall back conservatively to `commands.includes("git")`.
 */
export const touchesRepository = (
  root: string,
  traced: Pick<Traced, "commands" | "invocations">,
  commonDir?: string
): boolean => {
  if (traced.invocations === undefined) {
    return traced.commands.includes("git");
  }
  const canonRoot = canonicalPath(root);
  const canonCommon =
    commonDir === undefined ? undefined : canonicalPath(commonDir);
  const inRepo = (target: string): boolean => {
    const canonTarget = canonicalPath(target);
    return (
      isWithinPath(canonRoot, canonTarget) ||
      (canonCommon !== undefined && isWithinPath(canonCommon, canonTarget))
    );
  };
  for (const invocation of traced.invocations) {
    if (!isGitInvocation(invocation)) {
      continue;
    }
    if (inRepo(invocation.cwd) || envTargetsRepository(invocation, inRepo)) {
      return true;
    }
    if (invocation.shell === true) {
      if (
        GIT_SHELL_REDIRECT.test(invocation.command) ||
        invocation.command.includes(root) ||
        invocation.command.includes(canonRoot) ||
        (commonDir !== undefined && invocation.command.includes(commonDir)) ||
        (canonCommon !== undefined && invocation.command.includes(canonCommon))
      ) {
        return true;
      }
      continue;
    }
    if (argsTargetRepository(invocation, inRepo)) {
      return true;
    }
  }
  return false;
};

/**
 * A location as a path of the repository, or undefined when it is outside
 * it, in `node_modules`, or under `out/`.
 */
export const repositoryPath = (
  root: string,
  location: string
): string | undefined => {
  let absolute = location;
  if (location.startsWith("file://")) {
    absolute = fileURLToPath(location.split("?")[0] ?? location);
  } else if (!location.startsWith("/")) {
    return;
  }
  const path = relative(root, absolute);
  const outside =
    path === "" ||
    path.startsWith("..") ||
    path.startsWith("out/") ||
    path.split("/").includes("node_modules");
  return outside ? undefined : path;
};

const BUILT = /^(packages\/[^/]+)\/dist\/(.+)\.(?:mjs|cjs|js)$/;

/**
 * A file a test ran, as the source it was built from: a built file of a
 * package is the source file of the same name, or, for a chunk no source
 * file names, the whole package.
 */
export const sourceOf = (
  path: string,
  exists: (path: string) => boolean
): { readonly file: string } | { readonly package: string } => {
  const built = BUILT.exec(path);
  if (built === null) {
    return { file: path };
  }
  const source = `${built[1]}/src/${built[2]}.ts`;
  return exists(source) ? { file: source } : { package: built[1] as string };
};

/** One test file's record in the map, from what the tracer wrote. */
export const reachedOf = (
  root: string,
  folder: string,
  traced: Traced,
  seconds: number,
  exists: (path: string) => boolean,
  commonDir?: string
): Reached => {
  const files = new Set<string>();
  const packages = new Set<string>();
  const tracer = relative(root, TRACER);
  for (const location of [...traced.scripts, ...traced.read]) {
    const path = repositoryPath(root, location);
    if (path === undefined || path === tracer) {
      continue;
    }
    const source = sourceOf(path, exists);
    if ("file" in source) {
      files.add(source.file);
    } else {
      packages.add(source.package);
    }
  }
  const functions = new Set<string>();
  for (const [location, names] of [
    ...Object.entries(traced.ran ?? {}),
    ...Object.entries(traced.atLoad ?? {}),
  ]) {
    const path = repositoryPath(root, location);
    const source = path === undefined ? undefined : sourceOf(path, exists);
    if (source !== undefined && "file" in source) {
      for (const name of names) {
        functions.add(JSON.stringify([source.file, plainName(name)]));
      }
    }
  }
  const test = repositoryPath(root, traced.test) ?? traced.test;
  files.add(test);
  return {
    functions: [...functions]
      .sort()
      .map((pair) => JSON.parse(pair) as [string, string]),
    package: folder,
    packages: [...packages].sort(),
    reaches: [...files].sort(),
    repository: touchesRepository(root, traced, commonDir),
    seconds,
    test,
  };
};

/** The parts of a package's test script: whether it runs vitest, and its other commands. */
export const testScript = (
  script: string
): { readonly commands: readonly string[]; readonly vitest: boolean } => {
  const parts = script.split("&&").map((part) => part.trim());
  return {
    commands: parts.filter((part) => part !== "vitest run" && part !== ""),
    vitest: parts.includes("vitest run"),
  };
};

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

const sortReached = (tests: readonly Reached[]): Reached[] =>
  [...tests].sort((a, b) => Number(a.test > b.test) - Number(a.test < b.test));

let atomicWriteSeq = 0;

/** Writes a file atomically via same-directory temp file + rename so concurrent worktrees never observe partial JSON. */
export const writeFileAtomic = (targetPath: string, content: string): void => {
  atomicWriteSeq += 1;
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${atomicWriteSeq}.tmp`;
  writeFileSync(tmpPath, content);
  renameSync(tmpPath, targetPath);
};

const writeReachMap = (root: string, map: ReachMap): void => {
  mkdirSync(REACH, { recursive: true });
  const serialized = `${JSON.stringify(map, null, 2)}\n`;
  writeFileAtomic(MAP, serialized);
  const shared = sharedReachMapPath(root);
  if (shared !== undefined) {
    try {
      writeFileAtomic(shared, serialized);
    } catch {
      // Ignore read-only git common dir; local MAP is already written.
    }
  }
};

/** Returns sorted present test files that do not yet have an entry in `rawMap`. */
export const findUntracedTests = (
  rawMap: Pick<ReachMap, "tests">,
  presentTests: readonly string[]
): string[] => {
  const mapped = new Set(rawMap.tests.map((entry) => entry.test));
  return [...new Set(presentTests)]
    .filter((test) => !(isCommandTest(test) || mapped.has(test)))
    .sort();
};

/**
 * Splits picked checks for `affected --run` into:
 * - `toAutoTrace`: untraced present vitest test files that will be executed
 *   once with the reach tracer and union-merged into the shared map iff they pass.
 * - `normal`: already-mapped tests, non-vitest shell checks, or all tests when
 *   auto-tracing is disabled.
 */
export const partitionPickedForAutoTrace = (
  pickedTests: readonly Reached[],
  mappedTests: ReadonlySet<string>,
  presentTests: ReadonlySet<string>,
  enabled: boolean
): {
  readonly normal: readonly Reached[];
  readonly toAutoTrace: readonly Reached[];
} => {
  if (!enabled) {
    return { normal: [...pickedTests], toAutoTrace: [] };
  }
  const normal: Reached[] = [];
  const toAutoTrace: Reached[] = [];
  for (const entry of pickedTests) {
    if (
      !isCommandTest(entry.test) &&
      presentTests.has(entry.test) &&
      !mappedTests.has(entry.test)
    ) {
      toAutoTrace.push(entry);
    } else {
      normal.push(entry);
    }
  }
  return { normal, toAutoTrace };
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
  commit: string
): ReachMap => {
  const byTest = new Map<string, Reached>();
  for (const entry of existing.tests) {
    if (isCommandTest(entry.test) || presentTests.has(entry.test)) {
      byTest.set(entry.test, entry);
    }
  }
  for (const entry of updated) {
    if (isCommandTest(entry.test) || presentTests.has(entry.test)) {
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

const LEADING_DOT_SLASH = /^\.\//;

/**
 * Parses a comma-separated `--only` list of test paths (or unique
 * path suffixes) against the repository's known `present` test files.
 */
export const parseOnlyTargets = (
  raw: string,
  present: readonly string[]
): {
  readonly matched: readonly string[];
  readonly unknown: readonly string[];
} => {
  const presentSet = new Set(present);
  const matched = new Set<string>();
  const unknown: string[] = [];
  for (const part of raw.split(",")) {
    const cleaned = part.trim().replace(LEADING_DOT_SLASH, "");
    if (cleaned.length === 0) {
      continue;
    }
    if (presentSet.has(cleaned)) {
      matched.add(cleaned);
      continue;
    }
    const suffixMatches = present.filter((file) =>
      file.endsWith(`/${cleaned}`)
    );
    if (suffixMatches.length === 1 && suffixMatches[0] !== undefined) {
      matched.add(suffixMatches[0]);
    } else {
      unknown.push(cleaned);
    }
  }
  return {
    matched: [...matched].sort(),
    unknown,
  };
};

/**
 * Incrementally refreshes the reach map by re-tracing only `targetTests`
 * (grouped by package) and merging them into `existing` via `mergeReachMap`.
 */
export const mapReachChanged = (
  root: string,
  existing: ReachMap,
  targetTests: readonly string[],
  log: (line: string) => void = console.log,
  options?: { readonly preserveCommit?: boolean }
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
  const latestExisting =
    options?.preserveCommit === true ? (readRawMap() ?? existing) : existing;
  const commit =
    options?.preserveCommit === true && latestExisting.commit.length > 0
      ? latestExisting.commit
      : spawnSync("git", ["rev-parse", "HEAD"], {
          cwd: root,
          encoding: "utf8",
        }).stdout.trim();
  const merged = mergeReachMap(latestExisting, updated, present, commit);
  writeReachMap(root, merged);
  return merged;
};

export interface PackageTestSpec {
  readonly commands: readonly string[];
  readonly folder: string;
  readonly vitest: boolean;
}

export interface PackageCheckpoint {
  readonly commit: string;
  readonly folder: string;
  readonly reached: readonly Reached[];
}

const CHECKPOINTS = join(REACH, "checkpoints");

/**
 * Partitions package test scripts into fast non-Vitest shell checks (run first
 * to fail fast) and Vitest package folders (traced after all shell checks pass).
 */
export const partitionPackageTasks = (
  specs: readonly PackageTestSpec[]
): {
  readonly commands: readonly {
    readonly command: string;
    readonly folder: string;
  }[];
  readonly vitestFolders: readonly string[];
} => {
  const sorted = [...specs].sort(
    (a, b) => Number(a.folder > b.folder) - Number(a.folder < b.folder)
  );
  const commands: { readonly command: string; readonly folder: string }[] = [];
  const vitestFolders: string[] = [];
  for (const spec of sorted) {
    for (const command of spec.commands) {
      commands.push({ command, folder: spec.folder });
    }
    if (spec.vitest) {
      vitestFolders.push(spec.folder);
    }
  }
  return { commands, vitestFolders };
};

/**
 * Selects which Vitest package folders still need tracing vs which passing
 * per-package checkpoints can be reused for `commit` when `resume` is true.
 */
export const selectPackagesToTrace = (
  vitestFolders: readonly string[],
  checkpoints: ReadonlyMap<string, PackageCheckpoint>,
  commit: string,
  resume: boolean
): {
  readonly reusable: readonly Reached[];
  readonly toTrace: readonly string[];
} => {
  const reusable: Reached[] = [];
  const toTrace: string[] = [];
  for (const folder of vitestFolders) {
    const checkpoint = resume ? checkpoints.get(folder) : undefined;
    if (
      checkpoint !== undefined &&
      checkpoint.commit === commit &&
      checkpoint.reached.length > 0
    ) {
      reusable.push(...checkpoint.reached);
    } else {
      toTrace.push(folder);
    }
  }
  return { reusable, toTrace };
};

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

export interface MapFileStat {
  readonly mtimeMs: number;
  readonly path: string;
}

/**
 * Selects the newest reach map between the worktree-local `out/reach/map.json`
 * and the git-common-dir shared `lion-reach-map.json`, indicating whether the
 * local copy should be synced to the shared path.
 */
export const selectNewestMapPath = (
  local: MapFileStat | undefined,
  shared: MapFileStat | undefined
): { readonly path: string; readonly syncToShared: boolean } | undefined => {
  if (local === undefined && shared === undefined) {
    return undefined;
  }
  if (local !== undefined && shared === undefined) {
    return { path: local.path, syncToShared: true };
  }
  if (local === undefined && shared !== undefined) {
    return { path: shared.path, syncToShared: false };
  }
  const localStat = local as MapFileStat;
  const sharedStat = shared as MapFileStat;
  return localStat.mtimeMs > sharedStat.mtimeMs
    ? { path: localStat.path, syncToShared: true }
    : { path: sharedStat.path, syncToShared: false };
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
 * The map the last `--map` wrote, with the test files there are now and the
 * files its commit held, or undefined when there is none.
 */
const resolveMapPath = (): string | undefined => {
  const sharedPath = sharedReachMapPath(REPOSITORY);
  const selected = selectNewestMapPath(
    statIfPresent(MAP),
    statIfPresent(sharedPath)
  );
  if (selected === undefined) {
    return undefined;
  }
  if (selected.syncToShared && sharedPath !== undefined) {
    try {
      copyFileSync(selected.path, sharedPath);
    } catch {
      // Ignore read-only git common dir; selected local map is still readable.
    }
  }
  return selected.path;
};

/** The persisted reach map as written by `--map`, without synthetic unmapped placeholders. */
export const readRawMap = (): ReachMap | undefined => {
  const mapPath = resolveMapPath();
  if (mapPath === undefined) {
    return;
  }
  return JSON.parse(readFileSync(mapPath, "utf8")) as ReachMap;
};

/**
 * Computes the known repository files for a persisted reach map: unions every
 * file present at `raw.commit` with every file explicitly traced in `raw.tests`
 * (non-command test paths and their `reaches` lists). Incremental
 * `bun run affected --map --only <test>` runs preserve an older `commit` without
 * falsely flagging newly traced files as `new_file`, while genuinely untraced
 * new files still trigger full-package blast radius.
 */
export const knownFilesForMap = (
  raw: Pick<ReachMap, "tests">,
  commitFiles: readonly string[] | undefined
): string[] | undefined => {
  if (commitFiles === undefined) {
    return undefined;
  }
  const known = new Set<string>(commitFiles);
  for (const entry of raw.tests) {
    if (!isCommandTest(entry.test)) {
      known.add(entry.test);
    }
    for (const file of entry.reaches) {
      known.add(file);
    }
  }
  return [...known].sort();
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
