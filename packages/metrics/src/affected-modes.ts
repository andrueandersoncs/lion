/**
 * Subcommand runners (check, replay, map refresh, auto-trace, spine persistence) and async subprocess helper extracted from affected-cli.ts.
 */

import { spawn } from "node:child_process";
import { join } from "node:path";
import { Effect } from "effect";
import {
  type Change,
  packageFolder,
  pick,
  type Reached,
  type ReachMap,
} from "./affected.ts";
import { medianNumber, sumSeconds } from "./affected-check-scope.ts";
import {
  type AffectedCliOptions,
  type AffectedContext,
  type PickedCommandResult,
  STALE_REACH_MAP_RETRACE_CAP,
  selectBoundedRefreshTargets,
} from "./affected-planning.ts";
import { copyWorkingTree, removeCheckout } from "./checkout.ts";
import { cleanGitEnv } from "./git-env.ts";
import { load } from "./lion.ts";
import { checkAll, DEFAULT_TESTS, type Mutation } from "./mutation.ts";
import { MUTATIONS } from "./mutations.ts";
import {
  filesAt,
  findUntracedTests,
  mapReach,
  mapReachChanged,
  parseOnlyTargets,
  readMap,
  readRawMap,
  testFiles,
} from "./reach.ts";
import { CORE, REPOSITORY } from "./sources.ts";
import { saveSpilledReachIndex } from "./spine-reach.ts";
import { extractFailureHighlights } from "./vitest-failures.ts";

export interface AffectedModeDeps {
  readonly changedSince: (ref: string) => string[];
  readonly changeOf: (
    id: string,
    files: readonly string[],
    before: string,
    map: ReachMap,
    useFunctions: boolean,
    after?: string
  ) => Change;
  readonly git: (...words: string[]) => string[];
  readonly spineDir: string;
}

/** Spawns a child process and resolves with combined output and exit status, optionally streaming live when unbuffered. */
export const spawnAsync = (
  program: string,
  words: readonly string[],
  cwd: string,
  buffered: boolean,
  extraEnv?: Readonly<Record<string, string>>
): Promise<{ readonly output: string; readonly status: number }> => {
  return new Promise((resolve) => {
    const baseEnv = cleanGitEnv(process.env);
    const env = extraEnv === undefined ? baseEnv : { ...baseEnv, ...extraEnv };
    const child = spawn(program, [...words], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    if (child.stdout !== null) {
      child.stdout.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        output = `${output}${text}`;
        if (!buffered) {
          process.stdout.write(text);
        }
      });
    }
    if (child.stderr !== null) {
      child.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        output = `${output}${text}`;
        if (!buffered) {
          process.stderr.write(text);
        }
      });
    }
    child.on("close", (code: number | null) =>
      resolve({ output, status: code ?? 1 })
    );
    child.on("error", (err: Error) => {
      const text = `${err.message}\n`;
      output = `${output}${text}`;
      if (!buffered) {
        process.stderr.write(text);
      }
      resolve({ output, status: 1 });
    });
  });
};

/** Verifies picking soundness against listed or scoped mutations. */
export const runCheckMode = async (
  context: AffectedContext,
  mutations: readonly Mutation[] = MUTATIONS
): Promise<void> => {
  if (mutations.length === 0) {
    console.log(
      "0 of 0 mutations in scope: picking is sound for every scoped mutation."
    );
    return;
  }
  const picked = await context.ask([], true);
  const skipped = new Map() as Map<string, string[]>;
  for (const pair of picked.unsound) {
    const mutName = pair[0];
    const testName = pair[1];
    const prev = skipped.get(mutName) ?? ([] as string[]);
    skipped.set(mutName, [...prev, testName]);
  }
  console.log(
    `${context.checked.length - skipped.size} of ${context.checked.length} mutations: every test they name is picked for their change.`
  );
  const rerun = [] as Mutation[];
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
      const verdicts = await checkAll(rerun, copies, (mutation, verdict) =>
        console.log(
          `${verdict === "caught" ? "CAUGHT" : "UNSOUND"}  ${mutation.name}, by the tests picking keeps`
        )
      );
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
export const runReplayMode = async (
  context: AffectedContext,
  count: string,
  deps: AffectedModeDeps
): Promise<void> => {
  const commits = deps.git("log", "--first-parent", "--format=%H", "-n", count);
  const changes = commits.map((commit) => {
    const files = deps.git("diff", "--name-only", `${commit}^`, commit);
    return deps.changeOf(
      commit,
      files,
      `${commit}^`,
      context.map,
      context.byFunctions,
      commit
    );
  });
  const picked = await context.ask(changes);
  const all = sumSeconds(context.map.tests);
  const rows = changes.map((change) => {
    const testNames = picked.tests[change.id] ?? ([] as readonly string[]);
    const tests = [] as Reached[];
    for (const t of testNames) {
      const found = context.byTest.get(t);
      if (found !== undefined) {
        tests.push(found);
      }
    }
    const time = sumSeconds(tests);
    const muts = picked.mutations[change.id] ?? ([] as readonly string[]);
    return {
      change,
      inFiles: context.checked.filter((m) => change.files.includes(m.file))
        .length,
      mutations: muts.length,
      share: all === 0 ? 0 : time / all,
      tests: tests.length,
      time,
    };
  });
  console.log(
    "commit   files  tests picked  seconds picked  mutations picked  in its files"
  );
  for (const row of rows) {
    console.log(
      `${row.change.id.slice(0, 7)}  ${(String(row.change.files.length)).padStart(5)}  ${(`${row.tests} of ${context.map.tests.length}`).padStart(12)}  ${(`${Math.round(row.time)} of ${Math.round(all)}`).padStart(14)}  ${(`${row.mutations} of ${context.checked.length}`).padStart(16)}  ${(String(row.inFiles)).padStart(12)}`
    );
  }
  console.log(
    `\nMedian over ${rows.length} commits: ${Math.round(medianNumber(rows.map((r) => r.share)) * 100)}% of the tests' time, ${medianNumber(rows.map((r) => r.mutations))} of ${context.checked.length} mutations.`
  );
  console.log(
    `The map is of ${context.map.commit.slice(0, 7)}, so an older commit is judged by what its files reach now.`
  );
};

/** Auto-traces untraced picked test files into the shared reach map and returns a PickedCommandResult. */
export const runAutoTracePicked = (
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
  const isRefused = Object.hasOwn(traced, "refused");
  const passed = !isRefused;
  const check = `auto-trace (${targets.length} untraced test${targets.length === 1 ? "" : "s"})`;
  if (isRefused) {
    const refused = traced as { readonly refused: string };
    const hl = extractFailureHighlights(refused.refused);
    return {
      failure: { check, failedTests: hl.failedTests, replays: hl.replays },
      timing: { cached: false, check, passed: false, seconds: traceSeconds },
    };
  }
  return { timing: { cached: false, check, passed, seconds: traceSeconds } };
};

/** Persists the spilled LsmSpine reach index eagerly when --spine is requested. */
export const maybePersistSpine = async (
  map: ReachMap,
  eagerSpine: boolean,
  spineDir: string
): Promise<string> => {
  if (!eagerSpine) {
    return "LsmSpine index updates lazily on --spine";
  }
  await Effect.runPromise(saveSpilledReachIndex(map, spineDir));
  return "persisted LsmSpine index in out/reach/spine/";
};

/** Incrementally refreshes reach map entries touched by working-tree changes. */
export const refreshMapChanged = async (
  options: AffectedCliOptions,
  deps: AffectedModeDeps
): Promise<void> => {
  const raw = readRawMap();
  if (raw === undefined) {
    console.log("No existing reach map found; running full map.");
    const full = mapReach(REPOSITORY, console.log, { resume: options.resume });
    if (Object.hasOwn(full, "refused")) {
      const refused = full as { readonly refused: string };
      console.error(`\n${refused.refused}`);
      process.exitCode = 1;
      return;
    }
    const fullMap = full as ReachMap;
    const spineNote = await maybePersistSpine(
      fullMap,
      options.spine,
      deps.spineDir
    );
    console.log(
      `\nMapped ${fullMap.tests.length} test files and checks at ${fullMap.commit.slice(0, 7)}: ${Math.round(sumSeconds(fullMap.tests))} s in all (${spineNote}).`
    );
    return;
  }
  const present = testFiles();
  const mappedSet = new Set(raw.tests.map((t) => t.test));
  const baseRef =
    options.against ??
    (raw.commit.length > 0 && filesAt(raw.commit) !== undefined
      ? raw.commit
      : "HEAD");
  const changed = deps.changedSince(baseRef);
  let pickedTests = [] as readonly string[];
  if (changed.length > 0) {
    const fullMap = readMap() ?? raw;
    const useFunctions = fullMap.tests.some((t) => t.functions !== undefined);
    const change = deps.changeOf(
      "refresh",
      changed,
      baseRef,
      fullMap,
      useFunctions
    );
    const lion = await Effect.runPromise(load(join(REPOSITORY, CORE)));
    const picked = await Effect.runPromise(pick(lion, fullMap, [change], []));
    pickedTests = picked.tests.refresh ?? [];
  }
  const branchChanged = deps.changedSince("HEAD");
  const refresh = selectBoundedRefreshTargets(
    present,
    mappedSet,
    changed,
    pickedTests,
    branchChanged,
    options.resume
  );
  if (refresh.staleCapped) {
    console.log(
      `Reach map baseline ${baseRef.slice(0, 7)} is stale (${refresh.fullTargetCount} targets > cap ${STALE_REACH_MAP_RETRACE_CAP}); bounding --map --changed to ${refresh.targets.length} untraced/working-tree test file(s) (pass --resume or --map for full repo re-trace).`
    );
  } else {
    console.log(
      `Incremental reach map refresh since ${baseRef.slice(0, 7)}: ${changed.length} changed files, ${refresh.targets.length} test files to re-trace (${refresh.untracedCount} new).`
    );
  }
  const merged = mapReachChanged(REPOSITORY, raw, refresh.targets);
  if (Object.hasOwn(merged, "refused")) {
    const refused = merged as { readonly refused: string };
    console.error(`\n${refused.refused}`);
    process.exitCode = 1;
    return;
  }
  const mergedMap = merged as ReachMap;
  const spineNote = await maybePersistSpine(
    mergedMap,
    options.spine,
    deps.spineDir
  );
  console.log(
    `\nIncrementally refreshed ${refresh.targets.length} of ${mergedMap.tests.length} test files and checks at ${mergedMap.commit.slice(0, 7)}: ${Math.round(sumSeconds(mergedMap.tests))} s in all (${spineNote}).`
  );
};

/** Refreshes targeted test files in the existing reach map. */
export const refreshMapOnly = async (
  options: AffectedCliOptions,
  rawOnly: string,
  spineDir: string
): Promise<void> => {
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
  if (Object.hasOwn(merged, "refused")) {
    const refused = merged as { readonly refused: string };
    console.error(`\n${refused.refused}`);
    process.exitCode = 1;
    return;
  }
  const mergedMap = merged as ReachMap;
  const spineNote = await maybePersistSpine(mergedMap, options.spine, spineDir);
  console.log(
    `\nRefreshed ${parsed.matched.length} targeted test file(s) in map at ${mergedMap.commit.slice(0, 7)}: ${Math.round(sumSeconds(mergedMap.tests))} s in all (${spineNote}).`
  );
};

/** Traces only present test files missing from the persisted reach map and union-merges them into the shared map. */
export const refreshMapUntraced = async (
  options: AffectedCliOptions,
  spineDir: string
): Promise<void> => {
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
  if (Object.hasOwn(merged, "refused")) {
    const refused = merged as { readonly refused: string };
    console.error(`\n${refused.refused}`);
    process.exitCode = 1;
    return;
  }
  const mergedMap = merged as ReachMap;
  const spineNote = await maybePersistSpine(mergedMap, options.spine, spineDir);
  console.log(
    `\nTraced ${untraced.length} previously untraced test file(s) into map at ${mergedMap.commit.slice(0, 7)}: ${Math.round(sumSeconds(mergedMap.tests))} s in all (${spineNote}).`
  );
};
