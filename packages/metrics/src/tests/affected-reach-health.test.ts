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
  pick,
  type Reached,
  type ReachMap,
  readWorkingTreeEntry,
} from "../affected.ts";
import {
  formatReachMapHealth,
  formatReachMapStatus,
  selectRefreshTargets,
} from "../affected-cli.ts";
import {
  findReachIsolationViolations,
  findTestStragglers,
  findUnmappedDiskTests,
  findUntracedTests,
  knownFilesForMap,
  loadScaledTimeout,
  type PackageCheckpoint,
  parseOnlyTargets,
  partitionPickedForAutoTrace,
  refusedMap,
  repositoryPath,
  scaleTestTimeout,
  selectPackagesToTrace,
  sourceOf,
  testScript,
  writeFileAtomic,
} from "../reach.ts";
import {
  boolean,
  FILES,
  lion,
  NOW,
  path,
  reached,
  someOf,
  TESTS,
} from "./affected-test-helpers.ts";
import { between, element, word } from "./generators.ts";

describe("reach map tracing, checkpoints, and target resolution", () => {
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
      const formattedPicked = picked.map((targetPath) => {
        const base = useSuffix
          ? (targetPath.split("/").at(-1) ?? targetPath)
          : targetPath;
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
      const rawMap: Pick<ReachMap, "tests"> = {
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
      const stragglers = findTestStragglers(rawMap, {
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
});
