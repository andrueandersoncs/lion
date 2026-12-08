import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  classifyScopedRootChange,
  isNonRuntimeRootFile,
  isRuntimeRootFile,
  NON_RUNTIME_ROOT_FILES,
  pick,
  type Reached,
  type ReachMap,
} from "../affected.ts";
import {
  canonicalCheckKey,
  planPackageRuns,
  runWithConcurrency,
} from "../affected-cli.ts";
import { LION, pathsOf } from "../at-risk.ts";
import {
  DEFAULT_TOOLING_FILE_LINE_CEILING,
  LEGACY_TOOLING_FILE_CEILINGS,
} from "../policy/tooling-file-size-ceiling.ts";
import {
  mergeReachMap,
  type PackageTestSpec,
  partitionPackageTasks,
  testFiles,
  withTestFiles,
} from "../reach.ts";
import { REPOSITORY } from "../sources.ts";
import {
  boolean,
  CASES,
  changes,
  FILES,
  functionChanges,
  functionMap,
  functionMutations,
  IN_SRC,
  lion,
  map,
  model,
  mutations,
  NOW,
  oneOrMore,
  PROTECTED,
  RULES,
  reached,
  someOf,
  TEST_NAME,
  TESTS,
} from "./affected-test-helpers.ts";
import { between, element, word } from "./generators.ts";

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

describe("affected test suite ceiling retirement", () => {
  it.prop(
    "keeps affected.test.ts and every split sibling module under DEFAULT_TOOLING_FILE_LINE_CEILING and retired from LEGACY_TOOLING_FILE_CEILINGS",
    {
      relPath: element([
        "packages/metrics/src/tests/affected-test-helpers.ts",
        "packages/metrics/src/tests/affected.test.ts",
        "packages/metrics/src/tests/affected-scoping.test.ts",
        "packages/metrics/src/tests/affected-reach-health.test.ts",
        "packages/metrics/src/tests/affected-cli-execution.test.ts",
      ]),
    },
    ({ relPath }) => {
      const lines = readFileSync(join(REPOSITORY, relPath), "utf8").split(
        "\n"
      ).length;
      expect(lines).toBeLessThanOrEqual(DEFAULT_TOOLING_FILE_LINE_CEILING);
      expect(Object.hasOwn(LEGACY_TOOLING_FILE_CEILINGS, relPath)).toBe(false);
    }
  );
});
