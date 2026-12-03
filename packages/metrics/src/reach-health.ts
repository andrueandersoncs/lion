/**
 * Pure leaf analyzers for reach-map health (straggler budgets, unmapped disk
 * tests, and cross-package/grid isolation invariants). Kept dependency-free so
 * `policy.ts`, `reach.ts`, and `affected-cli.ts` can share them without any
 * import cycle.
 */

export interface ReachEntryLike {
  readonly package: string;
  readonly reaches: readonly string[];
  readonly repository: boolean;
  readonly seconds: number;
  readonly test: string;
}

export interface ReachMapLike {
  readonly tests: readonly ReachEntryLike[];
}

const isCommandTest = (test: string): boolean => test.includes(": ");

export interface TestStraggler {
  readonly package: string;
  readonly packageSeconds: number;
  readonly reasons: readonly ("duration" | "share")[];
  readonly seconds: number;
  readonly share: number;
  readonly test: string;
}

export interface StragglerBudget {
  readonly maxPackageShare?: number | undefined;
  readonly maxSeconds?: number | undefined;
  readonly minPackageSecondsForShare?: number | undefined;
}

export const DEFAULT_STRAGGLER_MAX_SECONDS = 120;
export const DEFAULT_STRAGGLER_MAX_SHARE = 0.35;
export const DEFAULT_STRAGGLER_MIN_PKG_SECONDS = 30;

/**
 * Surfaces test files in a reach map that exceed either a duration ceiling or a
 * package wall-clock share ceiling, sorted slowest-first.
 */
export const findTestStragglers = (
  map: ReachMapLike,
  budget?: StragglerBudget
): readonly TestStraggler[] => {
  const maxSeconds = budget?.maxSeconds ?? DEFAULT_STRAGGLER_MAX_SECONDS;
  const maxShare = budget?.maxPackageShare ?? DEFAULT_STRAGGLER_MAX_SHARE;
  const minPkgSeconds =
    budget?.minPackageSecondsForShare ?? DEFAULT_STRAGGLER_MIN_PKG_SECONDS;

  const pkgTotals = new Map<string, number>();
  for (const entry of map.tests) {
    if (isCommandTest(entry.test)) {
      continue;
    }
    pkgTotals.set(
      entry.package,
      (pkgTotals.get(entry.package) ?? 0) + entry.seconds
    );
  }

  const out: TestStraggler[] = [];
  for (const entry of map.tests) {
    if (isCommandTest(entry.test)) {
      continue;
    }
    const pkgTotal = pkgTotals.get(entry.package) ?? 0;
    const share = pkgTotal > 0 ? entry.seconds / pkgTotal : 0;
    const reasons: ("duration" | "share")[] = [];
    if (entry.seconds >= maxSeconds) {
      reasons.push("duration");
    }
    if (pkgTotal >= minPkgSeconds && share >= maxShare) {
      reasons.push("share");
    }
    if (reasons.length > 0) {
      out.push({
        package: entry.package,
        packageSeconds: pkgTotal,
        reasons,
        seconds: entry.seconds,
        share,
        test: entry.test,
      });
    }
  }
  return out.sort(
    (a, b) => b.seconds - a.seconds || a.test.localeCompare(b.test)
  );
};

/**
 * Returns test files present on disk that are missing from `map.tests` (and
 * would otherwise run conservatively as `repository: true` on every commit).
 */
export const findUnmappedDiskTests = (
  map: ReachMapLike,
  diskTests: readonly string[]
): readonly string[] => {
  const mapped = new Set(map.tests.map((entry) => entry.test));
  return [...new Set(diskTests.filter((test) => !mapped.has(test)))].sort();
};

export interface ReachIsolationViolation {
  readonly reached: string;
  readonly test: string;
}

const CORE_FORBIDDEN_REACH_PREFIXES = [
  "packages/metrics/",
  "packages/cli/",
  "packages/history/",
  "policy/",
  "history/",
] as const;

const GRID_TEST_PREFIX = "packages/metrics/src/tests/grid";

const GRID_FORBIDDEN_REACH_FILES = new Set([
  "packages/metrics/src/affected-cli.ts",
  "packages/metrics/src/affected.ts",
  "packages/metrics/src/merge-driver.ts",
  "packages/metrics/src/merge-main.ts",
  "packages/metrics/src/mutation.ts",
  "packages/metrics/src/policy.ts",
  "packages/metrics/src/reach.ts",
  "packages/metrics/src/regen.ts",
]);

const isolationViolationsForEntry = (
  entry: ReachEntryLike
): readonly ReachIsolationViolation[] => {
  if (entry.repository || isCommandTest(entry.test)) {
    return [];
  }
  const violations: ReachIsolationViolation[] = [];
  if (entry.package === "packages/core") {
    for (const file of entry.reaches) {
      if (
        CORE_FORBIDDEN_REACH_PREFIXES.some((prefix) => file.startsWith(prefix))
      ) {
        violations.push({ reached: file, test: entry.test });
      }
    }
  }
  if (entry.test.startsWith(GRID_TEST_PREFIX)) {
    for (const file of entry.reaches) {
      if (GRID_FORBIDDEN_REACH_FILES.has(file)) {
        violations.push({ reached: file, test: entry.test });
      }
    }
  }
  return violations;
};

/**
 * Detects cross-package or blast-radius reach-map isolation violations:
 * - Non-repository `@lionlang/core` tests reaching metrics/cli/history/policy paths
 * - Non-repository `grid*.test.ts` suites reaching unrelated metrics orchestration files
 */
export const findReachIsolationViolations = (
  map: ReachMapLike
): readonly ReachIsolationViolation[] =>
  map.tests
    .flatMap(isolationViolationsForEntry)
    .sort(
      (a, b) =>
        a.test.localeCompare(b.test) || a.reached.localeCompare(b.reached)
    );
