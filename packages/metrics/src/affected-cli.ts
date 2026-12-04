/**
 * Core CLI logic for `bun run affected`, extracted into a testable module so
 * reach mapping covers it directly via `affected.test.ts` instead of falling
 * back to every test in `@lionlang/metrics`.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import {
  type Change,
  type Checked,
  checkedOf,
  classifyMergeFiles,
  classifyScopedRootChange,
  isRuntimeRootFile,
  type MergeSpec,
  type Picked,
  packageFolder,
  pick,
  type Reached,
  type ReachMap,
  readWorkingTreeEntry,
} from "./affected.ts";
import {
  filterMutationsForCheckScope,
  medianNumber as median,
  sumSeconds as seconds,
  selectCheckMutations,
} from "./affected-check-scope.ts";
import { resolveScopedNewFileConsumers } from "./affected-new-files.ts";
import { probeReads, rulePredictions } from "./at-risk.ts";
import { copyWorkingTree, removeCheckout } from "./checkout.ts";
import { hunksOf, touchedBy } from "./functions.ts";
import { assertWorktreeGitHealthy } from "./git-env.ts";
import { load } from "./lion.ts";
import { checkAll, DEFAULT_TESTS, type Mutation } from "./mutation.ts";
import { MUTATIONS } from "./mutations.ts";
import {
  filesAt,
  findReachIsolationViolations,
  findTestStragglers,
  findUnmappedDiskTests,
  findUntracedTests,
  mapReach,
  mapReachChanged,
  parseOnlyTargets,
  partitionPickedForAutoTrace,
  type ReachMapStatus,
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

export interface AffectedCliOptions {
  readonly against: string | undefined;
  readonly changed: boolean;
  readonly check: boolean;
  readonly map: boolean;
  readonly noCache?: boolean | undefined;
  readonly only?: string | undefined;
  readonly replay: string | undefined;
  readonly resume: boolean;
  readonly run: boolean;
  readonly spine: boolean;
  readonly status: boolean;
  readonly stragglers?: boolean | undefined;
  readonly unexpectedArgs?: readonly string[] | undefined;
  readonly unknownFlags?: readonly string[] | undefined;
  readonly unmapped?: boolean | undefined;
  readonly untraced?: boolean | undefined;
}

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

/** Pure helper selecting which present test files must be re-traced on `--map --changed`. */
export const selectRefreshTargets = (
  presentTests: readonly string[],
  mappedTests: ReadonlySet<string>,
  changedFiles: readonly string[],
  pickedTests: readonly string[]
): { readonly targets: readonly string[]; readonly untracedCount: number } => {
  const presentSet = new Set(presentTests);
  const untraced = presentTests.filter((t) => !mappedTests.has(t));
  const targets = new Set<string>(untraced);
  for (const file of changedFiles) {
    if (presentSet.has(file)) {
      targets.add(file);
    }
  }
  for (const test of pickedTests) {
    if (presentSet.has(test)) {
      targets.add(test);
    }
  }
  return {
    targets: [...targets].sort(),
    untracedCount: untraced.length,
  };
};

/** Formats local and shared reach map status lines for `bun run affected --status`. */
export const formatReachMapStatus = (status: ReachMapStatus): string[] => {
  const describe = (label: string, info: ReachMapStatus["local"]): string =>
    info === undefined
      ? `  ${label}: none`
      : `  ${label}: ${info.path} (commit ${info.commit.slice(0, 7)}, ${info.testCount} tests, updated ${new Date(info.mtimeMs).toISOString()})`;
  return [
    `Reach map status (active: ${status.active})`,
    describe("local", status.local),
    describe("shared", status.shared),
  ];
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

export const mapPackagesOf = (map: ReachMap): string[] => [
  ...new Set([
    ...map.tests.map((t) => t.package),
    ...map.tests.flatMap((t) => t.packages),
  ]),
];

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

interface Context {
  readonly ask: (
    changes: readonly Change[],
    asMutations?: boolean,
    merges?: readonly MergeSpec[]
  ) => Promise<Picked>;
  readonly byFunctions: boolean;
  readonly byTest: ReadonlyMap<string, Reached>;
  readonly checked: readonly Checked[];
  readonly map: ReachMap;
}

const runCheckMode = async (
  { ask, checked }: Context,
  mutations: readonly Mutation[] = MUTATIONS
) => {
  if (mutations.length === 0) {
    console.log(
      "0 of 0 mutations in scope: picking is sound for every scoped mutation."
    );
    return;
  }
  const picked = await ask([], true);
  const skipped = new Map<string, string[]>();
  for (const [mutation, test] of picked.unsound) {
    skipped.set(mutation, [...(skipped.get(mutation) ?? []), test]);
  }
  console.log(
    `${checked.length - skipped.size} of ${checked.length} mutations: every test they name is picked for their change.`
  );
  const rerun: Mutation[] = [];
  let unsound = 0;
  for (const mutation of mutations) {
    const away = skipped.get(mutation.name);
    if (away === undefined) {
      continue;
    }
    const folder = packageFolder(mutation.package);
    const kept = (mutation.tests ?? DEFAULT_TESTS).filter(
      (test) => !away.includes(`${folder}/${test}`)
    );
    console.log(`SKIPS    ${mutation.name}\n         ${away.join(", ")}`);
    if (kept.length === 0) {
      unsound += 1;
      console.log("UNSOUND  picking keeps none of the tests it names");
    } else {
      rerun.push({ ...mutation, tests: kept });
    }
  }
  if (rerun.length > 0) {
    const copies = [0, 1]
      .slice(0, rerun.length)
      .map((job) => copyWorkingTree(`affected-${process.pid}-${job}`, []));
    try {
      const verdicts = await checkAll(rerun, copies, (mutation, verdict) => {
        console.log(
          `${verdict === "caught" ? "CAUGHT" : "UNSOUND"}  ${mutation.name}, by the tests picking keeps`
        );
      });
      unsound += verdicts.filter((verdict) => verdict !== "caught").length;
    } finally {
      for (const copy of copies) {
        removeCheckout(copy);
      }
    }
  }
  console.log(
    unsound === 0
      ? "\nPicking is sound for every listed mutation: the tests it picks catch each one."
      : `\nPicking is not sound for ${unsound} mutations.`
  );
  process.exitCode = unsound === 0 ? 0 : 1;
};

/** Says what picking would have run for each of the last commits, beside everything. */
const runReplayMode = async (
  { ask, byFunctions, byTest, checked, map }: Context,
  count: string
) => {
  const commits = git("log", "--first-parent", "--format=%H", "-n", count);
  const changes = commits.map((commit) => {
    const files = git("diff", "--name-only", `${commit}^`, commit);
    return changeOf(commit, files, `${commit}^`, map, byFunctions, commit);
  });
  const picked = await ask(changes);
  const all = seconds(map.tests);
  const rows = changes.map((change) => {
    const tests = (picked.tests[change.id] ?? []).flatMap(
      (t) => byTest.get(t) ?? []
    );
    return {
      change,
      inFiles: checked.filter((m) => change.files.includes(m.file)).length,
      mutations: (picked.mutations[change.id] ?? []).length,
      share: all === 0 ? 0 : seconds(tests) / all,
      tests: tests.length,
      time: seconds(tests),
    };
  });
  console.log(
    "commit   files  tests picked  seconds picked  mutations picked  in its files"
  );
  for (const row of rows) {
    console.log(
      `${row.change.id.slice(0, 7)}  ${String(row.change.files.length).padStart(5)}  ${`${row.tests} of ${map.tests.length}`.padStart(12)}  ${`${Math.round(row.time)} of ${Math.round(all)}`.padStart(14)}  ${`${row.mutations} of ${checked.length}`.padStart(16)}  ${String(row.inFiles).padStart(12)}`
    );
  }
  console.log(
    `\nMedian over ${rows.length} commits: ${Math.round(median(rows.map((r) => r.share)) * 100)}% of the tests' time, ${median(rows.map((r) => r.mutations))} of ${checked.length} mutations.`
  );
  console.log(
    `The map is of ${map.commit.slice(0, 7)}, so an older commit is judged by what its files reach now.`
  );
};

export interface PackageRunPlan {
  readonly commands: readonly (readonly [string, ...string[]])[];
  readonly folder: string;
}

/** Purely groups picked tests/checks by package into ordered runnable command invocations. */
export const planPackageRuns = (
  tests: readonly Reached[],
  options?: {
    readonly fileExists?: (repoRelPath: string) => boolean;
    readonly maxWorkers?: number;
  }
): PackageRunPlan[] => {
  const workerArgs =
    options?.maxWorkers !== undefined && options.maxWorkers >= 1
      ? [`--maxWorkers=${Math.floor(options.maxWorkers)}`]
      : [];
  const fileExists = options?.fileExists;
  const folders = [...new Set(tests.map((t) => t.package))].sort();
  return folders.flatMap((folder) => {
    const mine = tests.filter((t) => t.package === folder);
    const files = mine
      .filter(
        (t) =>
          !t.test.includes(": ") &&
          (fileExists === undefined || fileExists(t.test))
      )
      .map((t) => t.test.slice(folder.length + 1));
    const shellCommands = mine
      .filter((t) => t.test.includes(": "))
      .map((t) => t.test.slice(folder.length + 2));
    const commands: (readonly [string, ...string[]])[] = [
      ...(files.length === 0
        ? []
        : ([["bunx", "vitest", "run", ...workerArgs, ...files]] as const)),
      ...shellCommands.map((command) => ["sh", "-c", command] as const),
    ];
    return commands.length === 0 ? [] : [{ commands, folder }];
  });
};

/** Runs async `worker` over `items` with at most `limit` concurrent invocations, preserving order. */
export const runWithConcurrency = async <T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> => {
  const safeLimit = Math.max(1, Math.floor(limit));
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index] as T);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(safeLimit, items.length) }, () => runWorker())
  );
  return results;
};

/**
 * Extracts unique Vitest `FAIL` test headers and fast-check `Replay:` tokens
 * from command output (stripping ANSI escapes) so `affected --run` can surface
 * reproducible failure seeds in its final summary.
 */
export const extractFailureHighlights = extractFailureHighlightsImpl;

const spawnAsync = (
  program: string,
  words: readonly string[],
  cwd: string,
  buffered: boolean,
  extraEnv?: Readonly<Record<string, string>>
): Promise<{ readonly output: string; readonly status: number }> =>
  new Promise((resolve) => {
    const child = spawn(program, [...words], {
      cwd,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      output += text;
      if (!buffered) {
        process.stdout.write(text);
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      output += text;
      if (!buffered) {
        process.stderr.write(text);
      }
    });
    child.on("close", (code) => {
      resolve({ output, status: code ?? 1 });
    });
    child.on("error", (err) => {
      const text = `${err.message}\n`;
      output += text;
      if (!buffered) {
        process.stderr.write(text);
      }
      resolve({ output, status: 1 });
    });
  });

const RUNTIME_OR_SPEC_RE =
  /^(packages\/(core|cli)\/src\/|specs\/.*\.lion\.json$)/;
const TEST_FILE_RE = /(\.test\.ts|\/tests\/)/;
const DOCS_MODEL_RE = /^docs-model\/.*\.json$/;

/**
 * Returns non-test runtime/spec staged files that require a `docs-model/*.json`
 * update for `feat` commits, or `[]` once at least one `docs-model/*.json` file
 * is staged (matching `.husky/commit-msg` and `.husky/pre-commit`).
 */
export const findRuntimeFilesMissingDocs = (
  stagedFiles: readonly string[]
): string[] => {
  if (stagedFiles.some((file) => DOCS_MODEL_RE.test(file))) {
    return [];
  }
  return stagedFiles.filter(
    (file) => RUNTIME_OR_SPEC_RE.test(file) && !TEST_FILE_RE.test(file)
  );
};

/**
 * Selects bounded package concurrency for `affected --run`:
 * - Honors an explicit positive integer `envValue` (`LION_AFFECTED_CONCURRENCY`).
 * - Drops to `1` when host 1-minute load (`load1m`) reaches or exceeds `cpuCount`
 *   so saturated multi-worktree hosts do not thrash into wall-clock test timeouts.
 * - Otherwise uses `min(3, max(1, floor(cpuCount / 4)))`.
 */
export const selectAffectedConcurrency = (
  cpuCount: number,
  load1m: number,
  envValue?: string
): number => {
  if (envValue !== undefined && envValue !== "") {
    const parsed = Number(envValue);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.floor(parsed);
    }
  }
  const safeCpus = Math.max(1, Math.floor(cpuCount));
  if (Number.isFinite(load1m) && load1m >= safeCpus) {
    return 1;
  }
  return Math.min(3, Math.max(1, Math.floor(safeCpus / 4)));
};

/**
 * Selects a per-package vitest `--maxWorkers` budget for `affected --run`:
 * - Honors an explicit positive integer `envValue` (`LION_VITEST_MAX_WORKERS`).
 * - Returns `undefined` when `packageConcurrency <= 1` and no env override is set,
 *   letting single-package runs keep vitest's default worker pool.
 * - Otherwise divides `cpuCount` across `packageConcurrency` (`max(1, floor(cpuCount / packageConcurrency))`)
 *   so concurrent packages do not oversubscribe host cores.
 */
export const selectVitestMaxWorkers = (
  cpuCount: number,
  packageConcurrency: number,
  envValue?: string
): number | undefined => {
  if (envValue !== undefined && envValue !== "") {
    const parsed = Number(envValue);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.floor(parsed);
    }
  }
  const safePackages = Math.max(1, Math.floor(packageConcurrency));
  if (safePackages <= 1) {
    return undefined;
  }
  const safeCpus = Math.max(1, Math.floor(cpuCount));
  return Math.max(1, Math.floor(safeCpus / safePackages));
};

/**
 * Selects `LION_TRACE_TIMEOUT_SCALE` for child test processes under multi-package
 * concurrency so CPU/I/O contention does not trigger spurious timeout failures.
 */
export const selectContentionTimeoutScale = (
  packageConcurrency: number,
  envValue?: string
): string | undefined => {
  if (envValue !== undefined && envValue !== "") {
    return envValue;
  }
  const safePackages = Math.max(1, Math.floor(packageConcurrency));
  return safePackages > 1 ? String(safePackages) : undefined;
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

interface FailedCheckSummary {
  readonly check: string;
  readonly failedTests: readonly string[];
  readonly replays: readonly string[];
}

const printFailureSummary = (
  failedChecks: readonly FailedCheckSummary[]
): void => {
  if (failedChecks.length === 0) {
    return;
  }
  console.error(`\nFailing checks summary (${failedChecks.length}):`);
  for (const item of failedChecks) {
    console.error(`  - ${item.check}`);
    for (const test of item.failedTests) {
      console.error(`      FAIL: ${test}`);
    }
    for (const replay of item.replays) {
      console.error(`      Replay: ${replay}`);
    }
  }
};

export interface ParallelProgressDetails {
  readonly check: string;
  readonly index: number;
  readonly passed?: boolean | undefined;
  readonly seconds?: number | undefined;
  readonly total: number;
  readonly tree?: string | undefined;
}

/** Formats one-line live progress updates for parallel `runPicked` commands. */
export const formatParallelProgress = (
  event: "cached" | "done" | "start",
  details: ParallelProgressDetails
): string => {
  const prefix = `[${details.index}/${details.total}`;
  if (event === "start") {
    return `${prefix} start] ${details.check}`;
  }
  if (event === "cached") {
    const shortTree = (details.tree ?? "unknown").slice(0, 7);
    return `${prefix} CACHED ${shortTree}] ${details.check}`;
  }
  const verdict = details.passed ? "PASS" : "FAIL";
  const duration = `${(details.seconds ?? 0).toFixed(1)}s`;
  return `${prefix} ${verdict} ${duration}] ${details.check}`;
};

export interface AffectedCheckTiming {
  readonly cached: boolean;
  readonly check: string;
  readonly passed: boolean;
  readonly seconds: number;
}

/**
 * Formats a concise single-line timing summary for `affected --run` showing
 * total wall time, cached count, and the top slowest executed checks so
 * regressions never stay hidden.
 */
export const formatAffectedTimingSummary = (
  timings: readonly AffectedCheckTiming[],
  totalSeconds: number,
  limit = 5
): string => {
  const executed = timings.filter((t) => !t.cached);
  const cachedCount = timings.length - executed.length;
  const failedCount = timings.filter((t) => !t.passed).length;
  const status =
    failedCount === 0 ? "passed" : `failed (${failedCount} failed)`;
  const slowest = [...executed]
    .sort((a, b) => b.seconds - a.seconds || a.check.localeCompare(b.check))
    .slice(0, Math.max(1, limit))
    .map((t) => `${t.check} (${t.seconds.toFixed(1)}s)`);
  const cacheNote = cachedCount > 0 ? `, ${cachedCount} cached` : "";
  const slowNote =
    slowest.length > 0 ? ` | slowest: ${slowest.join(", ")}` : "";
  return `Affected summary: ${timings.length} check(s) ${status} in ${totalSeconds.toFixed(1)}s (${executed.length} ran${cacheNote})${slowNote}`;
};

/**
 * Canonicalizes an `affected --run` check identifier for clean-tree telemetry
 * caching by stripping volatile execution-tuning flags (`--maxWorkers=...` or
 * `--maxWorkers <n>`) so retries under different host load still hit cache.
 */
export const canonicalCheckKey = (
  folder: string,
  program: string,
  words: readonly string[]
): string => {
  const normalized: string[] = [];
  let skipNext = false;
  for (const word of words) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (word.startsWith("--maxWorkers=")) {
      continue;
    }
    if (word === "--maxWorkers") {
      skipNext = true;
      continue;
    }
    normalized.push(word);
  }
  return `${folder}: ${[program, ...normalized].join(" ")}`;
};

interface PickedCommandResult {
  readonly failure?: FailedCheckSummary;
  readonly timing: AffectedCheckTiming;
}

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
  const packageCount = new Set(normal.map((t) => t.package)).size || 1;
  const concurrency = Math.min(defaultAffectedConcurrency(), packageCount);
  const maxWorkers = selectVitestMaxWorkers(
    cpus().length,
    concurrency,
    process.env.LION_VITEST_MAX_WORKERS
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
  const results = await runWithConcurrency(plans, concurrency, async (plan) => {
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
  });
  return results.flat();
};

const runAutoTracePicked = (
  toAutoTrace: readonly Reached[],
  raw: ReachMap
): PickedCommandResult => {
  const targets = toAutoTrace.map((entry) => entry.test);
  console.log(
    `Auto-tracing ${targets.length} untraced picked test file(s) into the shared reach map...`
  );
  const traceStarted = performance.now();
  const traced = mapReachChanged(REPOSITORY, raw, targets, console.log, {
    preserveCommit: true,
  });
  const traceSeconds =
    Math.round((performance.now() - traceStarted) / 100) / 10;
  const passed = !("refused" in traced);
  const check = `auto-trace (${targets.length} untraced test${targets.length === 1 ? "" : "s"})`;
  return {
    ...(passed
      ? {}
      : {
          failure: {
            check,
            ...extractFailureHighlights(traced.refused),
          },
        }),
    timing: { cached: false, check, passed, seconds: traceSeconds },
  };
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
    {
      cwd: REPOSITORY,
      encoding: "utf8",
    }
  );
  if (headCheck.status !== 0) {
    return undefined;
  }
  const mergeHead = headCheck.stdout.trim();
  const baseCheck = spawnSync("git", ["merge-base", "HEAD", mergeHead], {
    cwd: REPOSITORY,
    encoding: "utf8",
  });
  if (baseCheck.status !== 0) {
    return undefined;
  }
  const mergeBase = baseCheck.stdout.trim();
  return mergeHead.length > 0 && mergeBase.length > 0
    ? { mergeBase, mergeHead }
    : undefined;
};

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
  const sets = classifyMergeFiles({
    headToWt: git("diff", "--name-only", "HEAD"),
    mergeBaseToHead: git("diff", "--name-only", mergeBase, "HEAD"),
    mergeBaseToMergeHead: git("diff", "--name-only", mergeBase, mergeHead),
    mergeHeadToWt: git("diff", "--name-only", mergeHead),
    untracked: git("ls-files", "--others", "--exclude-standard"),
  });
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
  { ask, byFunctions, byTest, checked, map }: Context,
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

const maybePersistSpine = async (
  map: ReachMap,
  eagerSpine: boolean
): Promise<string> => {
  if (!eagerSpine) {
    return "LsmSpine index updates lazily on --spine";
  }
  await Effect.runPromise(saveSpilledReachIndex(map, SPINE_DIR));
  return "persisted LsmSpine index in out/reach/spine/";
};

const refreshMapChanged = async (options: AffectedCliOptions) => {
  const raw = readRawMap();
  if (raw === undefined) {
    console.log("No existing reach map found; running full map.");
    const full = mapReach(REPOSITORY, console.log, { resume: options.resume });
    if ("refused" in full) {
      console.error(`\n${full.refused}`);
      process.exitCode = 1;
      return;
    }
    const spineNote = await maybePersistSpine(full, options.spine);
    console.log(
      `\nMapped ${full.tests.length} test files and checks at ${full.commit.slice(0, 7)}: ${Math.round(seconds(full.tests))} s in all (${spineNote}).`
    );
    return;
  }
  const present = testFiles();
  const mappedSet = new Set(raw.tests.map((t) => t.test));
  const baseRef =
    options.against ??
    (raw.commit && filesAt(raw.commit) !== undefined ? raw.commit : "HEAD");
  const changed = changedSince(baseRef);
  let pickedTests: readonly string[] = [];
  if (changed.length > 0) {
    const fullMap = readMap() ?? raw;
    const useFunctions = fullMap.tests.some((t) => t.functions !== undefined);
    const change = changeOf("refresh", changed, baseRef, fullMap, useFunctions);
    const lion = await Effect.runPromise(load(join(REPOSITORY, CORE)));
    const picked = await Effect.runPromise(pick(lion, fullMap, [change], []));
    pickedTests = picked.tests.refresh ?? [];
  }
  const { targets, untracedCount } = selectRefreshTargets(
    present,
    mappedSet,
    changed,
    pickedTests
  );
  console.log(
    `Incremental reach map refresh since ${baseRef.slice(0, 7)}: ${changed.length} changed files, ${targets.length} test files to re-trace (${untracedCount} new).`
  );
  const merged = mapReachChanged(REPOSITORY, raw, targets);
  if ("refused" in merged) {
    console.error(`\n${merged.refused}`);
    process.exitCode = 1;
    return;
  }
  const spineNote = await maybePersistSpine(merged, options.spine);
  console.log(
    `\nIncrementally refreshed ${targets.length} of ${merged.tests.length} test files and checks at ${merged.commit.slice(0, 7)}: ${Math.round(seconds(merged.tests))} s in all (${spineNote}).`
  );
};

const refreshMapOnly = async (options: AffectedCliOptions, rawOnly: string) => {
  const raw = readRawMap();
  if (raw === undefined) {
    console.error(
      "Cannot use --map --only without an existing reach map. Run `bun run affected --map` once first."
    );
    process.exitCode = 1;
    return;
  }
  const present = testFiles();
  const parsed = parseOnlyTargets(rawOnly, present);
  if (parsed.unknown.length > 0) {
    console.error(
      `Unknown or ambiguous test target(s) for --only: ${parsed.unknown.join(", ")}`
    );
    process.exitCode = 1;
    return;
  }
  if (parsed.matched.length === 0) {
    console.error("Provide at least one test file path to --only.");
    process.exitCode = 1;
    return;
  }
  console.log(
    `Targeted reach map refresh for ${parsed.matched.length} test file(s) (preserving base commit ${raw.commit.slice(0, 7)}):`
  );
  for (const target of parsed.matched) {
    console.log(`  ${target}`);
  }
  const merged = mapReachChanged(REPOSITORY, raw, parsed.matched, console.log, {
    preserveCommit: true,
  });
  if ("refused" in merged) {
    console.error(`\n${merged.refused}`);
    process.exitCode = 1;
    return;
  }
  const spineNote = await maybePersistSpine(merged, options.spine);
  console.log(
    `\nRefreshed ${parsed.matched.length} targeted test file(s) in map at ${merged.commit.slice(0, 7)}: ${Math.round(seconds(merged.tests))} s in all (${spineNote}).`
  );
};

/** Traces only present test files missing from the persisted reach map and union-merges them into the shared map. */
const refreshMapUntraced = async (options: AffectedCliOptions) => {
  const raw = readRawMap();
  if (raw === undefined) {
    console.error(
      "Cannot use --map --untraced without an existing reach map. Run `bun run affected --map` once first."
    );
    process.exitCode = 1;
    return;
  }
  const untraced = findUntracedTests(raw, testFiles());
  if (untraced.length === 0) {
    console.log(
      `All present test files are already traced in the reach map (commit ${raw.commit.slice(0, 7)}, ${raw.tests.length} entries).`
    );
    return;
  }
  console.log(
    `Tracing ${untraced.length} untraced test file(s) into the shared reach map (preserving base commit ${raw.commit.slice(0, 7)}):`
  );
  for (const target of untraced) {
    console.log(`  ${target}`);
  }
  const merged = mapReachChanged(REPOSITORY, raw, untraced, console.log, {
    preserveCommit: true,
  });
  if ("refused" in merged) {
    console.error(`\n${merged.refused}`);
    process.exitCode = 1;
    return;
  }
  const spineNote = await maybePersistSpine(merged, options.spine);
  console.log(
    `\nTraced ${untraced.length} previously untraced test file(s) into map at ${merged.commit.slice(0, 7)}: ${Math.round(seconds(merged.tests))} s in all (${spineNote}).`
  );
};

/** Alias for `--map --unmapped` delegating to `refreshMapUntraced`. */
const refreshMapUnmapped = (options: AffectedCliOptions) =>
  refreshMapUntraced(options);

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
      await refreshMapOnly(options, options.only);
      return;
    }
    if (options.untraced) {
      await refreshMapUntraced(options);
      return;
    }
    if (options.changed) {
      await refreshMapChanged(options);
      return;
    }
    const map = mapReach(REPOSITORY, console.log, { resume: options.resume });
    if ("refused" in map) {
      console.error(`\n${map.refused}`);
      process.exitCode = 1;
      return;
    }
    const spineNote = await maybePersistSpine(map, options.spine);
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
  const scopedMutations = selectCheckMutations(options, MUTATIONS, () =>
    changedSince(options.against ?? "HEAD")
  );
  // Keep filterMutationsForCheckScope directly referenced for static probe traceability.
  const checked = filterMutationsForCheckScope(scopedMutations, undefined).map(
    (mutation) =>
      byFunctions
        ? { ...checkedOf(mutation), functions: mutationFunctions(mutation) }
        : checkedOf(mutation)
  );
  const context: Context = {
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
    await runReplayMode(context, options.replay);
  }
};
