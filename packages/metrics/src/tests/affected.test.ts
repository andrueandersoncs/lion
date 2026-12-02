import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  type Change,
  type Checked,
  isNonRuntimeRootFile,
  isRuntimeRootFile,
  NON_RUNTIME_ROOT_FILES,
  pick,
  type Reached,
  type ReachMap,
} from "../affected.ts";
import {
  formatReachMapStatus,
  planPackageRuns,
  runWithConcurrency,
  selectRefreshTargets,
} from "../affected-cli.ts";
import { LION, pathsOf } from "../at-risk.ts";
import { load } from "../lion.ts";
import {
  mergeReachMap,
  type PackageCheckpoint,
  type PackageTestSpec,
  partitionPackageTasks,
  refusedMap,
  repositoryPath,
  scaleTestTimeout,
  selectPackagesToTrace,
  sourceOf,
  testFiles,
  testScript,
  withTestFiles,
} from "../reach.ts";
import { CORE, REPOSITORY } from "../sources.ts";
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
});
