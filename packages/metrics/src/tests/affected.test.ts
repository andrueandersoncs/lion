import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { parseAffectedArgs } from "../../affected.ts";
import {
  buildLockReverseGraph,
  type Change,
  type Checked,
  classifyMergeFiles,
  classifyScopedRootChange,
  isNonRuntimeRootFile,
  isRuntimeRootFile,
  lockPackageSegments,
  matchesRepositoryScope,
  NON_RUNTIME_ROOT_FILES,
  pick,
  READS_SCOPE_MAP,
  type Reached,
  type ReachMap,
  reachableWorkspacesForLockKey,
  readWorkingTreeEntry,
  resolveScopedNewFileConsumers,
} from "../affected.ts";
import {
  type AffectedCheckTiming,
  canonicalCheckKey,
  extractFailureHighlights,
  findRuntimeFilesMissingDocs,
  formatAffectedTimingSummary,
  formatParallelProgress,
  formatReachMapHealth,
  formatReachMapStatus,
  PRECOMMIT_DOCS_CHECK,
  planPackageRuns,
  preVerifiedChecksForTree,
  runWithConcurrency,
  selectAffectedConcurrency,
  selectContentionTimeoutScale,
  selectRefreshTargets,
  selectVitestMaxWorkers,
} from "../affected-cli.ts";
import { LION, pathsOf } from "../at-risk.ts";
import { load } from "../lion.ts";
import {
  type CommandInvocation,
  findReachIsolationViolations,
  findTestStragglers,
  findUnmappedDiskTests,
  findUntracedTests,
  knownFilesForMap,
  loadScaledTimeout,
  mergeReachMap,
  type PackageCheckpoint,
  type PackageTestSpec,
  parseOnlyTargets,
  partitionPackageTasks,
  partitionPickedForAutoTrace,
  reachedOf,
  refusedMap,
  repositoryPath,
  scaleTestTimeout,
  selectPackagesToTrace,
  sourceOf,
  testFiles,
  testScript,
  touchesRepository,
  withTestFiles,
  writeFileAtomic,
} from "../reach.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  extractVitestJsonFailures,
  formatCommandFailureTail,
  formatVitestFailureReport,
} from "../vitest-failures.ts";
import { between, element, word } from "./generators.ts";

/** The evaluator of the working tree, loaded once. */
const lion = Effect.runPromise(load(join(REPOSITORY, CORE)));

const TESTS = [
  "packages/a/src/tests/one.test.ts",
  "packages/a/src/tests/two.test.ts",
  "packages/b/src/tests/three.test.ts",
];

/** Files a change can touch: sources, a package's own file, docs, root files, hooks, and the tests. */
const FILES = [
  "packages/a/src/x.ts",
  "packages/a/src/y.ts",
  "packages/a/package.json",
  "packages/b/src/z.ts",
  "packages/c/src/w.ts",
  "docs/page.md",
  "bun.lock",
  "biome.jsonc",
  ".gitignore",
  ".husky/pre-commit",
  "CHANGELOG.md",
  "biome.jsonc",
  ".gitignore",
  ...TESTS,
];

const boolean = Arbitrary.schema(Schema.Boolean);

/** Some of the items, each kept or left out. */
const someOf = <A>(items: readonly A[]) =>
  Arbitrary.map(
    Arbitrary.array(boolean, {
      maxLength: items.length,
      minLength: items.length,
    }),
    (keep) => items.filter((_, at) => keep[at] === true)
  );

/** Some of the items, at least one. */
const oneOrMore = <A>(items: readonly A[]) =>
  Arbitrary.map(
    Arbitrary.all({ at: between(0, items.length - 1), more: someOf(items) }),
    ({ at, more }) => [...new Set([items[at] as A, ...more])]
  );

const reached = (test: string): Arbitrary.Arbitrary<Reached> =>
  Arbitrary.map(
    Arbitrary.all({
      packages: someOf(["packages/a", "packages/b", "packages/c"]),
      reaches: someOf(FILES),
      repository: Arbitrary.map(between(0, 5), (n) => n === 0),
      seconds: between(0, 30),
    }),
    (r) => ({
      ...r,
      package: test.split("/").slice(0, 2).join("/"),
      test,
    })
  );

const map: Arbitrary.Arbitrary<ReachMap> = Arbitrary.map(
  Arbitrary.all({
    a: reached(TESTS[0] as string),
    b: reached(TESTS[1] as string),
    c: reached(TESTS[2] as string),
    kept: oneOrMore([0, 1, 2]),
  }),
  ({ a, b, c, kept }) => ({
    commit: "c0",
    tests: kept.map((at) => [a, b, c][at] as Reached),
  })
);

/** Changes of one to three files each, so a single rule often decides what one picks. */
const changes: Arbitrary.Arbitrary<Change[]> = Arbitrary.map(
  Arbitrary.array(
    Arbitrary.array(element(FILES), { maxLength: 3, minLength: 1 }),
    { maxLength: 3, minLength: 1 }
  ),
  (lists) =>
    lists.map((files, at) => ({
      files: [...new Set(files)],
      id: `change ${at}`,
    }))
);

const mutations: Arbitrary.Arbitrary<Checked[]> = Arbitrary.map(
  Arbitrary.array(
    Arbitrary.all({ file: between(0, FILES.length - 1), tests: someOf(TESTS) }),
    { maxLength: 3 }
  ),
  (list) =>
    list.map(({ file, tests }, at) => ({
      file: FILES[file] as string,
      name: `mutation ${at}`,
      tests,
    }))
);

const NAMES = ["f", "g", "h"];
const SCRIPTS = FILES.filter((f) => f.endsWith(".ts"));

/** A test that ran some named functions of the scripts it reached. */
const withFunctions = (
  r: Arbitrary.Arbitrary<Reached>
): Arbitrary.Arbitrary<Reached> =>
  Arbitrary.map(
    Arbitrary.all({
      r,
      ran: someOf(SCRIPTS.flatMap((f) => NAMES.map((n) => [f, n] as const))),
    }),
    ({ r: test, ran }) => ({
      ...test,
      functions: ran.filter(([f]) => test.reaches.includes(f)),
    })
  );

const functionMap: Arbitrary.Arbitrary<ReachMap> = Arbitrary.map(
  Arbitrary.all({
    a: withFunctions(reached(TESTS[0] as string)),
    b: withFunctions(reached(TESTS[1] as string)),
    c: withFunctions(reached(TESTS[2] as string)),
    kept: oneOrMore([0, 1, 2]),
  }),
  ({ a, b, c, kept }) => ({
    commit: "c0",
    tests: kept.map((at) => [a, b, c][at] as Reached),
  })
);

/** Changes read by function: a script is changed whole, or in some of its named functions. */
const functionChanges: Arbitrary.Arbitrary<Change[]> = Arbitrary.map(
  Arbitrary.all({
    lists: changes,
    names: Arbitrary.array(someOf(NAMES), { maxLength: 12, minLength: 12 }),
  }),
  ({ lists, names }) =>
    lists.map((change, at) => {
      const read = change.files.map((f, k) => ({
        f,
        names: f.endsWith(".ts") ? (names[(at * 3 + k) % 12] ?? []) : [],
        whole:
          !f.endsWith(".ts") || (names[(at * 3 + k) % 12] ?? []).length === 3,
      }));
      return {
        ...change,
        functions: read.flatMap((x) =>
          x.whole ? [] : x.names.map((n) => [x.f, n] as const)
        ),
        whole: read.filter((x) => x.whole).map((x) => x.f),
      };
    })
);

/** Mutations whose text is in some named functions of their file, or in none. */
const functionMutations: Arbitrary.Arbitrary<Checked[]> = Arbitrary.map(
  Arbitrary.all({
    list: mutations,
    names: Arbitrary.array(someOf(NAMES), { maxLength: 3, minLength: 3 }),
  }),
  ({ list, names }) =>
    list.map((x, at) => ({
      ...x,
      functions:
        x.file.endsWith(".ts") && (names[at] ?? []).length > 0
          ? (names[at] ?? [])
          : ("whole" as const),
    }))
);

/** A mutation as a change read by function, when its functions are known. */
const functionsOfMutation = (x: Checked) => {
  if (x.functions === undefined) {
    return {};
  }
  return x.functions === "whole"
    ? { functions: [], whole: [x.file] }
    : { functions: x.functions.map((n) => [x.file, n] as const), whole: [] };
};

/** What the rules should pick, written without them. */
const model = (
  m: ReachMap,
  asked: readonly Change[],
  all: readonly Checked[],
  asMutations: readonly Checked[]
) => {
  const packages = new Set(m.tests.flatMap((t) => [t.package, ...t.packages]));
  const inPackage = (f: string) =>
    [...packages].filter((p) => f.startsWith(`${p}/`));
  const reachedBy = (t: Reached, f: string) =>
    t.reaches.includes(f) || inPackage(f).some((p) => t.packages.includes(p));
  const unmapped = (f: string) => !m.tests.some((t) => reachedBy(t, f));
  // A change read by function: the names it touches in each file it does
  // not change whole. A function no test ran is read as its whole file.
  const touches = (change: Change, t: Reached, f: string) => {
    if (change.functions === undefined || change.whole === undefined) {
      return t.reaches.includes(f);
    }
    if (change.whole.includes(f)) {
      return t.reaches.includes(f);
    }
    return change.functions
      .filter(([file]) => file === f)
      .some(
        ([, n]) =>
          (t.functions ?? []).some(([g, k]) => g === f && k === n) ||
          (!m.tests.some((u) =>
            (u.functions ?? []).some(([g, k]) => g === f && k === n)
          ) &&
            t.reaches.includes(f))
      );
  };
  const picksIn = (change: Change, t: Reached, f: string) =>
    touches(change, t, f) ||
    inPackage(f).some((p) => t.packages.includes(p)) ||
    t.repository ||
    f === t.test ||
    (unmapped(f) &&
      (inPackage(f).includes(t.package) ||
        !(f.includes("/") || isNonRuntimeRootFile(f))));
  const every: Change[] = [
    ...asked,
    ...asMutations.map((x) => ({
      files: [x.file],
      id: x.name,
      ...functionsOfMutation(x),
    })),
  ];
  const tests: Record<string, string[]> = {};
  const mutationsOf: Record<string, string[]> = {};
  const unmappedOf: Record<string, string[]> = {};
  for (const change of every) {
    const picked = m.tests
      .filter((t) => change.files.some((f) => picksIn(change, t, f)))
      .map((t) => t.test);
    const set = (list: string[]) => [...new Set(list)].sort();
    if (picked.length > 0) {
      tests[change.id] = set([...(tests[change.id] ?? []), ...picked]);
    }
    const hit = all
      .filter(
        (x) =>
          change.files.includes(x.file) ||
          x.tests.some((t) => picked.includes(t))
      )
      .map((x) => x.name);
    if (hit.length > 0) {
      mutationsOf[change.id] = set([...(mutationsOf[change.id] ?? []), ...hit]);
    }
    const lost = change.files.filter(unmapped);
    if (lost.length > 0) {
      unmappedOf[change.id] = set([...(unmappedOf[change.id] ?? []), ...lost]);
    }
  }
  const unsound = asMutations.flatMap((x) =>
    x.tests
      .filter((t) => !(tests[x.name] ?? []).includes(t))
      .map((t) => [x.name, t] as const)
  );
  return { mutations: mutationsOf, tests, unmapped: unmappedOf, unsound };
};

describe("the checks a change can reach", () => {
  it.effect.prop(
    "are what a plain model of the reach map, the changes, and the mutations picks",
    { asked: changes, kept: someOf([0, 1, 2]), m: map, ms: mutations },
    ({ asked, kept, m, ms }) =>
      Effect.gen(function* () {
        const asMutations = ms.filter((_, at) => kept.includes(at));
        const got = yield* pick(
          yield* Effect.promise(() => lion),
          m,
          asked,
          ms,
          asMutations
        );
        const expected = model(m, asked, ms, asMutations);
        expect(got.tests).toEqual(expected.tests);
        expect(got.mutations).toEqual(expected.mutations);
        expect(got.unmapped).toEqual(expected.unmapped);
        expect([...got.unsound].map((r) => r.join(" ")).sort()).toEqual(
          expected.unsound.map((r) => r.join(" ")).sort()
        );
      }),
    { arbitrary: { runs: 200 } }
  );

  it.effect.prop(
    "read by function, are what the plain model picks: a test that ran a changed function, or reached a file whose changed function no test ran",
    {
      asked: functionChanges,
      kept: someOf([0, 1, 2]),
      m: functionMap,
      ms: functionMutations,
    },
    ({ asked, kept, m, ms }) =>
      Effect.gen(function* () {
        const asMutations = ms.filter((_, at) => kept.includes(at));
        const got = yield* pick(
          yield* Effect.promise(() => lion),
          m,
          asked,
          ms,
          asMutations
        );
        const expected = model(m, asked, ms, asMutations);
        expect(got.tests).toEqual(expected.tests);
        expect(got.mutations).toEqual(expected.mutations);
        expect(got.unmapped).toEqual(expected.unmapped);
        expect([...got.unsound].map((r) => r.join(" ")).sort()).toEqual(
          expected.unsound.map((r) => r.join(" ")).sort()
        );
      }),
    { arbitrary: { runs: 200 } }
  );
});

/** A path of words, such as `src/logic/weights`. */
const path = Arbitrary.map(
  Arbitrary.array(word, { maxLength: 4, minLength: 1 }),
  (words) => words.join("/")
);

const RULES = ["r1", "r2", "r3"];
const CASES = ["c1", "c2", "c3"];
const PROTECTED = [...FILES, "packages/a", "packages/a/src", "docs", "."];

describe("the rules a change puts at risk", () => {
  it.effect.prop(
    "are the rules whose probes read a path the change touched, a file, a folder above it, or the whole repository, as a plain model says",
    {
      asked: changes,
      m: map,
      predicts: Arbitrary.array(
        Arbitrary.all({ c: element(CASES), r: element(RULES) }),
        { maxLength: 5 }
      ),
      reads: Arbitrary.array(
        Arbitrary.all({ c: element(CASES), p: element(PROTECTED) }),
        { maxLength: 5 }
      ),
    },
    ({ asked, m, predicts, reads }) =>
      Effect.gen(function* () {
        const got = yield* pick(
          yield* Effect.promise(() => lion),
          m,
          asked,
          [],
          [],
          {
            predicts: predicts.map(({ c, r }) => [r, c] as const),
            reads: reads.map(({ c, p }) => [c, p] as const),
          }
        );
        const under = (f: string, path: string) =>
          f === path || path === "." || f.startsWith(`${path}/`);
        const expected: Record<string, string[]> = {};
        for (const change of asked) {
          const rules = predicts
            .filter(({ c }) =>
              reads.some(
                (read) =>
                  read.c === c && change.files.some((f) => under(f, read.p))
              )
            )
            .map(({ r }) => r);
          if (rules.length > 0) {
            expected[change.id] = [...new Set(rules)].sort();
          }
        }
        expect(got.atRisk).toEqual(expected);
      }),
    { arbitrary: { runs: 150 } }
  );

  it.prop(
    "are protected by the paths a probe names, a command as the folder it runs in, and Lion itself where it names none",
    {
      calls: Arbitrary.array(
        Arbitrary.all({
          kind: element(["repo/read", "repo/json", "repo/files", "repo/run"]),
          name: element(["a.json", "docs", "check"]),
          quoted: Arbitrary.schema(Schema.Boolean),
        }),
        { maxLength: 4 }
      ),
    },
    ({ calls }) => {
      const program = [
        "begin",
        ...calls.map(({ kind, name, quoted }) => [
          kind,
          quoted ? ["quote", name] : name,
        ]),
      ];
      const commands = { check: { cwd: "packages/history" } };
      const pathOf = (kind: string, name: string) => {
        if (kind !== "repo/run") {
          return name;
        }
        return name === "check" ? "packages/history" : ".";
      };
      const expected = calls.map(({ kind, name }) => pathOf(kind, name));
      expect(pathsOf(program, commands)).toStrictEqual(
        expected.length === 0 ? [LION] : [...new Set(expected)].sort()
      );
    }
  );
});

const IN_SRC = /\/src\//;
const TEST_NAME = /\.test\.tsx?$/;

/** Test files there can be now: the mapped ones, and two written after the map. */
const NOW = [
  ...TESTS,
  "packages/a/src/tests/four.test.ts",
  "packages/c/src/tests/five.test.ts",
];

describe("a file the map's commit did not hold", () => {
  it.effect.prop(
    "picks every test of its package, or every test at the root, as a file no test reached does, read a file at a time or by function, and nothing picked without it is lost",
    {
      byFile: Arbitrary.all({ asked: changes, m: map }),
      byFunction: Arbitrary.all({ asked: functionChanges, m: functionMap }),
      held: someOf(FILES),
      read: element(["file", "function"]),
    },
    ({ byFile, byFunction, held, read }) =>
      Effect.gen(function* () {
        const { asked, m } = read === "file" ? byFile : byFunction;
        const evaluator = yield* Effect.promise(() => lion);
        const got = yield* pick(evaluator, { ...m, files: held }, asked, []);
        const before = yield* pick(evaluator, m, asked, []);
        for (const change of asked) {
          const picked = got.tests[change.id] ?? [];
          expect(picked).toEqual(
            expect.arrayContaining([...(before.tests[change.id] ?? [])])
          );
          for (const file of change.files.filter((f) => !held.includes(f))) {
            const atRoot = !(file.includes("/") || isNonRuntimeRootFile(file));
            const mine = m.tests
              .filter((t) => atRoot || file.startsWith(`${t.package}/`))
              .map((t) => t.test);
            expect(picked).toEqual(expect.arrayContaining(mine));
          }
        }
      }),
    { arbitrary: { runs: 150 } }
  );
});

describe("the test files there are now", () => {
  it.effect.prop(
    "a test file the map lacks is picked for every change, as slow as the slowest mapped test of its package, and the mapped tests are picked as the map says",
    { asked: changes, m: map, now: someOf(NOW) },
    ({ asked, m, now }) =>
      Effect.gen(function* () {
        const evaluator = yield* Effect.promise(() => lion);
        const got = yield* pick(evaluator, withTestFiles(m, now), asked, []);
        const mapped = yield* pick(evaluator, m, asked, []);
        const lacked = now.filter((t) => !m.tests.some((r) => r.test === t));
        const seconds = (tests: readonly Reached[]) =>
          Math.max(0, ...tests.map((t) => t.seconds));
        for (const test of lacked) {
          const folder = test.split("/").slice(0, 2).join("/");
          const mine = m.tests.filter((t) => t.package === folder);
          expect(
            withTestFiles(m, now).tests.find((t) => t.test === test)?.seconds
          ).toBe(seconds(mine.length > 0 ? mine : m.tests));
        }
        for (const change of asked) {
          expect(got.tests[change.id] ?? []).toStrictEqual(
            [...new Set([...(mapped.tests[change.id] ?? []), ...lacked])].sort()
          );
        }
      }),
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "are the .test.ts and .test.tsx files under each package's src, and no other file",
    {
      files: Arbitrary.array(
        Arbitrary.all({
          folder: element([
            "src",
            "src/tests",
            "src/a/tests",
            "e2e",
            "src/node_modules/x",
          ]),
          name: word,
          pkg: element(["a", "b"]),
          suffix: element([
            ".test.ts",
            ".test.tsx",
            ".ts",
            ".spec.ts",
            ".test.js",
          ]),
        }),
        { maxLength: 6 }
      ),
    },
    ({ files }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-tests-"));
      try {
        mkdirSync(join(root, "packages"));
        const paths = [
          ...new Set(
            files.map(
              (f) => `packages/${f.pkg}/${f.folder}/${f.name}${f.suffix}`
            )
          ),
        ];
        for (const path of paths) {
          mkdirSync(join(root, path, ".."), { recursive: true });
          writeFileSync(join(root, path), "");
        }
        expect(testFiles(root)).toStrictEqual(
          paths
            .filter(
              (p) =>
                IN_SRC.test(p) &&
                !p.includes("node_modules") &&
                TEST_NAME.test(p)
            )
            .sort()
        );
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    }
  );
});

describe("the reach map", () => {
  it.prop(
    "is refused when a package's tests failed, naming every such package, and written when all passed",
    {
      runs: Arbitrary.array(Arbitrary.all({ folder: path, passed: boolean }), {
        maxLength: 5,
      }),
    },
    ({ runs }) => {
      const refused = refusedMap(runs);
      const failed = runs.filter((run) => !run.passed);
      expect(refused === undefined).toBe(failed.length === 0);
      for (const run of failed) {
        expect(refused).toContain(run.folder);
      }
    }
  );

  it.prop(
    "keeps a path inside the repository, from a path or a file URL, and leaves out the rest",
    {
      // Capitalized, so no path can climb back into the root through a
      // folder of its own name: the root's folders are lowercase.
      at: Arbitrary.map(path, (p) => `F${p}`),
      root: path,
      url: boolean,
      where: element(["", "node_modules/", "out/", "../"]),
    },
    ({ at, root, url, where }) => {
      const absolute = `/${root}/${where}${at}`;
      const location = url ? `file://${absolute}?v=1` : absolute;
      expect(repositoryPath(`/${root}`, location)).toBe(
        where === "" ? at : undefined
      );
    }
  );

  it.prop(
    "reads a built file as the source of its name when there is one, and as its package when not",
    { at: path, exists: boolean, name: word },
    ({ at, exists, name }) => {
      const source = `packages/${name}/src/${at}.ts`;
      expect(
        sourceOf(
          `packages/${name}/dist/${at}.mjs`,
          (p) => exists && p === source
        )
      ).toEqual(exists ? { file: source } : { package: `packages/${name}` });
      expect(sourceOf(source, () => false)).toEqual({ file: source });
    }
  );

  it.prop(
    "splits a test script into its vitest run and its other commands",
    {
      at: between(0, 3),
      commands: Arbitrary.array(
        Arbitrary.map(
          Arbitrary.array(word, { maxLength: 3, minLength: 1 }),
          (w) => w.join(" ")
        ),
        { maxLength: 3 }
      ),
      vitest: boolean,
    },
    ({ at, commands, vitest }) => {
      const parts = [...commands];
      if (vitest) {
        parts.splice(Math.min(at, parts.length), 0, "vitest run");
      }
      const others = commands.filter((c) => c !== "vitest run");
      expect(testScript(parts.join(" && "))).toEqual({
        commands: others,
        vitest: vitest || commands.includes("vitest run"),
      });
    }
  );

  it.prop(
    "merges refreshed test records while preserving untouched present tests and command checks and pruning deleted tests",
    {
      commit: word,
      existing: map,
      keepCmd: boolean,
      present: someOf(NOW),
      retraceA: reached(TESTS[0] as string),
      retraceNew: reached(NOW[3] as string),
      updateA: boolean,
      updateNew: boolean,
    },
    ({
      commit,
      existing,
      keepCmd,
      present,
      retraceA,
      retraceNew,
      updateA,
      updateNew,
    }) => {
      const cmdEntry: Reached = {
        package: "packages/history",
        packages: [],
        reaches: [],
        repository: true,
        seconds: 2,
        test: "packages/history: bun run check",
      };
      const base: ReachMap = {
        commit: existing.commit,
        tests: keepCmd ? [...existing.tests, cmdEntry] : existing.tests,
      };
      const updated: Reached[] = [
        ...(updateA ? [{ ...retraceA, seconds: retraceA.seconds + 1 }] : []),
        ...(updateNew ? [retraceNew] : []),
      ];
      const presentSet = new Set(present);
      const merged = mergeReachMap(base, updated, presentSet, commit);

      expect(merged.commit).toBe(commit);
      // Sorted by test name ascending
      const names = merged.tests.map((t) => t.test);
      expect(names).toStrictEqual([...names].sort());
      // Non-file command checks are always preserved
      expect(merged.tests.some((t) => t.test === cmdEntry.test)).toBe(keepCmd);
      // Deleted test files are pruned
      for (const entry of merged.tests) {
        if (!entry.test.includes(": ")) {
          expect(presentSet.has(entry.test)).toBe(true);
        }
      }
      // Updated present entries overwrite prior entries; untouched present entries remain intact
      const updatedByTest = new Map(updated.map((u) => [u.test, u]));
      for (const entry of base.tests) {
        if (!(entry.test.includes(": ") || presentSet.has(entry.test))) {
          expect(
            merged.tests.find((t) => t.test === entry.test)
          ).toBeUndefined();
          continue;
        }
        const expected = updatedByTest.get(entry.test) ?? entry;
        expect(merged.tests.find((t) => t.test === entry.test)).toEqual(
          expected
        );
      }
      if (updateNew && presentSet.has(retraceNew.test)) {
        expect(merged.tests.find((t) => t.test === retraceNew.test)).toEqual(
          retraceNew
        );
      }
    }
  );

  it.prop(
    "partitions non-Vitest package commands ahead of Vitest folders in deterministic sorted order",
    {
      specs: Arbitrary.array(
        Arbitrary.all({
          commands: Arbitrary.array(word, { maxLength: 2 }),
          folder: element(["packages/a", "packages/b", "packages/c"]),
          vitest: boolean,
        }),
        { maxLength: 5 }
      ),
    },
    ({ specs }) => {
      const uniqueSpecs: PackageTestSpec[] = [
        ...new Map(specs.map((s) => [s.folder, s])).values(),
      ];
      const { commands, vitestFolders } = partitionPackageTasks(uniqueSpecs);
      const sorted = [...uniqueSpecs].sort(
        (a, b) => Number(a.folder > b.folder) - Number(a.folder < b.folder)
      );
      expect(vitestFolders).toStrictEqual(
        sorted.filter((s) => s.vitest).map((s) => s.folder)
      );
      expect(commands).toStrictEqual(
        sorted.flatMap((s) =>
          s.commands.map((command) => ({ command, folder: s.folder }))
        )
      );
    }
  );

  it.prop(
    "readWorkingTreeEntry returns symlink targets (including directory symlinks), file contents, and undefined for directories or missing paths",
    {
      body: word,
      dirName: word,
      fileName: word,
      linkName: word,
    },
    ({ body, dirName, fileName, linkName }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-affected-entry-"));
      try {
        const dirPath = join(root, `dir-${dirName}`);
        const filePath = join(root, `file-${fileName}.txt`);
        const dirLinkPath = join(root, `link-dir-${linkName}`);
        const missingPath = join(root, `missing-${fileName}`);
        mkdirSync(dirPath, { recursive: true });
        writeFileSync(filePath, body, "utf8");
        symlinkSync(`dir-${dirName}`, dirLinkPath);

        expect(readWorkingTreeEntry(filePath)).toBe(body);
        expect(readWorkingTreeEntry(dirLinkPath)).toBe(`dir-${dirName}`);
        expect(readWorkingTreeEntry(dirPath)).toBeUndefined();
        expect(readWorkingTreeEntry(missingPath)).toBeUndefined();
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    }
  );

  it.prop(
    "reuses same-commit passing package checkpoints only when resume is enabled",
    {
      commit: word,
      otherCommit: word,
      resume: boolean,
      sameCommitA: boolean,
      sameCommitB: boolean,
      traceA: reached(TESTS[0] as string),
      traceB: reached(TESTS[2] as string),
    },
    ({
      commit,
      otherCommit,
      resume,
      sameCommitA,
      sameCommitB,
      traceA,
      traceB,
    }) => {
      const staleCommit =
        otherCommit === commit ? `${commit}-old` : otherCommit;
      const checkpoints = new Map<string, PackageCheckpoint>([
        [
          "packages/a",
          {
            commit: sameCommitA ? commit : staleCommit,
            folder: "packages/a",
            reached: [traceA],
          },
        ],
        [
          "packages/b",
          {
            commit: sameCommitB ? commit : staleCommit,
            folder: "packages/b",
            reached: [traceB],
          },
        ],
      ]);
      const folders = ["packages/a", "packages/b", "packages/c"];
      const { reusable, toTrace } = selectPackagesToTrace(
        folders,
        checkpoints,
        commit,
        resume
      );
      if (!resume) {
        expect(reusable).toStrictEqual([]);
        expect(toTrace).toStrictEqual(folders);
        return;
      }
      expect(toTrace.includes("packages/a")).toBe(!sameCommitA);
      expect(toTrace.includes("packages/b")).toBe(!sameCommitB);
      expect(toTrace.includes("packages/c")).toBe(true);
      expect(reusable.some((r) => r.test === traceA.test)).toBe(sameCommitA);
      expect(reusable.some((r) => r.test === traceB.test)).toBe(sameCommitB);
    }
  );

  it.prop(
    "scales explicit per-test timeouts only when LION_TRACE_TIMEOUT_SCALE exceeds 1",
    {
      baseMs: between(1000, 300_000),
      scale: between(0, 6),
    },
    ({ baseMs, scale }) => {
      expect(scaleTestTimeout(baseMs, {})).toBe(baseMs);
      expect(
        scaleTestTimeout(baseMs, { LION_TRACE_TIMEOUT_SCALE: String(scale) })
      ).toBe(scale > 1 ? Math.round(baseMs * scale) : baseMs);
    }
  );

  it.prop(
    "selectRefreshTargets collects untraced, changed, and picked present tests without deleted paths and formatReachMapStatus reports active state",
    {
      changed: someOf(FILES),
      mapped: someOf(NOW),
      picked: someOf(NOW),
      present: someOf(NOW),
    },
    ({ changed, mapped, picked, present }) => {
      const mappedSet = new Set(mapped);
      const presentSet = new Set(present);
      const { targets, untracedCount } = selectRefreshTargets(
        present,
        mappedSet,
        changed,
        picked
      );
      expect(untracedCount).toBe(
        present.filter((t) => !mappedSet.has(t)).length
      );
      const expected = [
        ...new Set([
          ...present.filter((t) => !mappedSet.has(t)),
          ...changed.filter((f) => presentSet.has(f)),
          ...picked.filter((t) => presentSet.has(t)),
        ]),
      ].sort();
      expect(targets).toStrictEqual(expected);

      const lines = formatReachMapStatus({
        active: "none",
        local: undefined,
        shared: undefined,
      });
      expect(lines[0]).toContain("active: none");
    }
  );

  it.prop(
    "classifies root Markdown and lint/editor configs as non-runtime root files while keeping bun.lock and package.json runtime-global",
    {
      config: element([
        "biome.jsonc",
        ".editorconfig",
        ".gitignore",
        ".prettierignore",
        "CHANGELOG.md",
        "README.md",
      ]),
      runtimeRoot: element(["bun.lock", "package.json", "tsconfig.json"]),
      nested: element(["packages/a/biome.jsonc", "docs/README.md"]),
    },
    ({ config, nested, runtimeRoot }) => {
      expect(isNonRuntimeRootFile(config)).toBe(true);
      expect(isNonRuntimeRootFile(runtimeRoot)).toBe(false);
      expect(isNonRuntimeRootFile(nested)).toBe(false);
    }
  );

  it.effect.prop(
    "plans per-package runs deterministically and executes runWithConcurrency within the concurrency bound while preserving order",
    {
      items: Arbitrary.array(between(1, 50), { maxLength: 10, minLength: 1 }),
      limit: between(1, 4),
      m: map,
    },
    ({ items, limit, m }) =>
      Effect.promise(async () => {
        const plans = planPackageRuns([
          ...m.tests,
          {
            package: "packages/history",
            packages: [],
            reaches: [],
            repository: true,
            seconds: 1,
            test: "packages/history: bun run check",
          },
        ]);
        const folders = plans.map((p) => p.folder);
        expect(folders).toStrictEqual([...folders].sort());
        expect(
          plans.find((p) => p.folder === "packages/history")?.commands
        ).toStrictEqual([["sh", "-c", "bun run check"]]);

        let active = 0;
        let peak = 0;
        const results = await runWithConcurrency(items, limit, async (n) => {
          active += 1;
          peak = Math.max(peak, active);
          await Promise.resolve();
          active -= 1;
          return n * 2;
        });
        expect(results).toStrictEqual(items.map((n) => n * 2));
        expect(peak).toBeLessThanOrEqual(limit);
      }),
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "parseOnlyTargets resolves exact paths, ./ prefixes, and unique suffixes while flagging unknown or ambiguous entries",
    {
      picked: someOf(TESTS),
      prefixDot: boolean,
      unknowns: Arbitrary.array(word, { maxLength: 3 }),
      useSuffix: boolean,
    },
    ({ picked, prefixDot, unknowns, useSuffix }) => {
      const presentWithCollision = [
        ...TESTS,
        "packages/c/src/tests/shared.test.ts",
        "packages/d/src/tests/shared.test.ts",
      ];
      const formattedPicked = picked.map((path) => {
        const base = useSuffix ? (path.split("/").at(-1) ?? path) : path;
        return prefixDot ? `./${base}` : base;
      });
      const safeUnknowns = unknowns.map((u) => `missing-${u}.test.ts`);
      const raw = [
        ...formattedPicked,
        ...formattedPicked.slice(0, 1),
        ...safeUnknowns,
        "shared.test.ts",
      ].join(", ");
      const result = parseOnlyTargets(raw, presentWithCollision);

      expect(result.matched).toStrictEqual([...new Set(picked)].sort());
      expect(result.unknown).toStrictEqual([...safeUnknowns, "shared.test.ts"]);
    }
  );

  it.prop(
    "loadScaledTimeout keeps baseMs when load <= cpus, is monotonic in load, and stays within [baseMs, ceil(baseMs * maxScale)]",
    {
      baseMs: between(1000, 600_000),
      cpuCount: between(1, 64),
      loadA: between(0, 250),
      loadB: between(0, 250),
      maxScale: between(1, 5),
    },
    ({ baseMs, cpuCount, loadA, loadB, maxScale }) => {
      const low = Math.min(loadA, loadB);
      const high = Math.max(loadA, loadB);
      const tLow = loadScaledTimeout(baseMs, low, cpuCount, maxScale);
      const tHigh = loadScaledTimeout(baseMs, high, cpuCount, maxScale);
      const upper = Math.ceil(baseMs * maxScale);

      expect(tLow).toBeGreaterThanOrEqual(baseMs);
      expect(tLow).toBeLessThanOrEqual(upper);
      expect(tHigh).toBeGreaterThanOrEqual(tLow);
      expect(tHigh).toBeLessThanOrEqual(upper);
      if (low <= cpuCount) {
        expect(tLow).toBe(baseMs);
      }
      if (high >= cpuCount * maxScale) {
        expect(tHigh).toBe(upper);
      }
    }
  );

  it.prop(
    "marks repository true only when a git invocation targets the repository or its git common dir, never for isolated temp-folder git calls",
    {
      commonSub: word,
      gitCommand: element(["git", "/usr/bin/git", "node", "bun"]),
      mode: element([
        "cwd-outside",
        "cwd-inside",
        "cwd-common",
        "flag-C-inside",
        "flag-C-outside",
        "flag-git-dir-inside",
        "flag-work-tree-common",
        "positional-inside",
        "env-inside",
        "env-common",
        "env-decoy",
        "shell-outside",
        "shell-redirect",
        "shell-inside",
        "legacy-no-invocations",
      ]),
      repoSub: word,
      tempName: word,
    },
    ({ commonSub, gitCommand, mode, repoSub, tempName }) => {
      const root = `/workspace/repo-${repoSub}`;
      const commonDir = `/shared-git/${commonSub}.git`;
      const tempDir = `/tmp/isolated-${tempName}`;
      const decoyDir = `/tmp/decoy-${tempName}/.git`;
      const isGit = gitCommand === "git" || gitCommand === "/usr/bin/git";

      if (mode === "legacy-no-invocations") {
        const traced = {
          commands: [gitCommand],
          read: [],
          scripts: [],
          test: `${root}/packages/a/src/tests/t.test.ts`,
        };
        const expected = gitCommand === "git";
        expect(touchesRepository(root, traced, commonDir)).toBe(expected);
        expect(
          reachedOf(root, "packages/a", traced, 1, () => false, commonDir)
            .repository
        ).toBe(expected);
        return;
      }

      const cases: Record<
        Exclude<typeof mode, "legacy-no-invocations">,
        {
          readonly expected: boolean;
          readonly invocation: CommandInvocation;
        }
      > = {
        "cwd-common": {
          expected: isGit,
          invocation: {
            args: ["rev-parse", "--git-dir"],
            command: gitCommand,
            cwd: commonDir,
          },
        },
        "cwd-inside": {
          expected: isGit,
          invocation: {
            args: ["rev-parse", "HEAD"],
            command: gitCommand,
            cwd: `${root}/packages/history`,
          },
        },
        "cwd-outside": {
          expected: false,
          invocation: {
            args: ["init", "-q"],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "env-common": {
          expected: isGit,
          invocation: {
            args: ["status"],
            command: gitCommand,
            cwd: tempDir,
            gitEnv: { GIT_COMMON_DIR: commonDir },
          },
        },
        "env-decoy": {
          expected: false,
          invocation: {
            args: ["status"],
            command: gitCommand,
            cwd: tempDir,
            gitEnv: {
              GIT_DIR: decoyDir,
              GIT_INDEX_FILE: `${decoyDir}/index`,
            },
          },
        },
        "env-inside": {
          expected: isGit,
          invocation: {
            args: ["status"],
            command: gitCommand,
            cwd: tempDir,
            gitEnv: { GIT_DIR: `${root}/.git` },
          },
        },
        "flag-C-inside": {
          expected: isGit,
          invocation: {
            args: ["-C", root, "status"],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "flag-C-outside": {
          expected: false,
          invocation: {
            args: ["-C", decoyDir, "status"],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "flag-git-dir-inside": {
          expected: isGit,
          invocation: {
            args: [`--git-dir=${root}/.git`, "status"],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "flag-work-tree-common": {
          expected: isGit,
          invocation: {
            args: ["--work-tree", commonDir, "status"],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "positional-inside": {
          expected: isGit,
          invocation: {
            args: ["clone", root, `${tempDir}/clone`],
            command: gitCommand,
            cwd: tempDir,
          },
        },
        "shell-inside": {
          expected: isGit,
          invocation: {
            command: `${gitCommand} status`,
            cwd: root,
            shell: true,
          },
        },
        "shell-outside": {
          expected: false,
          invocation: {
            command: `${gitCommand} init -q`,
            cwd: tempDir,
            shell: true,
          },
        },
        "shell-redirect": {
          expected: isGit,
          invocation: {
            command: `${gitCommand} -C ${decoyDir} status`,
            cwd: tempDir,
            shell: true,
          },
        },
      };

      const entry = cases[mode];
      if (entry === undefined) {
        throw new Error(`Unexpected mode: ${mode}`);
      }
      const { expected, invocation } = entry;
      const traced = {
        commands: [gitCommand],
        invocations: [invocation],
        read: [],
        scripts: [],
        test: `${root}/packages/a/src/tests/t.test.ts`,
      };
      expect(touchesRepository(root, traced, commonDir)).toBe(expected);
      expect(
        reachedOf(root, "packages/a", traced, 1, () => false, commonDir)
          .repository
      ).toBe(expected);
    }
  );
});

describe("non-runtime root files", () => {
  const nonRuntimeFiles = [
    ...NON_RUNTIME_ROOT_FILES,
    ".husky/pre-commit",
    "AGENTS.md",
  ];
  const runtimeRootFiles = [
    "package.json",
    "bun.lock",
    "bunfig.toml",
    "tsconfig.json",
    "turbo.json",
    "vitest.shared.ts",
  ];

  it.effect.prop(
    "unmapped non-runtime root files pick only repository-reading tests, while runtime root files still pick every test",
    {
      m: map,
      nonRuntime: element(nonRuntimeFiles),
      runtimeRoot: element(runtimeRootFiles),
    },
    ({ m, nonRuntime, runtimeRoot }) =>
      Effect.gen(function* () {
        expect(isRuntimeRootFile(nonRuntime)).toBe(false);
        expect(isRuntimeRootFile(runtimeRoot)).toBe(true);
        // Strip both target files from `reaches` so they are unmapped.
        const unmappedMap: ReachMap = {
          ...m,
          tests: m.tests.map((t) => ({
            ...t,
            reaches: t.reaches.filter(
              (f) => f !== nonRuntime && f !== runtimeRoot
            ),
          })),
        };
        const evaluator = yield* Effect.promise(() => lion);
        const got = yield* pick(
          evaluator,
          unmappedMap,
          [
            { files: [nonRuntime], id: "non-runtime" },
            { files: [runtimeRoot], id: "runtime-root" },
          ],
          []
        );
        const repoOnly = unmappedMap.tests
          .filter((t) => t.repository)
          .map((t) => t.test)
          .sort();
        const allTests = unmappedMap.tests.map((t) => t.test).sort();
        expect(got.tests["non-runtime"] ?? []).toEqual(repoOnly);
        expect(got.tests["runtime-root"] ?? []).toEqual(allTests);
      }),
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "scoped root JSON edits in package.json and turbo.json pick only referenced packages and repo-reading tests, while global edits still pick every test",
    {
      m: map,
      pkgIdx: element([0, 1] as const),
      scriptName: word,
    },
    ({ m, pkgIdx, scriptName }) =>
      Effect.gen(function* () {
        const packages = ["packages/a", "packages/b"];
        const pkgName = pkgIdx === 0 ? "a" : "b";
        const targetPkg = `packages/${pkgName}`;
        const safeScript = `custom-${scriptName}`;
        const beforePkg = JSON.stringify({
          dependencies: { turbo: "2.0.0" },
          scripts: {
            [safeScript]: `bun run --cwd packages/${pkgName} run`,
            test: "turbo test",
          },
        });
        const afterScopedPkg = JSON.stringify({
          dependencies: { turbo: "2.0.0" },
          scripts: {
            [safeScript]: `turbo run ${safeScript} --filter=@lionlang/${pkgName}`,
            test: "turbo test",
          },
        });
        const afterGlobalPkg = JSON.stringify({
          dependencies: { turbo: "3.0.0" },
          scripts: {
            [safeScript]: `bun run --cwd packages/${pkgName} run`,
            test: "turbo test",
          },
        });
        const scopedPkgResult = classifyScopedRootChange(
          "package.json",
          beforePkg,
          afterScopedPkg,
          packages
        );
        expect(scopedPkgResult).toEqual({
          packages: [targetPkg],
          scoped: true,
        });
        expect(
          classifyScopedRootChange(
            "package.json",
            beforePkg,
            afterGlobalPkg,
            packages
          )
        ).toEqual({ scoped: false });

        const beforeTurbo = JSON.stringify({
          tasks: {
            [`@lionlang/${pkgName}#build`]: { outputs: ["dist/**"] },
            build: { dependsOn: ["^build"] },
            dev: { persistent: true },
          },
        });
        const afterScopedTurbo = JSON.stringify({
          tasks: {
            [`@lionlang/${pkgName}#build`]: {
              outputs: ["dist/**", "extra/**"],
            },
            build: { dependsOn: ["^build"] },
            dev: { cache: false, persistent: true },
          },
        });
        const afterGlobalTurbo = JSON.stringify({
          tasks: {
            [`@lionlang/${pkgName}#build`]: { outputs: ["dist/**"] },
            build: { cache: false, dependsOn: ["^build"] },
            dev: { persistent: true },
          },
        });
        expect(
          classifyScopedRootChange(
            "turbo.json",
            beforeTurbo,
            afterScopedTurbo,
            packages
          )
        ).toEqual({ packages: [targetPkg], scoped: true });
        expect(
          classifyScopedRootChange(
            "turbo.json",
            beforeTurbo,
            afterGlobalTurbo,
            packages
          )
        ).toEqual({ scoped: false });

        const knownWithMetrics = [...packages, "packages/metrics"];
        const afterTestExclusionTurbo = JSON.stringify({
          tasks: {
            [`@lionlang/${pkgName}#build`]: { outputs: ["dist/**"] },
            build: {
              dependsOn: ["^build"],
              inputs: [
                "$TURBO_DEFAULT$",
                "!src/**/*.test.ts",
                "!src/**/*.test.tsx",
                "!src/**/tests/**",
              ],
            },
            dev: { persistent: true },
          },
        });
        const afterSourceExclusionTurbo = JSON.stringify({
          tasks: {
            [`@lionlang/${pkgName}#build`]: { outputs: ["dist/**"] },
            build: {
              dependsOn: ["^build"],
              inputs: ["$TURBO_DEFAULT$", "!src/index.ts"],
            },
            dev: { persistent: true },
          },
        });
        expect(
          classifyScopedRootChange(
            "turbo.json",
            beforeTurbo,
            afterTestExclusionTurbo,
            knownWithMetrics
          )
        ).toEqual({ packages: ["packages/metrics"], scoped: true });
        expect(
          classifyScopedRootChange(
            "turbo.json",
            beforeTurbo,
            afterSourceExclusionTurbo,
            knownWithMetrics
          )
        ).toEqual({ scoped: false });

        const unmappedMap: ReachMap = {
          ...m,
          tests: m.tests.map((t) => ({
            ...t,
            reaches: t.reaches.filter(
              (f) => f !== "package.json" && f !== "turbo.json"
            ),
          })),
        };
        const evaluator = yield* Effect.promise(() => lion);
        const got = yield* pick(
          evaluator,
          unmappedMap,
          [
            {
              files: ["package.json"],
              id: "scoped",
              scopedRoot: [["package.json", [targetPkg]]],
            },
            { files: ["package.json"], id: "unscoped" },
          ],
          []
        );
        const expectedScoped = unmappedMap.tests
          .filter((t) => t.repository || t.package === targetPkg)
          .map((t) => t.test)
          .sort();
        const allTests = unmappedMap.tests.map((t) => t.test).sort();
        expect(got.tests.scoped ?? []).toEqual(expectedScoped);
        expect(got.tests.unscoped ?? []).toEqual(allTests);
      }),
    { arbitrary: { runs: 40 } }
  );
});

describe("scoped reads_repository checks", () => {
  it.effect.prop(
    "pick a scoped repository test iff a changed file falls under one of its scopes, while unscoped repository tests still run for every change",
    {
      changedFile: element([
        "research/steps/88-es-sources.json",
        "history/notes/foo.json",
        "docs-model/pages/intro.json",
        "packages/examples/demo.json",
        "packages/history/src/record.ts",
      ]),
      scopes: someOf(["history", "docs-model", "packages/examples"]),
    },
    ({ changedFile, scopes }) =>
      Effect.gen(function* () {
        const scopedTest = "packages/x/src/tests/scoped.test.ts";
        const unscopedTest = "packages/x/src/tests/unscoped.test.ts";
        const m: ReachMap = {
          commit: "c0",
          tests: [
            {
              package: "packages/x",
              packages: [],
              reaches: [scopedTest],
              repository: true,
              scopes,
              seconds: 5,
              test: scopedTest,
            },
            {
              package: "packages/x",
              packages: [],
              reaches: [unscopedTest],
              repository: true,
              seconds: 5,
              test: unscopedTest,
            },
          ],
        };
        const got = yield* pick(
          yield* Effect.promise(() => lion),
          m,
          [{ files: [changedFile], id: "c" }],
          []
        );
        const picked = got.tests.c ?? [];
        expect(picked).toContain(unscopedTest);
        const shouldPickScoped =
          scopes.length === 0 ||
          scopes.some((s) => matchesRepositoryScope(changedFile, s));
        expect(picked.includes(scopedTest)).toBe(shouldPickScoped);
      }),
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "pick history.ts check via runs_probes whenever a file read by a probe changes, and skip all four scoped checks for unrelated research files",
    {
      probePath: element([
        "research/steps/01-frame.src.json",
        "packages/metrics/src/reach.ts",
      ]),
      unrelatedFile: element([
        "research/runs/everystate/report.md",
        "research/steps/88-es-sources.json",
      ]),
    },
    ({ probePath, unrelatedFile }) =>
      Effect.gen(function* () {
        const historyCheck = "packages/history: bun run history.ts check";
        const repoTest = "packages/history/src/tests/repository.test.ts";
        const docsCheck =
          "packages/site-runtime: bun run build-docs.ts --check";
        const artifactsCheck =
          "packages/site-runtime: bun run build-artifacts.ts --check";
        const m: ReachMap = {
          commit: "c0",
          tests: [historyCheck, repoTest, docsCheck, artifactsCheck].map(
            (test) => ({
              package: test.startsWith("packages/history")
                ? "packages/history"
                : "packages/site-runtime",
              packages: [],
              reaches: [],
              repository: true,
              seconds: 5,
              test,
            })
          ),
        };
        const evaluator = yield* Effect.promise(() => lion);
        const got = yield* pick(
          evaluator,
          m,
          [
            { files: [probePath], id: "probed" },
            { files: [unrelatedFile], id: "unrelated" },
          ],
          [],
          [],
          {
            predicts: [["r1", "c1"]],
            reads: [["c1", probePath]],
          }
        );
        expect(got.tests.probed ?? []).toContain(historyCheck);
        expect(got.tests.unrelated ?? []).toEqual([]);
        expect(READS_SCOPE_MAP.has(repoTest)).toBe(true);
        expect(READS_SCOPE_MAP.has(docsCheck)).toBe(true);
        expect(READS_SCOPE_MAP.has(artifactsCheck)).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "lockPackageSegments preserves scoped package names across nested bun.lock keys",
    {
      nest: word,
      pkg: word,
      scope: word,
    },
    ({ nest, pkg, scope }) => {
      expect(lockPackageSegments(`@${scope}/${pkg}`)).toEqual([
        `@${scope}/${pkg}`,
      ]);
      expect(
        lockPackageSegments(`@${scope}/${pkg}/${nest}/@types/${pkg}`)
      ).toEqual([`@${scope}/${pkg}`, nest, `@types/${pkg}`]);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "classifyScopedRootChange scopes workspace-only, type-only, and hoisting-only bun.lock diffs while falling back on root or runtime version changes",
    {
      mode: element([
        "workspace-dev-and-types-and-hoist",
        "root-workspace-changed",
        "shared-runtime-version-changed",
        "lockfile-version-changed",
      ]),
      ws: element(["agent", "cli", "examples", "site-runtime"]),
    },
    ({ mode, ws }) => {
      const known = [
        "packages/agent",
        "packages/cli",
        "packages/core",
        "packages/examples",
        "packages/metrics",
        "packages/site-runtime",
      ];
      const before = `{
        "lockfileVersion": 1,
        "workspaces": {
          "": { "dependencies": { "turbo": "^2.8.20", }, },
          "packages/${ws}": { "devDependencies": { "@types/bun": "latest", }, },
        },
        "packages": {
          "@types/bun": ["@types/bun@1.4.2", "", {}, "sha"],
          "tinyexec": ["tinyexec@1.3.1", "", {}, "sha"],
          "vitest/tinyexec": ["tinyexec@1.3.0", "", {}, "sha"],
          "effect": ["effect@4.1.2", "", {}, "sha"],
        },
      }`;
      const afterByMode: Record<typeof mode, string> = {
        "lockfile-version-changed": before.replace(
          '"lockfileVersion": 1',
          '"lockfileVersion": 2'
        ),
        "root-workspace-changed": before.replace(
          '"turbo": "^2.8.20"',
          '"turbo": "^2.9.0"'
        ),
        "shared-runtime-version-changed": before.replace(
          '"effect@4.1.2"',
          '"effect@4.2.0"'
        ),
        "workspace-dev-and-types-and-hoist": `{
          "lockfileVersion": 1,
          "workspaces": {
            "": { "dependencies": { "turbo": "^2.8.20", }, },
            "packages/${ws}": { "devDependencies": { "@types/bun": "latest", "vitest": "^5.0.1", }, },
          },
          "packages": {
            "@types/bun": ["@types/bun@1.4.5", "", {}, "sha"],
            "tinyexec": ["tinyexec@1.3.0", "", {}, "sha"],
            "nypm/tinyexec": ["tinyexec@1.3.1", "", {}, "sha"],
            "effect": ["effect@4.1.2", "", {}, "sha"],
          },
        }`,
      };
      const result = classifyScopedRootChange(
        "bun.lock",
        before,
        afterByMode[mode],
        known
      );
      if (mode === "workspace-dev-and-types-and-hoist") {
        expect(result).toEqual({
          packages: [`packages/${ws}`, "packages/metrics"].sort(),
          scoped: true,
        });
      } else {
        expect(result).toEqual({ scoped: false });
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "classifyScopedRootChange scopes hoisted third-party bun.lock changes via transitive reverse-reachability and falls back on root or unreachable keys",
    {
      hasDependentWs: boolean,
      scenario: element([
        "leaf-transitive",
        "shared-with-core",
        "root-dep",
        "orphaned-pkg",
      ] as const),
      ws: element(["agent", "repl", "ui"] as const),
    },
    ({ hasDependentWs, scenario, ws }) => {
      const known = [
        "packages/agent",
        "packages/cli",
        "packages/core",
        "packages/metrics",
        "packages/repl",
        "packages/ui",
      ];
      const wsDir = `packages/${ws}`;
      const wsName = `@lionlang/${ws}`;
      const beforeObj = {
        lockfileVersion: 1,
        packages: {
          "leaf-dep": [
            "leaf-dep@1.0.0",
            "",
            { dependencies: { sdk: "^1.0.0" } },
            "sha",
          ],
          "orphan-dep": ["orphan-dep@1.0.0", "", {}, "sha"],
          "root-tool": ["root-tool@1.0.0", "", {}, "sha"],
          sdk: ["sdk@1.0.0", "", {}, "sha"],
          "shared-lib": ["shared-lib@1.0.0", "", {}, "sha"],
        },
        workspaces: {
          "": { dependencies: { "root-tool": "^1.0.0" } },
          "packages/cli": {
            dependencies: hasDependentWs ? { [wsName]: "workspace:*" } : {},
            name: "@lionlang/cli",
          },
          "packages/core": {
            dependencies: { "shared-lib": "^1.0.0" },
            name: "@lionlang/core",
          },
          [wsDir]: {
            dependencies: { "leaf-dep": "^1.0.0", "shared-lib": "^1.0.0" },
            name: wsName,
          },
        },
      };
      const afterObj = structuredClone(beforeObj);
      if (scenario === "leaf-transitive") {
        afterObj.packages.sdk = ["sdk@2.0.0", "", {}, "sha2"];
      } else if (scenario === "shared-with-core") {
        afterObj.packages["shared-lib"] = ["shared-lib@2.0.0", "", {}, "sha2"];
      } else if (scenario === "root-dep") {
        afterObj.packages["root-tool"] = ["root-tool@2.0.0", "", {}, "sha2"];
      } else {
        afterObj.packages["orphan-dep"] = ["orphan-dep@2.0.0", "", {}, "sha2"];
      }

      const graph = buildLockReverseGraph(
        beforeObj.workspaces,
        beforeObj.packages
      );
      const reachedSdk = reachableWorkspacesForLockKey("sdk", graph);
      expect(reachedSdk.has(wsDir)).toBe(true);
      expect(reachedSdk.has("packages/cli")).toBe(hasDependentWs);
      expect(reachedSdk.has("packages/core")).toBe(false);

      const res = classifyScopedRootChange(
        "bun.lock",
        JSON.stringify(beforeObj),
        JSON.stringify(afterObj),
        known
      );
      if (scenario === "leaf-transitive") {
        const expected = [
          wsDir,
          "packages/metrics",
          ...(hasDependentWs ? ["packages/cli"] : []),
        ].sort();
        expect(res).toEqual({ packages: expected, scoped: true });
      } else if (scenario === "shared-with-core") {
        const expected = [
          wsDir,
          "packages/core",
          "packages/metrics",
          ...(hasDependentWs ? ["packages/cli"] : []),
        ].sort();
        expect(res).toEqual({ packages: expected, scoped: true });
      } else {
        expect(res).toEqual({ scoped: false });
      }
    },
    { arbitrary: { runs: 40 } }
  );
});

describe("merge-commit diff scoping (merge_change)", () => {
  it.prop(
    "classifyMergeFiles keeps conflict = (headToWt intersect mergeHeadToWt) union untracked",
    {
      headToWt: someOf(["a.ts", "b.ts", "c.ts", "CHANGELOG.md"]),
      mergeBaseToHead: someOf(["a.ts", "b.ts", "CHANGELOG.md"]),
      mergeBaseToMergeHead: someOf(["b.ts", "c.ts", "package.json"]),
      mergeHeadToWt: someOf(["a.ts", "b.ts", "c.ts", "CHANGELOG.md"]),
      untracked: someOf(["new.ts", "c.ts"]),
    },
    (input) => {
      const got = classifyMergeFiles(input);
      const mergeHeadSet = new Set(input.mergeHeadToWt);
      const expectedConflict = [
        ...new Set([
          ...input.headToWt.filter((f) => mergeHeadSet.has(f)),
          ...input.untracked,
        ]),
      ].sort();
      expect(got.conflict).toEqual(expectedConflict);
      expect(got.head).toEqual([...new Set(input.mergeBaseToHead)].sort());
      expect(got.other).toEqual(
        [...new Set(input.mergeBaseToMergeHead)].sort()
      );
    },
    { arbitrary: { runs: 80 } }
  );

  it.effect.prop(
    "derives merge picked tests as picked(conflict) union (picked(head) intersect picked(other)), skipping unrelated core tests when main edits root package.json",
    {
      conflictFiles: someOf(["packages/a/src/one.ts", "packages/b/src/two.ts"]),
      headFiles: someOf(["packages/a/src/one.ts", "packages/b/src/two.ts"]),
      otherEditsRoot: Arbitrary.schema(Schema.Boolean),
      otherFiles: someOf(["packages/a/src/one.ts", "packages/b/src/two.ts"]),
    },
    ({ conflictFiles, headFiles, otherEditsRoot, otherFiles }) =>
      Effect.gen(function* () {
        const m: ReachMap = {
          commit: "c0",
          tests: [
            {
              package: "packages/a",
              packages: [],
              reaches: ["packages/a/src/one.ts"],
              repository: false,
              seconds: 5,
              test: "packages/a/src/tests/one.test.ts",
            },
            {
              package: "packages/b",
              packages: [],
              reaches: ["packages/b/src/two.ts"],
              repository: false,
              seconds: 5,
              test: "packages/b/src/tests/two.test.ts",
            },
          ],
        };
        const mergedOther = otherEditsRoot
          ? [...otherFiles, "package.json"]
          : otherFiles;
        const evaluator = yield* Effect.promise(() => lion);
        const got = yield* pick(
          evaluator,
          m,
          [
            { files: conflictFiles, id: "mc" },
            { files: headFiles, id: "mh" },
            { files: mergedOther, id: "mo" },
          ],
          [],
          [],
          undefined,
          [{ conflict: "mc", head: "mh", id: "now", other: "mo" }]
        );
        const pc = new Set(got.tests.mc ?? []);
        const ph = new Set(got.tests.mh ?? []);
        const po = new Set(got.tests.mo ?? []);
        const expected = [
          ...new Set([...pc, ...[...ph].filter((t) => po.has(t))]),
        ].sort();
        expect(got.tests.now ?? []).toEqual(expected);

        // When HEAD only touched package a, MERGE_HEAD touched root package.json,
        // and there are no conflicts in b, package b's test must NOT be picked.
        if (
          otherEditsRoot &&
          headFiles.length === 1 &&
          headFiles[0] === "packages/a/src/one.ts" &&
          conflictFiles.length === 0
        ) {
          expect(got.tests.now ?? []).toEqual([
            "packages/a/src/tests/one.test.ts",
          ]);
        }
      }),
    { arbitrary: { runs: 60 } }
  );
});

describe("load-aware affected concurrency and early pre-commit docs guard", () => {
  it.prop(
    "selectAffectedConcurrency drops to 1 whenever host load >= cpuCount unless overridden by a valid positive env value",
    {
      cpuCount: between(1, 32),
      envOverride: element([undefined, "", "0", "-2", "abc", "1", "2", "5"]),
      loadTenths: between(0, 640),
    },
    ({ cpuCount, envOverride, loadTenths }) => {
      const load1m = loadTenths / 10;
      const actual = selectAffectedConcurrency(cpuCount, load1m, envOverride);
      const parsedEnv =
        envOverride !== undefined && envOverride !== ""
          ? Number(envOverride)
          : Number.NaN;
      if (Number.isFinite(parsedEnv) && parsedEnv >= 1) {
        expect(actual).toBe(Math.floor(parsedEnv));
      } else if (load1m >= cpuCount) {
        expect(actual).toBe(1);
      } else {
        expect(actual).toBe(Math.min(3, Math.max(1, Math.floor(cpuCount / 4))));
      }
      expect(actual).toBeGreaterThanOrEqual(1);
    }
  );

  it.prop(
    "findRuntimeFilesMissingDocs flags non-test core/cli/spec files iff no docs-model/*.json file is staged",
    {
      hasDocs: boolean,
      nonRuntime: someOf([
        "packages/core/src/logic/tests/foo.test.ts",
        "packages/cli/src/bar.test.ts",
        "packages/metrics/src/affected-cli.ts",
        "README.md",
      ]),
      runtime: someOf([
        "packages/core/src/logic/model.ts",
        "packages/cli/src/index.ts",
        "specs/model.lion.json",
      ]),
    },
    ({ hasDocs, nonRuntime, runtime }) => {
      const staged = [
        ...runtime,
        ...nonRuntime,
        ...(hasDocs ? ["docs-model/repo/agents.json"] : []),
      ];
      expect(findRuntimeFilesMissingDocs(staged)).toStrictEqual(
        hasDocs ? [] : runtime
      );
    }
  );

  it.prop(
    "selectVitestMaxWorkers budgets CPU cores across concurrent packages and honors positive env overrides",
    {
      cpuCount: between(1, 32),
      envOverride: element([undefined, "", "0", "-1", "bad", "1", "2", "6"]),
      packageConcurrency: between(1, 6),
    },
    ({ cpuCount, envOverride, packageConcurrency }) => {
      const actual = selectVitestMaxWorkers(
        cpuCount,
        packageConcurrency,
        envOverride
      );
      const parsedEnv =
        envOverride !== undefined && envOverride !== ""
          ? Number(envOverride)
          : Number.NaN;
      if (Number.isFinite(parsedEnv) && parsedEnv >= 1) {
        expect(actual).toBe(Math.floor(parsedEnv));
      } else if (packageConcurrency <= 1) {
        expect(actual).toBeUndefined();
      } else {
        const expected = Math.max(1, Math.floor(cpuCount / packageConcurrency));
        expect(actual).toBe(expected);
        expect((actual as number) * packageConcurrency).toBeLessThanOrEqual(
          Math.max(cpuCount, packageConcurrency)
        );
      }
    }
  );

  it.prop(
    "selectContentionTimeoutScale scales child timeouts iff concurrency > 1 unless explicitly overridden",
    {
      envOverride: element([undefined, "", "1", "2.5"]),
      packageConcurrency: between(1, 6),
    },
    ({ envOverride, packageConcurrency }) => {
      const actual = selectContentionTimeoutScale(
        packageConcurrency,
        envOverride
      );
      if (envOverride !== undefined && envOverride !== "") {
        expect(actual).toBe(envOverride);
      } else if (packageConcurrency > 1) {
        expect(actual).toBe(String(packageConcurrency));
      } else {
        expect(actual).toBeUndefined();
      }
    }
  );

  it.prop(
    "planPackageRuns injects --maxWorkers only into vitest invocations when maxWorkers is set",
    {
      maxWorkers: element([undefined, 1, 2, 4]),
    },
    ({ maxWorkers }) => {
      const tests: Reached[] = [
        {
          package: "packages/core",
          packages: [],
          reaches: [],
          repository: false,
          seconds: 2,
          test: "packages/core/src/a.test.ts",
        },
        {
          package: "packages/core",
          packages: [],
          reaches: [],
          repository: false,
          seconds: 1,
          test: "packages/core: bun run typecheck",
        },
      ];
      const plans = planPackageRuns(
        tests,
        maxWorkers === undefined ? undefined : { maxWorkers }
      );
      expect(plans).toHaveLength(1);
      const [vitestCmd, shellCmd] = plans[0]?.commands ?? [];
      expect(vitestCmd).toStrictEqual(
        maxWorkers === undefined
          ? ["bunx", "vitest", "run", "src/a.test.ts"]
          : [
              "bunx",
              "vitest",
              "run",
              `--maxWorkers=${maxWorkers}`,
              "src/a.test.ts",
            ]
      );
      expect(shellCmd).toStrictEqual(["sh", "-c", "bun run typecheck"]);
    }
  );

  it.prop(
    "extractFailureHighlights strips ANSI codes and extracts unique FAIL lines and Replay tokens",
    {
      seed: between(1, 999_999),
      suite: word,
      testName: word,
      withAnsi: boolean,
    },
    ({ seed, suite, testName, withAnsi }) => {
      const failText = `src/tests/${suite}.test.ts > ${testName}`;
      const replayToken = `[0,"${seed}",0,0,[0,0],"PropertyError"]`;
      const failLine = withAnsi
        ? `\u001b[31m FAIL \u001b[39m ${failText}`
        : ` FAIL  ${failText}`;
      const replayLine = withAnsi
        ? `\u001b[33mReplay: ${replayToken}\u001b[39m`
        : `Replay: ${replayToken}`;
      const raw = [
        "some passing output",
        failLine,
        "Error: Property falsified",
        replayLine,
        failLine,
        replayLine,
      ].join("\n");
      expect(extractFailureHighlights(raw)).toEqual({
        failedTests: [failText],
        replays: [replayToken],
      });
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "extractVitestJsonFailures and formatVitestFailureReport bound failure counts and lines, handle suite crashes, strip ANSI, and round-trip FAIL and Replay tokens",
    {
      failedCount: between(1, 14),
      maxFailures: between(1, 6),
      maxMessageLines: between(1, 4),
      passedCount: between(0, 5),
      seed: between(1, 999_999),
      suite: word,
      withSuiteCrash: boolean,
    },
    ({
      failedCount,
      maxFailures,
      maxMessageLines,
      passedCount,
      seed,
      suite,
      withSuiteCrash,
    }) => {
      const rootDir = "/repo/root";
      const replayToken = `[0,"${seed}",0,0,[0,0],"PropertyError"]`;
      const assertions = [
        ...Array.from({ length: passedCount }, (_, idx) => ({
          failureMessages: [],
          fullName: `passing-${idx}`,
          status: "passed",
        })),
        ...Array.from({ length: failedCount }, (_, idx) => ({
          failureMessages: [
            `\u001b[31mError: failed-${idx}\u001b[39m\nline-2-${idx}\nline-3-${idx}\nline-4-${idx}\nline-5-${idx}\n\u001b[33mReplay: ${replayToken}\u001b[39m`,
          ],
          fullName: `failing-${idx}`,
          status: "failed",
        })),
      ];
      const testResults: unknown[] = [
        {
          assertionResults: assertions,
          name: `${rootDir}/packages/core/src/tests/${suite}.test.ts`,
          status: "failed",
        },
      ];
      if (withSuiteCrash) {
        testResults.push({
          assertionResults: [],
          message: "\u001b[31mSyntaxError: boom\u001b[39m\nsecond line",
          name: `${rootDir}/packages/core/src/tests/crash-${suite}.test.ts`,
          status: "failed",
        });
      }
      const expectedTotal = failedCount + (withSuiteCrash ? 1 : 0);
      const summary = extractVitestJsonFailures(
        { testResults },
        { maxFailures, maxMessageLines, rootDir }
      );
      expect(summary.totalFailed).toBe(expectedTotal);
      expect(summary.failures.length).toBe(
        Math.min(expectedTotal, maxFailures)
      );
      expect(summary.replays).toContain(replayToken);
      for (const entry of summary.failures) {
        expect(entry.file.startsWith(rootDir)).toBe(false);
        expect(entry.messages.length).toBeLessThanOrEqual(maxMessageLines);
        for (const msg of entry.messages) {
          expect(msg.includes("\u001b[")).toBe(false);
        }
      }
      const lines = formatVitestFailureReport(summary);
      const joined = lines.join("\n");
      const highlights = extractFailureHighlights(joined);
      expect(highlights.failedTests.length).toBe(summary.failures.length);
      expect(highlights.replays).toContain(replayToken);
      const overflow = expectedTotal - summary.failures.length;
      if (overflow > 0) {
        expect(lines.at(-1)).toContain(`... and ${overflow} more failing test`);
      } else {
        expect(lines.some((line) => line.includes("... and "))).toBe(false);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "formatCommandFailureTail bounds non-empty ANSI-stripped lines and refusedMap surfaces structured failures for extractFailureHighlights",
    {
      folder: word,
      lineCount: between(1, 20),
      maxLines: between(1, 10),
      seed: between(1, 999_999),
      testName: word,
    },
    ({ folder, lineCount, maxLines, seed, testName }) => {
      const rawOutput = Array.from(
        { length: lineCount },
        (_, idx) => `\u001b[31mline-${idx}\u001b[39m\n   `
      ).join("\n");
      const tail = formatCommandFailureTail(rawOutput, maxLines);
      expect(tail.length).toBe(Math.min(lineCount, maxLines));
      expect(tail.at(-1)).toBe(`  line-${lineCount - 1}`);
      for (const line of tail) {
        expect(line.includes("\u001b[")).toBe(false);
      }

      const replay = `[0,"${seed}",0,0,[0,0],"Fail"]`;
      const refused = refusedMap([
        {
          failures: [
            `  FAIL packages/${folder}/src/tests/a.test.ts > ${testName}`,
            `    Replay: ${replay}`,
          ],
          folder: `packages/${folder}`,
          passed: false,
        },
      ]);
      expect(refused).toBeDefined();
      const extracted = extractFailureHighlights(refused ?? "");
      expect(extracted.failedTests).toContain(
        `packages/${folder}/src/tests/a.test.ts > ${testName}`
      );
      expect(extracted.replays).toContain(replay);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "formatParallelProgress formats start, cached, and pass/fail done lines with command index, verdict, and short tree",
    {
      check: word,
      event: element(["start", "cached", "done"] as const),
      index: between(1, 20),
      passed: boolean,
      tenths: between(0, 999),
      totalOffset: between(0, 20),
      tree: element(["abcdef1234567890", "0123456789abcdef"]),
    },
    ({ check, event, index, passed, tenths, totalOffset, tree }) => {
      const total = index + totalOffset;
      const seconds = tenths / 10;
      const line = formatParallelProgress(event, {
        check,
        index,
        passed,
        seconds,
        total,
        tree,
      });
      expect(line.startsWith(`[${index}/${total} `)).toBe(true);
      expect(line.endsWith(`] ${check}`)).toBe(true);
      if (event === "start") {
        expect(line).toBe(`[${index}/${total} start] ${check}`);
      } else if (event === "cached") {
        expect(line).toBe(
          `[${index}/${total} CACHED ${tree.slice(0, 7)}] ${check}`
        );
      } else {
        expect(line).toBe(
          `[${index}/${total} ${passed ? "PASS" : "FAIL"} ${seconds.toFixed(1)}s] ${check}`
        );
      }
    }
  );
});

describe("knownFilesForMap preserves incremental --map --only scope", () => {
  it.prop(
    "unions commit files with non-command traced test files and their reaches, returning undefined if commit files are unknown",
    {
      commitFiles: someOf(FILES),
      hasCommitFiles: boolean,
      tracedFile: element([
        "packages/a/src/new-helper.ts",
        "packages/b/src/new-cli.ts",
      ]),
      tracedTest: element([
        "packages/a/src/tests/new-helper.test.ts",
        "packages/b/src/tests/new-cli.test.ts",
      ]),
    },
    ({ commitFiles, hasCommitFiles, tracedFile, tracedTest }) => {
      const raw: Pick<ReachMap, "tests"> = {
        tests: [
          {
            package: tracedTest.split("/").slice(0, 2).join("/"),
            packages: [],
            reaches: [tracedFile, tracedTest],
            repository: false,
            seconds: 1,
            test: tracedTest,
          },
          {
            package: "packages/history",
            packages: [],
            reaches: [],
            repository: true,
            seconds: 2,
            test: "packages/history: bun run history.ts check",
          },
        ],
      };
      const result = knownFilesForMap(
        raw,
        hasCommitFiles ? commitFiles : undefined
      );
      if (!hasCommitFiles) {
        expect(result).toBeUndefined();
        return;
      }
      expect(result).toContain(tracedFile);
      expect(result).toContain(tracedTest);
      expect(result).not.toContain(
        "packages/history: bun run history.ts check"
      );
      for (const f of commitFiles) {
        expect(result).toContain(f);
      }
      expect(result).toStrictEqual([...new Set(result)].sort());
    }
  );

  it.effect.prop(
    "editing a file traced via --map --only picks only the tracing test while genuinely untraced new files still fan out to the whole package",
    {
      tracedOnly: boolean,
    },
    ({ tracedOnly }) =>
      Effect.gen(function* () {
        const newSrc = "packages/a/src/newly-added.ts";
        const newTest = "packages/a/src/tests/newly-added.test.ts";
        const oldTest = "packages/a/src/tests/existing-heavy.test.ts";
        const raw: ReachMap = {
          commit: "old-commit",
          tests: [
            {
              package: "packages/a",
              packages: [],
              reaches: ["packages/a/src/old.ts", oldTest],
              repository: false,
              seconds: 60,
              test: oldTest,
            },
            ...(tracedOnly
              ? [
                  {
                    package: "packages/a",
                    packages: [],
                    reaches: [newSrc, newTest],
                    repository: false,
                    seconds: 1,
                    test: newTest,
                  },
                ]
              : []),
          ],
        };
        const files = knownFilesForMap(raw, ["packages/a/src/old.ts", oldTest]);
        const evaluator = yield* Effect.promise(() => lion);
        const got = yield* pick(
          evaluator,
          { ...raw, ...(files === undefined ? {} : { files }) },
          [{ files: [newSrc], id: "edit" }],
          []
        );
        if (tracedOnly) {
          expect(got.tests.edit ?? []).toStrictEqual([newTest]);
          expect(got.unmapped.edit ?? []).toStrictEqual([]);
        } else {
          expect(got.tests.edit ?? []).toContain(oldTest);
          expect(got.unmapped.edit ?? []).toContain(newSrc);
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "findTestStragglers flags non-command tests breaching duration or package-share budgets sorted slowest-first",
    {
      fastSec: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
      slowSec: Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 220 })),
    },
    ({ fastSec, slowSec }) => {
      const slowTest = "packages/metrics/src/tests/slow.test.ts";
      const fastTest = "packages/metrics/src/tests/fast.test.ts";
      const cmdTest = "packages/metrics: bun run policy";
      const map: Pick<ReachMap, "tests"> = {
        tests: [
          {
            package: "packages/metrics",
            packages: [],
            reaches: [],
            repository: false,
            seconds: fastSec,
            test: fastTest,
          },
          {
            package: "packages/metrics",
            packages: [],
            reaches: [],
            repository: false,
            seconds: slowSec,
            test: slowTest,
          },
          {
            package: "packages/metrics",
            packages: [],
            reaches: [],
            repository: true,
            seconds: 999,
            test: cmdTest,
          },
        ],
      };
      const stragglers = findTestStragglers(map, {
        maxPackageShare: 0.6,
        maxSeconds: 100,
        minPackageSecondsForShare: 30,
      });
      expect(stragglers.some((s) => s.test === cmdTest)).toBe(false);
      const total = fastSec + slowSec;
      const slowFlagged =
        slowSec >= 100 || (total >= 30 && slowSec / total >= 0.6);
      expect(stragglers.some((s) => s.test === slowTest)).toBe(slowFlagged);
      for (let i = 1; i < stragglers.length; i += 1) {
        const prev = stragglers[i - 1];
        const curr = stragglers[i];
        expect(prev).toBeDefined();
        expect(curr).toBeDefined();
        if (prev !== undefined && curr !== undefined) {
          expect(prev.seconds).toBeGreaterThanOrEqual(curr.seconds);
        }
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "findUnmappedDiskTests and findReachIsolationViolations detect unmapped tests and forbidden cross-package reaches",
    {
      coreLeaks: boolean,
      gridLeaks: boolean,
      unmappedName: word,
    },
    ({ coreLeaks, gridLeaks, unmappedName }) => {
      const coreTest = "packages/core/src/tests/pure.test.ts";
      const gridTest = "packages/metrics/src/tests/grid-meta.test.ts";
      const unmappedTest = `packages/core/src/tests/${unmappedName}.test.ts`;
      const raw: Pick<ReachMap, "tests"> = {
        tests: [
          {
            package: "packages/core",
            packages: [],
            reaches: coreLeaks
              ? ["packages/core/src/a.ts", "packages/metrics/src/policy.ts"]
              : ["packages/core/src/a.ts"],
            repository: false,
            seconds: 1,
            test: coreTest,
          },
          {
            package: "packages/metrics",
            packages: [],
            reaches: gridLeaks
              ? [
                  "packages/metrics/src/grid.ts",
                  "packages/metrics/src/reach.ts",
                ]
              : ["packages/metrics/src/grid.ts"],
            repository: false,
            seconds: 1,
            test: gridTest,
          },
        ],
      };
      const unmapped = findUnmappedDiskTests(raw, [
        coreTest,
        gridTest,
        unmappedTest,
      ]);
      expect(unmapped).toEqual([unmappedTest]);

      const violations = findReachIsolationViolations(raw);
      expect(
        violations.some(
          (v) =>
            v.test === coreTest &&
            v.reached === "packages/metrics/src/policy.ts"
        )
      ).toBe(coreLeaks);
      expect(
        violations.some(
          (v) =>
            v.test === gridTest && v.reached === "packages/metrics/src/reach.ts"
        )
      ).toBe(gridLeaks);

      const health = formatReachMapHealth(raw, [
        coreTest,
        gridTest,
        unmappedTest,
      ]);
      expect(
        health.some((line) =>
          line.includes("bun run affected --map --unmapped")
        )
      ).toBe(true);
      expect(
        health.some((line) =>
          line.includes(`bun run affected --map --only ${unmappedTest}`)
        )
      ).toBe(true);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "preVerifiedChecksForTree marks build-docs.ts --check cached iff LION_DOCS_CHECKED_TREE matches a valid tree hash",
    {
      envTree: element(["", "unknown", "abc1234", "def5678"]),
      tree: element(["", "unknown", "abc1234", "def5678"]),
    },
    ({ envTree, tree }) => {
      const checks = preVerifiedChecksForTree(tree, {
        ...(envTree === "" ? {} : { LION_DOCS_CHECKED_TREE: envTree }),
      });
      const expected =
        tree !== "" && tree !== "unknown" && envTree === tree
          ? [PRECOMMIT_DOCS_CHECK]
          : [];
      expect([...checks]).toStrictEqual(expected);
    }
  );

  it.prop(
    "findUntracedTests, partitionPickedForAutoTrace, and writeFileAtomic identify and cleanly separate untraced vitest files without leaving temp files",
    {
      enabled: Arbitrary.schema(Schema.Boolean),
      mappedFlags: Arbitrary.array(Arbitrary.schema(Schema.Boolean), {
        maxLength: 5,
        minLength: 2,
      }),
      payload: word,
    },
    ({ enabled, mappedFlags, payload }) => {
      const names = mappedFlags.map(
        (_, idx) => `packages/a/src/tests/t${idx}.test.ts`
      );
      const commandCheck = "packages/history: bun run history.ts check";
      const mapped = names.filter((_, idx) => mappedFlags[idx] === true);
      const rawMap: Pick<ReachMap, "tests"> = {
        tests: [
          ...mapped.map((test) => ({
            package: "packages/a",
            packages: [],
            reaches: [test],
            repository: false,
            seconds: 1,
            test,
          })),
          {
            package: "packages/history",
            packages: [],
            reaches: [],
            repository: true,
            seconds: 5,
            test: commandCheck,
          },
        ],
      };

      const expectedUntraced = names
        .filter((_, idx) => mappedFlags[idx] !== true)
        .sort();
      expect(findUntracedTests(rawMap, [...names, commandCheck])).toStrictEqual(
        expectedUntraced
      );

      const picked: Reached[] = [
        ...names.map((test) => ({
          package: "packages/a",
          packages: [],
          reaches: [],
          repository: !mapped.includes(test),
          seconds: 2,
          test,
        })),
        {
          package: "packages/history",
          packages: [],
          reaches: [],
          repository: true,
          seconds: 5,
          test: commandCheck,
        },
      ];
      const part = partitionPickedForAutoTrace(
        picked,
        new Set(rawMap.tests.map((t) => t.test)),
        new Set(names),
        enabled
      );
      expect(part.normal.length + part.toAutoTrace.length).toBe(picked.length);
      expect(part.toAutoTrace.map((t) => t.test).sort()).toStrictEqual(
        enabled ? expectedUntraced : []
      );
      expect(part.normal.some((t) => t.test === commandCheck)).toBe(true);
      expect(parseAffectedArgs(["--map", "--untraced"]).untraced).toBe(true);

      const dir = mkdtempSync(join(tmpdir(), "lion-atomic-map-"));
      try {
        const target = join(dir, "map.json");
        writeFileAtomic(target, JSON.stringify({ payload }));
        expect(readFileSync(target, "utf8")).toBe(JSON.stringify({ payload }));
        expect(readdirSync(dir)).toStrictEqual(["map.json"]);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "formatAffectedTimingSummary sorts slowest executed checks descending, excludes cached checks from slowest list, and reflects pass/fail counts",
    {
      durations: Arbitrary.array(between(1, 90), {
        maxLength: 6,
        minLength: 1,
      }),
      failFirst: Arbitrary.schema(Schema.Boolean),
      hasCached: Arbitrary.schema(Schema.Boolean),
      limit: between(1, 4),
    },
    ({ durations, failFirst, hasCached, limit }) => {
      const timings: AffectedCheckTiming[] = durations.map((sec, idx) => ({
        cached: false,
        check: `pkg-${idx}: test`,
        passed: !(failFirst && idx === 0),
        seconds: sec,
      }));
      if (hasCached) {
        timings.push({
          cached: true,
          check: "pkg-cached: test",
          passed: true,
          seconds: 0,
        });
      }
      const total = durations.reduce((a, b) => a + b, 0);
      const summary = formatAffectedTimingSummary(timings, total, limit);
      expect(summary).toContain(`${timings.length} check(s)`);
      expect(summary).toContain(failFirst ? "failed (1 failed)" : "passed");
      if (hasCached) {
        expect(summary).toContain("1 cached");
        expect(summary).not.toContain("pkg-cached: test");
      }
      const slowestName = [...timings]
        .filter((t) => !t.cached)
        .sort(
          (a, b) => b.seconds - a.seconds || a.check.localeCompare(b.check)
        )[0]?.check;
      if (slowestName !== undefined) {
        expect(summary).toContain(slowestName);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "canonicalCheckKey is invariant to volatile --maxWorkers flags while preserving folder, program, and test targets",
    {
      folder: element([
        "packages/core",
        "packages/metrics",
        "packages/history",
      ]),
      targets: oneOrMore([
        "src/tests/a.test.ts",
        "src/tests/b.test.ts",
        "src/tests/c.test.ts",
      ]),
      workersA: between(1, 16),
      workersB: between(1, 16),
    },
    ({ folder, targets, workersA, workersB }) => {
      const base = canonicalCheckKey(folder, "bunx", [
        "vitest",
        "run",
        ...targets,
      ]);
      const eqFlag = canonicalCheckKey(folder, "bunx", [
        "vitest",
        "run",
        `--maxWorkers=${workersA}`,
        ...targets,
      ]);
      const splitFlag = canonicalCheckKey(folder, "bunx", [
        "vitest",
        "run",
        "--maxWorkers",
        String(workersB),
        ...targets,
      ]);
      expect(eqFlag).toBe(base);
      expect(splitFlag).toBe(base);
      expect(base).toBe(`${folder}: bunx vitest run ${targets.join(" ")}`);
      expect(base).not.toContain("--maxWorkers");
    },
    { arbitrary: { runs: 50 } }
  );

  it.effect.prop(
    "resolveScopedNewFileConsumers soundly scopes new modules with mapped static/directory consumers and falls back to full package otherwise",
    {
      mode: element([
        "direct-import",
        "dir-autodiscovery",
        "standalone-test",
        "unimported-orphan",
        "unmapped-dead-end",
      ] as const),
      slug: word,
    },
    ({ mode, slug }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-new-file-scope-"));
        try {
          mkdirSync(join(root, "packages/a/src/plugins"), { recursive: true });
          mkdirSync(join(root, "packages/a/src/tests"), { recursive: true });

          const loaderRel = "packages/a/src/plugins/loader.ts";
          const existingRel = "packages/a/src/existing.ts";
          const deadEndRel = "packages/a/src/unmapped-consumer.ts";
          const unrelatedRel = "packages/a/src/unrelated.ts";
          const tLoader = "packages/a/src/tests/loader.test.ts";
          const tUnrelated = "packages/a/src/tests/unrelated.test.ts";

          writeFileSync(
            join(root, loaderRel),
            'import { readdirSync } from "node:fs";\nexport const load = () => readdirSync(import.meta.dirname);\n'
          );
          writeFileSync(join(root, existingRel), "export const ok = 1;\n");
          writeFileSync(join(root, unrelatedRel), "export const u = 2;\n");

          let newFileRel: string;
          const extraTests: Reached[] = [];

          if (mode === "direct-import") {
            newFileRel = `packages/a/src/helper-${slug}.ts`;
            writeFileSync(join(root, newFileRel), "export const h = 1;\n");
            writeFileSync(
              join(root, existingRel),
              `import { h } from "./helper-${slug}.ts";\nexport const ok = h;\n`
            );
          } else if (mode === "dir-autodiscovery") {
            newFileRel = `packages/a/src/plugins/${slug}.ts`;
            writeFileSync(join(root, newFileRel), "export const p = 1;\n");
          } else if (mode === "standalone-test") {
            newFileRel = `packages/a/src/tests/new-${slug}.test.ts`;
            writeFileSync(join(root, newFileRel), "export const t = 1;\n");
            extraTests.push({
              package: "packages/a",
              packages: [],
              reaches: [],
              repository: false,
              seconds: 1,
              test: newFileRel,
            });
          } else if (mode === "unimported-orphan") {
            newFileRel = `packages/a/src/orphan-${slug}.ts`;
            writeFileSync(join(root, newFileRel), "export const o = 1;\n");
          } else {
            newFileRel = `packages/a/src/dead-${slug}.ts`;
            writeFileSync(join(root, newFileRel), "export const d = 1;\n");
            writeFileSync(
              join(root, deadEndRel),
              `import { d } from "./dead-${slug}.ts";\nexport const dead = d;\n`
            );
          }

          const map: ReachMap = {
            commit: "abc1234",
            files: [loaderRel, existingRel, unrelatedRel, tLoader, tUnrelated],
            tests: [
              {
                package: "packages/a",
                packages: [],
                reaches: [loaderRel, existingRel],
                repository: false,
                seconds: 1,
                test: tLoader,
              },
              {
                package: "packages/a",
                packages: [],
                reaches: [unrelatedRel],
                repository: false,
                seconds: 50,
                test: tUnrelated,
              },
              ...extraTests,
            ],
          };

          const scopedNewFiles = resolveScopedNewFileConsumers(
            root,
            [newFileRel],
            map
          );
          const picked = yield* pick(
            yield* Effect.promise(() => lion),
            map,
            [
              {
                files: [newFileRel],
                id: "now",
                ...(scopedNewFiles.length === 0 ? {} : { scopedNewFiles }),
              },
            ],
            []
          );

          const pickedTests = picked.tests.now ?? [];
          if (mode === "direct-import" || mode === "dir-autodiscovery") {
            expect(scopedNewFiles).toHaveLength(1);
            expect(picked.unmapped.now ?? []).toEqual([]);
            expect(pickedTests).toEqual([tLoader]);
          } else if (mode === "standalone-test") {
            expect(scopedNewFiles).toEqual([[newFileRel, [newFileRel]]]);
            expect(picked.unmapped.now ?? []).toEqual([]);
            expect(pickedTests).toEqual([newFileRel]);
          } else {
            expect(scopedNewFiles).toEqual([]);
            expect(picked.unmapped.now ?? []).toEqual([newFileRel]);
            expect(pickedTests).toEqual([tLoader, tUnrelated]);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 25 } }
  );
});
