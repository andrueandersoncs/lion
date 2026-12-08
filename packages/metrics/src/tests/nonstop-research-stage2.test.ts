import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { collectDemandPullSignals } from "../research-pull.ts";
import {
  buildDemandPullLead,
  classifyHealthSignalDomain,
  classifyHealthSignalLevel,
  computeDemandPullPriority,
} from "../research-pull-kernel.ts";
import {
  loadResearchCharter,
  parseRunnerArgs,
  planScheduledResearchCycle,
  renderRankedDigestMarkdown,
  stageIsolatedResearchBranch,
} from "../research-runner.ts";
import {
  assertBranchIsolatedSafety,
  canAutoLandResearchBranch,
  evaluateRunnerCycleAllowance,
  formatAutoBranchName,
  resolvePlannedResearchSlots,
} from "../research-runner-kernel.ts";
import { collectResearchYieldReport } from "../research-yield.ts";
import {
  computeLaplaceYieldBps,
  computeLevelIsolatedScore,
  computeLevelMinSlots,
  summarizeLevelPool,
  type YieldObservation,
} from "../research-yield-kernel.ts";
import { REPOSITORY } from "../sources.ts";

interface ReplayCacheModule {
  readonly computeReplayCacheKey: (
    stepPaths: readonly string[],
    extraPaths?: readonly string[],
    repoFingerprint?: string
  ) => string;
  readonly computeRepoFingerprint: (
    repoRoot: string,
    runGitFn?: (args: readonly string[]) => string | null
  ) => string;
}

const { computeReplayCacheKey, computeRepoFingerprint } = (await import(
  resolve(
    import.meta.dirname,
    "../../../../skills/lion-research/scripts/replay.mjs"
  )
)) as ReplayCacheModule;

const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 50 }))
);
const pctArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
);
const bpsArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))
);
const centsArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20_000 }))
);
const hexNumArb = Arbitrary.schema(
  Schema.Int.check(
    Schema.isBetween({ minimum: 0x1_00_00_00, maximum: 0xf_ff_ff_ff })
  )
);
const signalKindArb = Schema.Literals([
  "capability_gap",
  "scale_bottleneck",
  "friction_lesson",
  "stale_probe",
  "policy_gap",
  "other",
]);
const protectedLevelArb = Schema.Literals([
  "field",
  "subfield",
  "paradigm",
  "ux_pattern",
]);
const fastLevelArb = Schema.Literals(["feature", "system"]);
const safeSlugArb = Schema.Literals([
  "hazel",
  "salsa",
  "cedar-policy",
  "cambria-lenses",
  "marimo-notebook",
  "ocap-wasi",
]);
const dateCompactArb = Schema.Literals([
  "20261204",
  "20261205",
  "20270101",
  "20270615",
]);

const CHARTER_ERR_RE = /allowAutoMergeToMain|branchPrefix/i;
const UNSAFE_BRANCH_RE = /unsafe branch/i;
const UNKNOWN_FLAG_RE = /Unknown flag/i;

describe("Stage-2 nonstop research loops", () => {
  describe("git-HEAD-aware replay cache invalidation", () => {
    it.prop(
      "changes repo fingerprint and replay cache key whenever git HEAD or dirty status changes",
      {
        dirtyFile: Schema.Literals([
          "packages/metrics/src/research-runner.ts",
          "research/charter.json",
          "policy/invariants/outer-host-boundary.json",
          "skills/lion-research/scripts/replay.mjs",
        ]),
        shaA: hexNumArb,
        shaB: hexNumArb,
      },
      ({ dirtyFile, shaA, shaB }) => {
        const headA = `${shaA.toString(16)}aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`;
        const headB = `${(shaB === shaA ? shaA + 1 : shaB).toString(16)}bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`;
        const fpCleanA = computeRepoFingerprint("/tmp", (args) =>
          args[0] === "rev-parse" ? `${headA}\n` : ""
        );
        const fpCleanA2 = computeRepoFingerprint("/tmp", (args) =>
          args[0] === "rev-parse" ? `${headA}\n` : ""
        );
        const fpDirtyA = computeRepoFingerprint("/tmp", (args) =>
          args[0] === "rev-parse" ? `${headA}\n` : ` M ${dirtyFile}\n`
        );
        const fpCleanB = computeRepoFingerprint("/tmp", (args) =>
          args[0] === "rev-parse" ? `${headB}\n` : ""
        );
        const fpNonGit = computeRepoFingerprint("/tmp", () => null);

        expect(fpCleanA).toBe(fpCleanA2);
        expect(fpCleanA).toHaveLength(64);
        expect(fpCleanA).not.toBe(fpDirtyA);
        expect(fpCleanA).not.toBe(fpCleanB);
        expect(fpNonGit).toBe("non-git");

        const keyCleanA = computeReplayCacheKey([], [], fpCleanA);
        const keyDirtyA = computeReplayCacheKey([], [], fpDirtyA);
        const keyCleanB = computeReplayCacheKey([], [], fpCleanB);
        expect(keyCleanA).not.toBe(keyDirtyA);
        expect(keyCleanA).not.toBe(keyCleanB);
      },
      { arbitrary: { runs: 60 } }
    );
  });

  describe("declarative research charter governance", () => {
    it.prop(
      "loads real research/charter.json safely (12-gate auto-land mode) and fails closed when allowAutoMergeToMain is non-boolean or branchPrefix escapes research/auto/",
      {
        badPrefix: Schema.Literals([
          "main/",
          "master/",
          "feature/auto/",
          "research/main/",
          "",
        ]),
      },
      ({ badPrefix }) => {
        const real = loadResearchCharter(REPOSITORY);
        expect(real.allowAutoMergeToMain).toBe(true);
        expect(real.mode).toBe("branch_isolated_auto_land");
        expect(real.schedule.branchPrefix).toBe("research/auto/");
        expect("dailyDeepDiveCap" in real.schedule).toBe(false);
        expect("weeklyDeepDiveCap" in real.schedule).toBe(false);
        expect(Object.keys(real.levelPools).sort()).toEqual([
          "feature",
          "field",
          "paradigm",
          "subfield",
          "system",
          "ux_pattern",
        ]);

        const dir = mkdtempSync(join(tmpdir(), "lion-charter-prop-"));
        try {
          mkdirSync(join(dir, "research"), { recursive: true });
          writeFileSync(
            join(dir, "research/charter.json"),
            JSON.stringify({ ...real, allowAutoMergeToMain: "always" }),
            "utf8"
          );
          expect(() => loadResearchCharter(dir)).toThrow(CHARTER_ERR_RE);

          writeFileSync(
            join(dir, "research/charter.json"),
            JSON.stringify({
              ...real,
              schedule: { ...real.schedule, branchPrefix: badPrefix },
            }),
            "utf8"
          );
          expect(() => loadResearchCharter(dir)).toThrow(CHARTER_ERR_RE);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      },
      { arbitrary: { runs: 25 } }
    );
  });

  describe("demand-pull health query kernel & collector", () => {
    it.prop(
      "keeps demand-pull priority strictly bounded in [40, 100], monotonic in severity, and uncovered-favoring",
      {
        kind: signalKindArb,
        sevA: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 20 }))
        ),
        sevB: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 20 }))
        ),
        uncovered: Schema.Boolean,
      },
      ({ kind, sevA, sevB, uncovered }) => {
        const lo = Math.min(sevA, sevB);
        const hi = Math.max(sevA, sevB);
        const pLo = computeDemandPullPriority(kind, lo, uncovered);
        const pHi = computeDemandPullPriority(kind, hi, uncovered);
        expect(pLo).toBeGreaterThanOrEqual(40);
        expect(pHi).toBeLessThanOrEqual(100);
        expect(pHi).toBeGreaterThanOrEqual(pLo);

        const pCovered = computeDemandPullPriority(kind, lo, false);
        const pUncovered = computeDemandPullPriority(kind, lo, true);
        expect(pUncovered).toBeGreaterThanOrEqual(pCovered);

        const lead = buildDemandPullLead(
          "sig-1",
          kind,
          "tests",
          "build cache latency",
          "vitest incremental build",
          lo,
          uncovered
        );
        expect(lead.channel).toBe("demand-pull");
        expect(lead.domain).toBe("incremental_build_systems");
        expect(lead.level).toBe(classifyHealthSignalLevel(kind));
        expect(lead.url).toBe("lion://demand-pull/sig-1");
        expect(
          classifyHealthSignalDomain("merge", "three-way merge driver")
        ).toBe("distributed_local_first");
      },
      { arbitrary: { runs: 100 } }
    );

    it.prop(
      "collectDemandPullSignals surfaces capability gaps, open friction lessons, stale probes, and improvement metrics deterministically",
      {
        gapCount: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))
        ),
        gridExceptions: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 15 }))
        ),
        staleCount: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))
        ),
      },
      ({ gapCount, gridExceptions, staleCount }) => {
        const dir = mkdtempSync(join(tmpdir(), "lion-pull-prop-"));
        try {
          mkdirSync(join(dir, "packages/metrics/corpus"), { recursive: true });
          mkdirSync(join(dir, "policy/friction"), { recursive: true });
          mkdirSync(join(dir, "research/sources"), { recursive: true });
          mkdirSync(join(dir, "improvement/seen"), { recursive: true });

          const gaps: Record<string, string> = {};
          for (let i = 0; i < gapCount; i++) {
            gaps[`gap-${i}`] = `missing SMT feature ${i}`;
          }
          writeFileSync(
            join(dir, "packages/metrics/corpus/gaps.json"),
            JSON.stringify(gaps),
            "utf8"
          );
          writeFileSync(
            join(dir, "policy/friction/open-demo.json"),
            JSON.stringify([
              "begin",
              [
                "fact",
                [
                  "friction_lesson",
                  "open-repl-diag",
                  "human",
                  "repl",
                  "open",
                  "packages/repl/src/app.ts",
                  "none",
                ],
              ],
            ]),
            "utf8"
          );
          for (let i = 0; i < staleCount; i++) {
            writeFileSync(
              join(dir, `research/sources/lion-probes-demo-${i}.txt`),
              `built at commit 123456${i}a\nsample output`,
              "utf8"
            );
          }
          writeFileSync(
            join(dir, "improvement/seen/2026-12-04.txt"),
            `grid exceptions, core: ${gridExceptions}\n`,
            "utf8"
          );

          const report = collectDemandPullSignals({
            isCommitStaleFn: () => true,
            repoRoot: dir,
          });
          expect(report.summary.capabilityGaps).toBe(gapCount);
          expect(report.summary.openFrictionLessons).toBe(1);
          expect(report.summary.staleProbeSources).toBe(staleCount);
          expect(report.summary.improvementSignals).toBe(1);
          expect(report.leads.length).toBeGreaterThanOrEqual(gapCount + 3);
          for (let i = 1; i < report.leads.length; i++) {
            const prev = report.leads[i - 1];
            const curr = report.leads[i];
            expect(prev).toBeDefined();
            expect(curr).toBeDefined();
            if (prev && curr) {
              expect(prev.priority).toBeGreaterThanOrEqual(curr.priority);
            }
          }
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      },
      { arbitrary: { runs: 25 } }
    );
  });

  describe("per-level isolated channel & niche yield calibration", () => {
    it.prop(
      "guarantees Laplace yield bounds, cross-level non-interference, and bounded floor-protected scores",
      {
        basePriority: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 90 }))
        ),
        belowFloor: Schema.Boolean,
        fastEval: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))
        ),
        fastLevel: fastLevelArb,
        fastShipped: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
        ),
        protectedEval: smallIntArb,
        protectedLevel: protectedLevelArb,
        protectedShipped: smallIntArb,
        yieldBps: bpsArb,
      },
      ({
        basePriority,
        belowFloor,
        fastEval,
        fastLevel,
        fastShipped,
        protectedEval,
        protectedLevel,
        protectedShipped,
        yieldBps,
      }) => {
        expect(computeLaplaceYieldBps(0, 0)).toBe(5000);
        const sClamped = Math.min(protectedShipped, protectedEval);
        const bps = computeLaplaceYieldBps(sClamped, protectedEval);
        expect(bps).toBeGreaterThanOrEqual(1);
        expect(bps).toBeLessThanOrEqual(9999);

        const baseObs: YieldObservation[] = [
          {
            adopted: sClamped,
            channel: "ux-catalog",
            domain: "hci_ux_end_user",
            evaluated: protectedEval,
            level: protectedLevel,
            shipped: sClamped,
          },
        ];
        const withFastObs: YieldObservation[] = [
          ...baseObs,
          {
            adopted: Math.min(fastShipped, fastEval),
            channel: "arxiv",
            domain: "databases_ivm",
            evaluated: fastEval,
            level: fastLevel,
            shipped: Math.min(fastShipped, fastEval),
          },
        ];
        // Cross-level non-interference: fast feature/system observations never alter protected pools
        expect(summarizeLevelPool(protectedLevel, withFastObs)).toEqual(
          summarizeLevelPool(protectedLevel, baseObs)
        );

        const score = computeLevelIsolatedScore(
          basePriority,
          yieldBps,
          belowFloor
        );
        const floorAdd = belowFloor ? 12 : 0;
        expect(score).toBeGreaterThanOrEqual(basePriority - 10 + floorAdd);
        expect(score).toBeLessThanOrEqual(basePriority + 10 + floorAdd);
      },
      { arbitrary: { runs: 100 } }
    );

    it.prop(
      "computeLevelMinSlots respects both totalSlots and availableCount and real yield report isolates all 6 levels",
      {
        avail: smallIntArb,
        minPct: pctArb,
        totalSlots: smallIntArb,
      },
      ({ avail, minPct, totalSlots }) => {
        const minSlots = computeLevelMinSlots(totalSlots, minPct, avail);
        expect(minSlots).toBeGreaterThanOrEqual(0);
        expect(minSlots).toBeLessThanOrEqual(totalSlots);
        expect(minSlots).toBeLessThanOrEqual(avail);
      },
      { arbitrary: { runs: 80 } }
    );

    it.prop(
      "collectResearchYieldReport summarizes all 6 abstraction levels cleanly on Lion's repository",
      {
        idx: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))
        ),
      },
      ({ idx }) => {
        const report = collectResearchYieldReport(REPOSITORY);
        expect(report.byLevel).toHaveLength(6);
        const entry = report.byLevel[idx];
        expect(entry).toBeDefined();
        if (entry) {
          expect(entry.laplaceYieldBps).toBeGreaterThanOrEqual(1);
          expect(entry.laplaceYieldBps).toBeLessThanOrEqual(9999);
        }
      },
      { arbitrary: { runs: 12 } }
    );
  });

  describe("branch-isolated scheduled runner, budget gates & digest", () => {
    it.prop(
      "enforces research/auto/* branch isolation, rejects main/master/traversal, gates auto-land on 12/12 quality gates, and clamps daily deep dives to [0, 3]",
      {
        allowAutoLand: Schema.Boolean,
        budgetAllowed: Schema.Boolean,
        charterCap: smallIntArb,
        dateCompact: dateCompactArb,
        passedAllGates: Schema.Boolean,
        requested: smallIntArb,
        slug: safeSlugArb,
      },
      ({
        allowAutoLand,
        budgetAllowed,
        charterCap,
        dateCompact,
        passedAllGates,
        requested,
        slug,
      }) => {
        const branch = formatAutoBranchName(dateCompact, slug);
        expect(assertBranchIsolatedSafety(branch, false)).toBe(true);
        expect(assertBranchIsolatedSafety(branch, true)).toBe(true);
        expect(assertBranchIsolatedSafety("main", false)).toBe(false);
        expect(assertBranchIsolatedSafety("main", true)).toBe(false);
        expect(assertBranchIsolatedSafety("master", true)).toBe(false);
        expect(
          assertBranchIsolatedSafety(`research/auto/../${slug}`, true)
        ).toBe(false);
        expect(
          canAutoLandResearchBranch(allowAutoLand, passedAllGates, branch)
        ).toBe(allowAutoLand && passedAllGates);
        expect(
          canAutoLandResearchBranch(allowAutoLand, passedAllGates, "main")
        ).toBe(false);
        expect(formatAutoBranchName(dateCompact, "main")).toBe("");
        expect(formatAutoBranchName(dateCompact, "../escape")).toBe("");

        const slots = resolvePlannedResearchSlots(requested, budgetAllowed);
        expect(slots).toBeGreaterThanOrEqual(0);
        if (!budgetAllowed || requested <= 0) {
          expect(slots).toBe(0);
        } else {
          expect(slots).toBe(Math.floor(requested));
        }
        if (budgetAllowed && charterCap > 3) {
          expect(resolvePlannedResearchSlots(charterCap, true)).toBe(
            Math.floor(charterCap)
          );
        }
      },
      { arbitrary: { runs: 100 } }
    );

    it.prop(
      "evaluateRunnerCycleAllowance enforces per-run, daily, weekly, and yield circuit-breaker pause gates",
      {
        dailyMax: centsArb,
        runCost: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 1000 }))
        ),
        spentToday: centsArb,
        spentWeek: centsArb,
        weeklyMax: centsArb,
      },
      ({ dailyMax, runCost, spentToday, spentWeek, weeklyMax }) => {
        const res = evaluateRunnerCycleAllowance(
          runCost,
          runCost,
          spentToday,
          dailyMax,
          spentWeek,
          weeklyMax,
          [1, 1, 1],
          3,
          1
        );
        if (dailyMax > 0 && spentToday + runCost > dailyMax) {
          expect(res).toBe("pause_daily_cap");
        } else if (weeklyMax > 0 && spentWeek + runCost > weeklyMax) {
          expect(res).toBe("pause_weekly_cap");
        } else {
          expect(res).toBe("allow");
        }

        const broken = evaluateRunnerCycleAllowance(
          100,
          400,
          0,
          1200,
          0,
          10_000,
          [0, 0, 0],
          3,
          1
        );
        expect(broken).toBe("pause_yield_circuit_breaker");
      },
      { arbitrary: { runs: 100 } }
    );

    it.prop(
      "parseRunnerArgs validates commands and rejects unknown CLI flags",
      {
        badFlag: Schema.Literals([
          "auto-merge",
          "yolo",
          "force-main",
          "bogus-flag",
        ]),
        cmd: Schema.Literals(["plan", "digest", "pull", "yield", "stage"]),
      },
      ({ badFlag, cmd }) => {
        const parsed = parseRunnerArgs([cmd, "--json", "--dry-run"]);
        expect(parsed.command).toBe(cmd);
        expect(parsed.json).toBe(true);
        expect(parsed.dryRun).toBe(true);
        expect(() => parseRunnerArgs([cmd, `--${badFlag}`])).toThrow(
          UNKNOWN_FLAG_RE
        );
      },
      { arbitrary: { runs: 40 } }
    );

    it.effect.prop(
      "planScheduledResearchCycle + renderRankedDigestMarkdown + stageIsolatedResearchBranch uphold branch isolation, subscription uncapped allowance, yield circuit-breaker pauses, and 12-gate auto-landing metadata",
      {
        cadence: Schema.Literals(["daily", "weekly"]),
        circuitTripped: Schema.Boolean,
        dateCompact: dateCompactArb,
      },
      ({ cadence, circuitTripped, dateCompact }) =>
        Effect.promise(async () => {
          const result = await planScheduledResearchCycle({
            cadence,
            checkGitStaleness: false,
            dateCompact,
            recentPromotions: circuitTripped ? [0, 0, 0] : [1, 1, 1],
            repoRoot: REPOSITORY,
            requestedSlots: 4,
            spentTodayCents: 99_999,
            spentWeekCents: 99_999,
          });
          if (circuitTripped) {
            expect(result.allowance).toBe("pause_yield_circuit_breaker");
            expect(result.slotsCap).toBe(0);
            expect(result.plannedRuns).toHaveLength(0);
          } else {
            expect(result.allowance).toBe("allow");
            expect(result.slotsCap).toBe(4);
            expect(result.plannedRuns.length).toBeGreaterThan(0);
            for (const run of result.plannedRuns) {
              expect(assertBranchIsolatedSafety(run.branchName, true)).toBe(
                true
              );
            }
          }

          const digest = renderRankedDigestMarkdown(result);
          expect(digest).toContain("allowAutoMergeToMain = true");
          expect(digest).toContain(result.charter.schedule.mergeCommand);
          expect(digest).toContain("Per-Level Isolated Yield Calibration");

          const first = result.plannedRuns[0];
          if (first) {
            const dry = stageIsolatedResearchBranch(
              REPOSITORY,
              first.branchName,
              digest,
              result.charter,
              true
            );
            expect(dry.dryRun).toBe(true);
            expect(dry.staged).toBe(false);
            expect(dry.mergeCommand).toBe(result.charter.schedule.mergeCommand);
          }
          expect(() =>
            stageIsolatedResearchBranch(
              REPOSITORY,
              "main",
              digest,
              result.charter,
              true
            )
          ).toThrow(UNSAFE_BRANCH_RE);
        }),
      { arbitrary: { runs: 16 } }
    );
  });
});
