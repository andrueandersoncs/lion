// Says which checks a change can reach, from a map of what each test file
// reached when it last ran, and runs them.
//
//   bun run affected --map           run every package's tests once, traced,
//                                    and write out/reach/map.json + shared map
//   bun run affected --map --changed incrementally re-trace only test files
//                                    affected by changes since the map's commit
//                                    (or --against <ref>) and merge into the map
//   bun run affected --map --only f  re-trace only comma-separated test files
//                                    and merge into the map without advancing
//                                    its base commit
//   bun run affected --status        show local and shared reach map status
//   bun run affected                 the test files and mutations the working
//                                    tree's changes since HEAD can reach, and
//                                    the rules of the project record they
//                                    put at risk
//   bun run affected --against main  the same for the changes since a commit
//   bun run affected --spine         query the reach map via out-of-core
//                                    LsmSpine semi-join pushdown (0 hydration)
//   bun run affected --run           run the picked test files and checks
//   bun run affected --check         each listed mutation as a change: is every
//                                    test it names picked for it?
//   bun run affected --replay 30     the last 30 commits: what picking would
//                                    have run, beside everything
//
// The map is of the commit it was made at. A file no test reached, or that
// the map's commit did not hold, picks every test of its package, a test file
// the map lacks is picked for every change, and a file at the root that is
// not Markdown, such as bun.lock, picks every test. When the map holds the
// named functions each test ran, a script whose changed lines are all in
// named functions, or in imports, types, comments, and constants of its own,
// picks only the tests that ran one of those functions.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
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
} from "./src/affected.ts";
import { probeReads, rulePredictions } from "./src/at-risk.ts";
import { copyWorkingTree, removeCheckout } from "./src/checkout.ts";
import { hunksOf, touchedBy } from "./src/functions.ts";
import { load } from "./src/lion.ts";
import { checkAll, DEFAULT_TESTS, type Mutation } from "./src/mutation.ts";
import { MUTATIONS } from "./src/mutations.ts";
import {
  filesAt,
  mapReach,
  mapReachChanged,
  parseOnlyTargets,
  reachMapStatus,
  readMap,
  readRawMap,
  testFiles,
} from "./src/reach.ts";
import { readArguments } from "./src/report.ts";
import { CORE, REPOSITORY } from "./src/sources.ts";
import {
  loadSpilledReachIndex,
  querySpilledAffected,
  saveSpilledReachIndex,
} from "./src/spine-reach.ts";
import { logCheck } from "./src/telemetry.ts";

const args = readArguments(process.argv.slice(2), [
  "against",
  "only",
  "replay",
]);

/**
 * Whether changes are read by function: when the map holds the named
 * functions each test ran, which a map made before them does not.
 */
let byFunctions = false;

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

const seconds = (tests: readonly Reached[]) =>
  tests.reduce((sum, test) => sum + test.seconds, 0);

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

interface Context {
  readonly ask: (
    changes: readonly Change[],
    asMutations?: boolean,
    merges?: readonly MergeSpec[]
  ) => Promise<Picked>;
  readonly byTest: ReadonlyMap<string, Reached>;
  readonly checked: readonly Checked[];
  readonly map: ReachMap;
}

/** Lists the tests a listed mutation names that picking skips for its own change. */
const check = async ({ ask, checked }: Context) => {
  const picked = await ask([], true);
  const skipped = new Map<string, string[]>();
  for (const [mutation, test] of picked.unsound) {
    skipped.set(mutation, [...(skipped.get(mutation) ?? []), test]);
  }
  console.log(
    `${checked.length - skipped.size} of ${checked.length} mutations: every test they name is picked for their change.`
  );
  // A mutation whose tests picking skips in part is caught by the rest, or
  // picking is not sound for it: run it with the tests picking keeps.
  const rerun: Mutation[] = [];
  let unsound = 0;
  for (const mutation of MUTATIONS) {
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
  if (useFunctions) {
    return byFunction(id, files, before, after, packages);
  }
  const scopedRoot = scopedRootsOf(files, packages, before, after);
  return {
    files,
    id,
    ...(scopedRoot.length === 0 ? {} : { scopedRoot }),
  };
};

/** Says what picking would have run for each of the last commits, beside everything. */
const replay = async (
  { ask, byTest, checked, map }: Context,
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

/**
 * Runs the picked test files of each package, and the checks picked, and
 * logs each to the telemetry: the check, the tree of the staged files it
 * ran on, how long it took, and whether it passed.
 */
const runPicked = (tests: readonly Reached[]) => {
  const tree = git("write-tree")[0] ?? "unknown";
  let failed = 0;
  for (const folder of new Set(tests.map((t) => t.package))) {
    const mine = tests.filter((t) => t.package === folder);
    const files = mine
      .filter((t) => !t.test.includes(": "))
      .map((t) => t.test.slice(folder.length + 1));
    const commands = mine
      .filter((t) => t.test.includes(": "))
      .map((t) => t.test.slice(folder.length + 2));
    const runs = [
      ...(files.length === 0 ? [] : [["bunx", "vitest", "run", ...files]]),
      ...commands.map((command) => ["sh", "-c", command]),
    ];
    for (const [program, ...words] of runs) {
      const started = performance.now();
      const ran = spawnSync(program as string, words, {
        cwd: join(REPOSITORY, folder),
        stdio: "inherit",
      });
      failed += ran.status === 0 ? 0 : 1;
      logCheck({
        check: `${folder}: ${[program, ...words].join(" ")}`,
        passed: ran.status === 0,
        seconds: Math.round((performance.now() - started) / 100) / 10,
        tree,
      });
    }
  }
  process.exitCode = failed === 0 ? 0 : 1;
};

const SPINE_DIR = join(REPOSITORY, "out/reach/spine");

/** Queries affected tests via persistent on-disk LsmSpine semi-join pushdown (`--spine`). */
const nowSpine = async () => {
  const ref = args.option("against") ?? "HEAD";
  const files = changedSince(ref);
  if (files.length === 0) {
    console.log(`Nothing changed since ${ref}.`);
    return;
  }
  let index = await Effect.runPromise(loadSpilledReachIndex(SPINE_DIR));
  if (index === undefined) {
    const map = readMap();
    if (map === undefined) {
      console.error(
        "There is no reach map or spine index. Make one with: bun run affected --map"
      );
      process.exitCode = 1;
      return;
    }
    index = await Effect.runPromise(saveSpilledReachIndex(map, SPINE_DIR));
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
  if (args.flag("run")) {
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
    runPicked(pickedReached);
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
const now = async ({ ask, byTest, checked, map }: Context) => {
  const explicitAgainst = args.option("against");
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
  /** What a changed file no test reached picks. */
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
  if (args.flag("run")) {
    runPicked(tests);
  }
};

/** Rebuilds the optional LsmSpine index when `--spine` is set, otherwise invalidates stale metadata. */
const syncSpilledReachIndex = async (map: ReachMap) => {
  if (args.flag("spine")) {
    await Effect.runPromise(saveSpilledReachIndex(map, SPINE_DIR));
  } else {
    rmSync(join(SPINE_DIR, "meta.json"), { force: true });
  }
};

const refreshMapChanged = async () => {
  const raw = readRawMap();
  if (raw === undefined) {
    console.log("No existing reach map found; running full map.");
    const full = mapReach();
    if ("refused" in full) {
      console.error(`\n${full.refused}`);
      process.exitCode = 1;
      return;
    }
    await Effect.runPromise(saveSpilledReachIndex(full, SPINE_DIR));
    console.log(
      `\nMapped ${full.tests.length} test files and checks at ${full.commit.slice(0, 7)}: ${Math.round(seconds(full.tests))} s in all (persisted LsmSpine index in out/reach/spine/).`
    );
    return;
  }
  const present = testFiles();
  const presentSet = new Set(present);
  const mappedSet = new Set(raw.tests.map((t) => t.test));
  const untraced = present.filter((t) => !mappedSet.has(t));
  const requestedRef = args.option("against");
  const baseRef =
    requestedRef ??
    (raw.commit && filesAt(raw.commit) !== undefined ? raw.commit : "HEAD");
  const changed = changedSince(baseRef);
  const toRetrace = new Set<string>(untraced);
  for (const file of changed) {
    if (presentSet.has(file)) {
      toRetrace.add(file);
    }
  }
  if (changed.length > 0) {
    const fullMap = readMap() ?? raw;
    const useFunctions = fullMap.tests.some((t) => t.functions !== undefined);
    const change = changeOf("refresh", changed, baseRef, fullMap, useFunctions);
    const lion = await Effect.runPromise(load(join(REPOSITORY, CORE)));
    const picked = await Effect.runPromise(pick(lion, fullMap, [change], []));
    for (const test of picked.tests.refresh ?? []) {
      if (presentSet.has(test)) {
        toRetrace.add(test);
      }
    }
  }
  const targets = [...toRetrace].sort();
  console.log(
    `Incremental reach map refresh since ${baseRef.slice(0, 7)}: ${changed.length} changed files, ${targets.length} test files to re-trace (${untraced.length} new).`
  );
  const merged = mapReachChanged(REPOSITORY, raw, targets);
  if ("refused" in merged) {
    console.error(`\n${merged.refused}`);
    process.exitCode = 1;
    return;
  }
  await syncSpilledReachIndex(merged);
  console.log(
    `\nIncrementally refreshed ${targets.length} of ${merged.tests.length} test files and checks at ${merged.commit.slice(0, 7)}: ${Math.round(seconds(merged.tests))} s in all.`
  );
};

const refreshMapOnly = async (onlyRaw: string) => {
  const raw = readRawMap();
  if (raw === undefined) {
    console.error(
      "There is no existing reach map to merge into. Make one first with: bun run affected --map"
    );
    process.exitCode = 1;
    return;
  }
  const present = testFiles();
  const { matched, unknown } = parseOnlyTargets(onlyRaw, present);
  if (unknown.length > 0 || matched.length === 0) {
    console.error(
      unknown.length > 0
        ? `Unknown or ambiguous test file(s) for --only: ${unknown.join(", ")}`
        : "No test files specified for --only."
    );
    process.exitCode = 1;
    return;
  }
  console.log(
    `Targeted reach map refresh for ${matched.length} test file(s) (preserving base commit ${raw.commit.slice(0, 7)}): ${matched.join(", ")}`
  );
  const merged = mapReachChanged(REPOSITORY, raw, matched, console.log, {
    preserveCommit: true,
  });
  if ("refused" in merged) {
    console.error(`\n${merged.refused}`);
    process.exitCode = 1;
    return;
  }
  await syncSpilledReachIndex(merged);
  console.log(
    `\nRefreshed ${matched.length} of ${merged.tests.length} test files and checks (base commit ${merged.commit.slice(0, 7)}): ${Math.round(seconds(merged.tests))} s in all.`
  );
};

const main = async () => {
  if (args.flag("status")) {
    const status = reachMapStatus();
    const describe = (
      label: string,
      info: ReturnType<typeof reachMapStatus>["local"]
    ) =>
      info === undefined
        ? `  ${label}: none`
        : `  ${label}: ${info.path} (commit ${info.commit.slice(0, 7)}, ${info.testCount} tests, updated ${new Date(info.mtimeMs).toISOString()})`;
    console.log(`Reach map status (active: ${status.active})`);
    console.log(describe("local", status.local));
    console.log(describe("shared", status.shared));
    if (status.active === "none") {
      process.exitCode = 1;
    }
    return;
  }
  if (args.flag("map")) {
    const onlyRaw = args.option("only");
    if (onlyRaw !== undefined) {
      await refreshMapOnly(onlyRaw);
      return;
    }
    if (args.flag("changed")) {
      await refreshMapChanged();
      return;
    }
    const map = mapReach();
    if ("refused" in map) {
      console.error(`\n${map.refused}`);
      process.exitCode = 1;
      return;
    }
    await Effect.runPromise(saveSpilledReachIndex(map, SPINE_DIR));
    console.log(
      `\nMapped ${map.tests.length} test files and checks at ${map.commit.slice(0, 7)}: ${Math.round(seconds(map.tests))} s in all (persisted LsmSpine index in out/reach/spine/).`
    );
    return;
  }
  if (args.flag("spine")) {
    await nowSpine();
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
  byFunctions = map.tests.some((t) => t.functions !== undefined);
  const lion = await Effect.runPromise(load(join(REPOSITORY, CORE)));
  const checked = MUTATIONS.map((mutation) =>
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
    byTest: new Map(map.tests.map((t) => [t.test, t])),
    checked,
    map,
  };
  const count = args.option("replay");
  if (args.flag("check")) {
    await check(context);
  } else if (count === undefined) {
    await now(context);
  } else {
    await replay(context, count);
  }
};

if (import.meta.main) {
  await main();
}
