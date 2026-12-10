/**
 * Pure zero-I/O planning, concurrency budgeting, formatting, telemetry-key canonicalization, and failure-summary helpers extracted from affected-cli.ts.
 */

import type {
  Change,
  Checked,
  MergeSpec,
  Picked,
  Reached,
  ReachMap,
} from "./affected.ts";
import type { ReachMapStatus } from "./reach.ts";

export interface AffectedCliOptions {
  readonly against: string | undefined;
  readonly changed: boolean;
  readonly changedPackages?: boolean | undefined;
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

export interface AffectedContext {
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

export interface PackageRunPlan {
  readonly commands: readonly (readonly [string, ...string[]])[];
  readonly folder: string;
}

export interface FailedCheckSummary {
  readonly check: string;
  readonly failedTests: readonly string[];
  readonly replays: readonly string[];
}

export interface ParallelProgressDetails {
  readonly check: string;
  readonly index: number;
  readonly passed?: boolean | undefined;
  readonly seconds?: number | undefined;
  readonly total: number;
  readonly tree?: string | undefined;
}

export interface AffectedCheckTiming {
  readonly cached: boolean;
  readonly check: string;
  readonly passed: boolean;
  readonly seconds: number;
}

export interface PickedCommandResult {
  readonly failure?: FailedCheckSummary;
  readonly timing: AffectedCheckTiming;
}

const RUNTIME_OR_SPEC_RE =
  /^(packages\/(core|cli)\/src\/|specs\/.*\.lion\.json$)/;

const TEST_FILE_RE = /(\.test\.ts|\/tests\/)/;

const DOCS_MODEL_RE = /^docs-model\/.*\.json$/;

export const STALE_REACH_MAP_RETRACE_CAP: number = 40;

/** Pure helper selecting which present test files must be re-traced on --map --changed. */
export const selectRefreshTargets = (
  presentTests: readonly string[],
  mappedTests: ReadonlySet<string>,
  changedFiles: readonly string[],
  pickedTests: readonly string[]
): { readonly targets: readonly string[]; readonly untracedCount: number } => {
  const presentSet = new Set(presentTests);
  const untraced = presentTests.filter((t) => !mappedTests.has(t));
  const targets = new Set(untraced) as Set<string>;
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
  return { targets: [...targets].sort(), untracedCount: untraced.length };
};

/** Formats local and shared reach map status lines for bun run affected --status. */
export const formatReachMapStatus = (status: ReachMapStatus): string[] => {
  const describe = (label: string, info: ReachMapStatus["local"]) =>
    info === undefined
      ? `  ${label}: none`
      : `  ${label}: ${info.path} (commit ${info.commit.slice(0, 7)}, ${info.testCount} tests, updated ${(new Date(info.mtimeMs)).toISOString()})`;
  return [
    `Reach map status (active: ${status.active})`,
    describe("local", status.local),
    describe("shared", status.shared),
  ];
};

/** Returns the deduplicated workspace package folders referenced by a reach map. */
export const mapPackagesOf = (map: ReachMap): string[] => {
  const pkgs = new Set() as Set<string>;
  for (const t of map.tests) {
    pkgs.add(t.package);
    for (const p of t.packages) {
      pkgs.add(p);
    }
  }
  return [...pkgs];
};

/** Purely groups picked tests/checks by package into ordered runnable command invocations. */
export const planPackageRuns = (
  tests: readonly Reached[],
  options?: {
    readonly fileExists?: (repoRelPath: string) => boolean;
    readonly maxWorkers?: number;
  }
): PackageRunPlan[] => {
  const workerArgs =
    options !== undefined &&
    options.maxWorkers !== undefined &&
    options.maxWorkers >= 1
      ? [`--maxWorkers=${Math.floor(options.maxWorkers)}`]
      : ([] as string[]);
  const fileExists = options === undefined ? undefined : options.fileExists;
  const folderSet = new Set(tests.map((t) => t.package)) as Set<string>;
  const folders = [...folderSet].sort();
  const plans = [] as PackageRunPlan[];
  for (const folder of folders) {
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
    const commands = [] as (readonly [string, ...string[]])[];
    if (files.length > 0) {
      commands.push([
        "bunx",
        "vitest",
        "run",
        ...workerArgs,
        ...files,
      ] as readonly [string, ...string[]]);
    }
    for (const command of shellCommands) {
      commands.push(["sh", "-c", command] as readonly [string, ...string[]]);
    }
    if (commands.length > 0) {
      plans.push({ commands, folder });
    }
  }
  return plans;
};

/** Runs async worker over items with at most limit concurrent invocations, preserving order. */
export const runWithConcurrency = async <T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> => {
  const safeLimit = Math.max(1, Math.floor(limit));
  const results = new Array(items.length) as R[];
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index] as T);
    }
  };
  const poolSize = Math.min(safeLimit, items.length);
  const workers = [] as Promise<void>[];
  let w = 0;
  while (w < poolSize) {
    workers.push(runWorker());
    w += 1;
  }
  await Promise.all(workers);
  return results;
};

/** Returns non-test runtime/spec staged files that require a docs-model/*.json update for feat commits, or [] once at least one docs-model/*.json file is staged. */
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

/** Selects bounded package concurrency for affected --run honoring explicit env override and host load saturation. */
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

/** Selects LION_TRACE_TIMEOUT_SCALE for child test processes under multi-package concurrency. */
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

/** Prints a concise summary of failing affected checks, failing test headers, and replay tokens. */
export const printFailureSummary = (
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

/** Formats one-line live progress updates for parallel runPicked commands. */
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
  const verdict = details.passed === true ? "PASS" : "FAIL";
  const duration = `${(details.seconds ?? 0).toFixed(1)}s`;
  return `${prefix} ${verdict} ${duration}] ${details.check}`;
};

/** Formats a concise single-line timing summary for affected --run showing total wall time, cached count, and top slowest executed checks. */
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
  const sorted = [...executed].sort((a, b) => {
    const diff = b.seconds - a.seconds;
    if (diff === 0) {
      return a.check.localeCompare(b.check);
    }
    return diff;
  });
  const slowest = sorted
    .slice(0, Math.max(1, limit))
    .map((t) => `${t.check} (${t.seconds.toFixed(1)}s)`);
  const cacheNote = cachedCount > 0 ? `, ${cachedCount} cached` : "";
  const slowNote =
    slowest.length > 0 ? ` | slowest: ${slowest.join(", ")}` : "";
  return `Affected summary: ${timings.length} check(s) ${status} in ${totalSeconds.toFixed(1)}s (${executed.length} ran${cacheNote})${slowNote}`;
};

/** Canonicalizes an affected --run check identifier for clean-tree telemetry caching by stripping volatile --maxWorkers flags. */
export const canonicalCheckKey = (
  folder: string,
  program: string,
  words: readonly string[]
): string => {
  const normalized = [] as string[];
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
  return `${folder}: ${([program, ...normalized]).join(" ")}`;
};

/** Bounds --map --changed re-tracing when the reach-map baseline commit is stale (> STALE_REACH_MAP_RETRACE_CAP targets): scopes strictly to untraced tests plus branch-changed test files unless forceFull is true. */
export const selectBoundedRefreshTargets = (
  presentTests: readonly string[],
  mappedTests: ReadonlySet<string>,
  changedFiles: readonly string[],
  pickedTests: readonly string[],
  branchChangedFiles: readonly string[],
  forceFull = false
): {
  readonly fullTargetCount: number;
  readonly staleCapped: boolean;
  readonly targets: readonly string[];
  readonly untracedCount: number;
} => {
  const full = selectRefreshTargets(
    presentTests,
    mappedTests,
    changedFiles,
    pickedTests
  );
  const fullTargetCount = full.targets.length;
  if (forceFull || fullTargetCount <= STALE_REACH_MAP_RETRACE_CAP) {
    return {
      fullTargetCount,
      staleCapped: false,
      targets: full.targets,
      untracedCount: full.untracedCount,
    };
  }
  const presentSet = new Set(presentTests);
  const bounded = new Set<string>();
  for (const t of presentTests) {
    if (!mappedTests.has(t)) {
      bounded.add(t);
    }
  }
  for (const f of branchChangedFiles) {
    if (presentSet.has(f)) {
      bounded.add(f);
    }
  }
  return {
    fullTargetCount,
    staleCapped: true,
    targets: [...bounded].sort(),
    untracedCount: full.untracedCount,
  };
};
