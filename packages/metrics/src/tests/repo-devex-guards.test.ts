import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  BASE_VITEST_TIMEOUT_MS,
  computeSharedVitestConfig,
  loadScaledBudgetMs,
  MAX_LOAD_SCALE,
} from "../../../../vitest.shared.ts";
import {
  ARTIFACT_OUTPUT_FILES,
  ARTIFACT_OUTPUT_PREFIXES,
  DOCS_OUTPUT_FILES,
  DOCS_OUTPUT_PREFIXES,
  HISTORY_OUTPUT_FILES,
} from "../generated-paths.ts";
import { findMissingResearchReadmeRuns } from "../merge-main.ts";
import {
  findAffectedScopeOverlaps,
  findRawWallClockAssertions,
} from "../policy.ts";
import { REPOSITORY } from "../sources.ts";

const DOCS_CHECK_GREP_RE = /grep -qE '([^']+)'; then\r?\n\s*DOCS_TREE=/;

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const bool = Arbitrary.schema(Schema.Boolean);
const runSlug = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(3),
    Schema.isMaxLength(24),
    Schema.isPattern(/^[a-z][a-z0-9_-]*$/)
  )
);

describe("repository DevEx guards (Vitest scaling, research index, pre-commit fail-fast)", () => {
  it.prop(
    "scales testTimeout monotonically with host load ratio and traceScale, and throttles maxWorkers only when load ratio exceeds 1.5",
    {
      cpuCount: int(1, 32),
      deltaLoad: int(1, 32),
      load1m: int(0, 64),
      traceScale: int(1, 4),
    },
    ({ cpuCount, deltaLoad, load1m, traceScale }) => {
      const low = computeSharedVitestConfig(
        load1m,
        cpuCount,
        BASE_VITEST_TIMEOUT_MS,
        MAX_LOAD_SCALE,
        1
      );
      const higherLoad = computeSharedVitestConfig(
        load1m + deltaLoad,
        cpuCount,
        BASE_VITEST_TIMEOUT_MS,
        MAX_LOAD_SCALE,
        1
      );
      const traced = computeSharedVitestConfig(
        load1m,
        cpuCount,
        BASE_VITEST_TIMEOUT_MS,
        MAX_LOAD_SCALE,
        traceScale
      );

      expect(low.fsModuleCache).toBe(true);
      expect(low.testTimeout).toBeGreaterThanOrEqual(BASE_VITEST_TIMEOUT_MS);
      expect(low.testTimeout).toBeLessThanOrEqual(
        BASE_VITEST_TIMEOUT_MS * MAX_LOAD_SCALE
      );
      expect(higherLoad.testTimeout).toBeGreaterThanOrEqual(low.testTimeout);
      expect(traced.testTimeout).toBeGreaterThanOrEqual(low.testTimeout);

      const loadRatio = load1m / cpuCount;
      if (loadRatio > 1.5) {
        expect(low.maxWorkers).toBeDefined();
        expect(low.maxWorkers).toBeGreaterThanOrEqual(2);
      } else {
        expect(low.maxWorkers).toBeUndefined();
      }
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "findMissingResearchReadmeRuns reports exactly the runs absent from the markdown table, and the live repository research/README.md covers every run report",
    {
      includeA: bool,
      includeB: bool,
      runA: runSlug,
      runB: runSlug,
    },
    ({ includeA, includeB, runA, runB }) => {
      const distinctB = runB === runA ? `${runB}-b` : runB;
      const lines = [
        "| Run | Steps | Summary |",
        ...(includeA ? [`| \`${runA}\` (2026-12-02) | 01 | A |`] : []),
        ...(includeB ? [`| \`${distinctB}\` (2026-12-02) | 02 | B |`] : []),
      ];
      const missing = findMissingResearchReadmeRuns(lines.join("\n"), [
        runA,
        distinctB,
      ]);
      const expected = [
        ...(includeA ? [] : [runA]),
        ...(includeB ? [] : [distinctB]),
      ].sort();
      expect(missing).toEqual(expected);

      // Live repository invariant: every research/runs/<name>/report.md is listed.
      const readme = readFileSync(
        join(REPOSITORY, "research/README.md"),
        "utf8"
      );
      const runsDir = join(REPOSITORY, "research/runs");
      const liveRuns = readdirSync(runsDir).filter((name) =>
        existsSync(join(runsDir, name, "report.md"))
      );
      expect(findMissingResearchReadmeRuns(readme, liveRuns)).toEqual([]);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    ".husky/pre-commit runs staged-file ultracite fix before typecheck, policy, and affected --run",
    {
      downstreamStep: Arbitrary.schema(
        Schema.Literals([
          "bun run typecheck",
          "bun run policy",
          "bun run affected --run",
        ])
      ),
    },
    ({ downstreamStep }) => {
      const hook = readFileSync(join(REPOSITORY, ".husky/pre-commit"), "utf8");
      const ultraciteAt = hook.indexOf("bunx ultracite fix");
      const downstreamAt = hook.indexOf(downstreamStep);
      expect(ultraciteAt).toBeGreaterThanOrEqual(0);
      expect(downstreamAt).toBeGreaterThan(ultraciteAt);
    },
    { arbitrary: { runs: 12 } }
  );

  it.prop(
    "git tree-transition hooks (.husky/post-merge, post-rewrite, post-checkout) all invoke merge-generated.ts to keep caches and dist/ fresh",
    {
      hookName: Arbitrary.schema(
        Schema.Literals(["post-merge", "post-rewrite", "post-checkout"])
      ),
    },
    ({ hookName }) => {
      const hookPath = join(REPOSITORY, ".husky", hookName);
      expect(existsSync(hookPath)).toBe(true);
      const hook = readFileSync(hookPath, "utf8");
      expect(hook).toContain("packages/metrics/merge-generated.ts");
      expect(hook).toContain(`--${hookName}`);
    },
    { arbitrary: { runs: 12 } }
  );

  it.prop(
    ".husky/pre-commit docs-check trigger matches every docs-owned output and excludes every history/artifact-owned output",
    {
      docOutput: Arbitrary.schema(
        Schema.Literals<readonly string[]>([
          ...DOCS_OUTPUT_FILES,
          ...DOCS_OUTPUT_PREFIXES.map((prefix) => `${prefix}testing.md`),
        ])
      ),
      foreignOutput: Arbitrary.schema(
        Schema.Literals<readonly string[]>([
          ...HISTORY_OUTPUT_FILES,
          ...ARTIFACT_OUTPUT_FILES,
          ...ARTIFACT_OUTPUT_PREFIXES.map((prefix) => `${prefix}demo.html`),
        ])
      ),
    },
    ({ docOutput, foreignOutput }) => {
      const hook = readFileSync(join(REPOSITORY, ".husky/pre-commit"), "utf8");
      const match = DOCS_CHECK_GREP_RE.exec(hook);
      expect(match?.[1]).toBeDefined();
      const pattern = new RegExp(match?.[1] ?? "$^");
      expect(pattern.test(docOutput)).toBe(true);
      expect(pattern.test(foreignOutput)).toBe(false);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "findAffectedScopeOverlaps catches coarse/foreign generator scopes and findRawWallClockAssertions flags raw unscaled latency literals while allowing loadScaledBudgetMs",
    {
      budgetMs: int(50, 10_000),
      clock: Arbitrary.schema(Schema.Literals(["performance", "Date"])),
      foreignScope: Arbitrary.schema(
        Schema.Literals(["docs", "docs/changelog.html", "docs/artifacts"])
      ),
      ownScope: Arbitrary.schema(
        Schema.Literals([
          "docs/index.html",
          "docs/docs.html",
          "docs/llms.txt",
          "docs-model",
        ])
      ),
    },
    ({ budgetMs, clock, foreignScope, ownScope }) => {
      const check = "packages/site-runtime: bun run build-docs.ts --check";
      const badProgram = [
        "begin",
        ["fact", ["reads_scope", ["quote", check], ["quote", foreignScope]]],
      ];
      const goodProgram = [
        "begin",
        ["fact", ["reads_scope", ["quote", check], ["quote", ownScope]]],
      ];
      expect(findAffectedScopeOverlaps(badProgram).length).toBeGreaterThan(0);
      expect(findAffectedScopeOverlaps(goodProgram)).toEqual([]);

      const rawSnippet = `expect(${clock}.now() - started).toBeLessThan(${budgetMs});`;
      const scaledSnippet = `expect(${clock}.now() - started).toBeLessThan(loadScaledBudgetMs(${budgetMs}));`;
      expect(findRawWallClockAssertions(rawSnippet)).toHaveLength(1);
      expect(findRawWallClockAssertions(scaledSnippet)).toEqual([]);
      expect(loadScaledBudgetMs(budgetMs, 0, 8)).toBe(budgetMs);
      expect(loadScaledBudgetMs(budgetMs, 16, 8)).toBeGreaterThanOrEqual(
        budgetMs * 2
      );
    },
    { arbitrary: { runs: 40 } }
  );
});
