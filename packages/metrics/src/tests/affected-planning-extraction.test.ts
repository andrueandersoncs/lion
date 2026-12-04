/**
 * Property-based tests for spec-extracted `affected-planning.ts`, its
 * `affected-cli.ts` forwarding shims, and retirement of `affected-cli.ts`
 * from `LEGACY_TOOLING_FILE_CEILINGS`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import type { Reached } from "../affected.ts";
import {
  canonicalCheckKey as cliCanonicalCheckKey,
  findRuntimeFilesMissingDocs as cliFindRuntimeFilesMissingDocs,
  formatAffectedTimingSummary as cliFormatAffectedTimingSummary,
  formatParallelProgress as cliFormatParallelProgress,
  mapPackagesOf as cliMapPackagesOf,
  planPackageRuns as cliPlanPackageRuns,
  selectAffectedConcurrency as cliSelectAffectedConcurrency,
  selectContentionTimeoutScale as cliSelectContentionTimeoutScale,
  selectRefreshTargets as cliSelectRefreshTargets,
  selectVitestMaxWorkers as cliSelectVitestMaxWorkers,
} from "../affected-cli.ts";
import {
  canonicalCheckKey,
  findRuntimeFilesMissingDocs,
  formatAffectedTimingSummary,
  formatParallelProgress,
  mapPackagesOf,
  planPackageRuns,
  selectAffectedConcurrency,
  selectContentionTimeoutScale,
  selectRefreshTargets,
} from "../affected-planning.ts";
import { selectVitestMaxWorkers } from "../compute-slots.ts";
import {
  DEFAULT_TOOLING_FILE_LINE_CEILING,
  LEGACY_TOOLING_FILE_CEILINGS,
} from "../policy/tooling-file-size-ceiling.ts";
import { REPOSITORY } from "../sources.ts";

const envTagSchema = Schema.Literals(["unset", "empty", "zero", "valid"]);
const resolveEnvTag = (
  tag: "unset" | "empty" | "zero" | "valid"
): string | undefined => {
  switch (tag) {
    case "unset":
      return undefined;
    case "empty":
      return "";
    case "zero":
      return "0";
    case "valid":
      return "4";
    default:
      return undefined;
  }
};

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 32 }))
);

const slugArb = Arbitrary.schema(
  Schema.Literals(["alpha", "beta", "gamma", "delta"])
);

describe("spec-extracted affected-planning & retired affected-cli ceiling", () => {
  it.prop(
    "affected-cli.ts stays under the universal 1,000-line ceiling and has no legacy grandfather entry",
    {
      pkg: Arbitrary.schema(
        Schema.Literals(["packages/core", "packages/metrics"])
      ),
      slug: slugArb,
    },
    ({ pkg, slug }) => {
      const cliSource = readFileSync(
        join(REPOSITORY, "packages/metrics/src/affected-cli.ts"),
        "utf8"
      );
      const lineCount = cliSource.split("\n").length;
      expect(lineCount).toBeLessThanOrEqual(DEFAULT_TOOLING_FILE_LINE_CEILING);
      expect(
        Object.hasOwn(
          LEGACY_TOOLING_FILE_CEILINGS,
          "packages/metrics/src/affected-cli.ts"
        )
      ).toBe(false);

      const map = {
        commit: "abcdef1234567",
        tests: [
          {
            package: pkg,
            packages: ["packages/cli"],
            reaches: [],
            repository: false,
            seconds: 1,
            test: `${pkg}/src/tests/${slug}.test.ts`,
          },
        ],
      };
      expect(cliMapPackagesOf(map)).toEqual(mapPackagesOf(map));
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "concurrency, worker-budget, and timeout-scale helpers match affected-cli shims and respect overrides",
    {
      concurrency: smallInt,
      cpuCount: smallInt,
      envTag: Arbitrary.schema(envTagSchema),
      load1m: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }))
      ),
    },
    ({ concurrency, cpuCount, envTag, load1m }) => {
      const envValue = resolveEnvTag(envTag);
      const c = selectAffectedConcurrency(cpuCount, load1m, envValue);
      expect(cliSelectAffectedConcurrency(cpuCount, load1m, envValue)).toBe(c);
      expect(c).toBeGreaterThanOrEqual(1);
      if (envValue === "4") {
        expect(c).toBe(4);
      } else if (load1m >= cpuCount) {
        expect(c).toBe(1);
      }

      const w = selectVitestMaxWorkers(cpuCount, concurrency, envValue);
      expect(cliSelectVitestMaxWorkers(cpuCount, concurrency, envValue)).toBe(
        w
      );
      if (envValue === "4") {
        expect(w).toBe(4);
      } else if (concurrency <= 1) {
        expect(w).toBeUndefined();
      } else {
        expect(w).toBeGreaterThanOrEqual(1);
      }

      const scale = selectContentionTimeoutScale(concurrency, envValue);
      expect(cliSelectContentionTimeoutScale(concurrency, envValue)).toBe(
        scale
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "canonicalCheckKey strips both forms of --maxWorkers and is idempotent across forwarding shims",
    {
      folder: Arbitrary.schema(
        Schema.Literals(["packages/core", "packages/metrics"])
      ),
      testName: slugArb,
      workers: smallInt,
    },
    ({ folder, testName, workers }) => {
      const testPath = `src/tests/${testName}.test.ts`;
      const base = canonicalCheckKey(folder, "bunx", [
        "vitest",
        "run",
        testPath,
      ]);
      const withEq = canonicalCheckKey(folder, "bunx", [
        "vitest",
        "run",
        `--maxWorkers=${workers}`,
        testPath,
      ]);
      const withSplit = canonicalCheckKey(folder, "bunx", [
        "vitest",
        "run",
        "--maxWorkers",
        String(workers),
        testPath,
      ]);
      expect(withEq).toBe(base);
      expect(withSplit).toBe(base);
      expect(
        cliCanonicalCheckKey(folder, "bunx", [
          "vitest",
          "run",
          `--maxWorkers=${workers}`,
          testPath,
        ])
      ).toBe(base);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "planPackageRuns, selectRefreshTargets, findRuntimeFilesMissingDocs, and formatters match shims",
    {
      event: Arbitrary.schema(Schema.Literals(["cached", "done", "start"])),
      hasDocsModel: Schema.Boolean,
      includeDeleted: Schema.Boolean,
      passed: Schema.Boolean,
      slug: slugArb,
      workers: smallInt,
    },
    ({ event, hasDocsModel, includeDeleted, passed, slug, workers }) => {
      const presentTest = `packages/metrics/src/tests/${slug}.test.ts`;
      const deletedTest = `packages/metrics/src/tests/deleted-${slug}.test.ts`;
      const tests: Reached[] = [
        {
          package: "packages/metrics",
          packages: [],
          reaches: [],
          repository: false,
          seconds: 2.5,
          test: presentTest,
        },
        ...(includeDeleted
          ? [
              {
                package: "packages/metrics",
                packages: [],
                reaches: [],
                repository: false,
                seconds: 1,
                test: deletedTest,
              },
            ]
          : []),
      ];
      const opts = {
        fileExists: (rel: string) => rel === presentTest,
        maxWorkers: workers,
      };
      const plans = planPackageRuns(tests, opts);
      expect(cliPlanPackageRuns(tests, opts)).toEqual(plans);
      expect(plans.length).toBe(1);
      expect(plans[0]?.commands[0]).toContain(`--maxWorkers=${workers}`);
      expect(plans[0]?.commands[0]).not.toContain(
        `src/tests/deleted-${slug}.test.ts`
      );

      const refreshed = selectRefreshTargets(
        [presentTest],
        new Set<string>(),
        [presentTest],
        []
      );
      expect(
        cliSelectRefreshTargets(
          [presentTest],
          new Set<string>(),
          [presentTest],
          []
        )
      ).toEqual(refreshed);
      expect(refreshed.untracedCount).toBe(1);

      const staged = [
        `specs/metrics/${slug}.lion.json`,
        `packages/core/src/${slug}.ts`,
        `packages/core/src/tests/${slug}.test.ts`,
        ...(hasDocsModel ? ["docs-model/repo/guidelines.json"] : []),
      ];
      const missing = findRuntimeFilesMissingDocs(staged);
      expect(cliFindRuntimeFilesMissingDocs(staged)).toEqual(missing);
      expect(missing.length).toBe(hasDocsModel ? 0 : 2);

      const details = {
        check: presentTest,
        index: 1,
        passed,
        seconds: 1.2,
        total: 2,
        tree: "1234567890",
      };
      expect(cliFormatParallelProgress(event, details)).toBe(
        formatParallelProgress(event, details)
      );

      const timings = [
        { cached: false, check: presentTest, passed, seconds: 1.2 },
      ];
      expect(cliFormatAffectedTimingSummary(timings, 1.2)).toBe(
        formatAffectedTimingSummary(timings, 1.2)
      );
    },
    { arbitrary: { runs: 30 } }
  );
});
