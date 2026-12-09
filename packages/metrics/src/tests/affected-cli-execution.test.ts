import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { Reached } from "../affected.ts";
import {
  type AffectedCheckTiming,
  extractFailureHighlights,
  findRuntimeFilesMissingDocs,
  formatAffectedTimingSummary,
  formatParallelProgress,
  PRECOMMIT_DOCS_CHECK,
  planPackageRuns,
  preVerifiedChecksForTree,
  selectAffectedConcurrency,
  selectContentionTimeoutScale,
  selectVitestMaxWorkers,
} from "../affected-cli.ts";
import { refusedMap } from "../reach.ts";
import {
  extractVitestJsonFailures,
  formatCommandFailureTail,
  formatVitestFailureReport,
} from "../vitest-failures.ts";
import { boolean, someOf } from "./affected-test-helpers.ts";
import { between, element, word } from "./generators.ts";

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

describe("affected CLI caching and timing summaries", () => {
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
});
