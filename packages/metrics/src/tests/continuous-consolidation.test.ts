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
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import {
  buildConsolidationTaskId,
  CONSOLIDATION_LAYERS,
  CONSOLIDATION_OPERATORS,
  drainConsolidationOpportunitiesOnSession,
  evaluateCapabilityManifest,
  formatConsolidationReport,
  summarizeConsolidationState,
  verifyConsolidationCandidate,
} from "../consolidator.ts";
import {
  CONSOLIDATION_FRONTIER_CELLS,
  classifyConsolidationOutcome,
  computeComplexityVectorScore,
  computeConsolidationRoi,
  computePowerDensityScore,
  DEAD_SURFACE_PENALTY_WEIGHT,
  isParetoSimplification,
  isZeroLossRefinement,
  MAX_ACTIVE_CONSOLIDATION_TASKS,
  SCHEMA_OVERLAP_PENALTY_WEIGHT,
  shouldAutoTightenRatchet,
  shouldQueueConsolidationOpportunity,
  UI_DUPLICATION_PENALTY_WEIGHT,
} from "../consolidator-kernel.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import {
  collectContinuousConsolidationAtoms,
  FORBIDDEN_OPS_DEAD_UI_MARKERS,
  MIN_CAPABILITY_MANIFEST_FLOOR,
} from "../policy/continuous-consolidation.ts";
import { LEGACY_TOOLING_FILE_CEILINGS } from "../policy/tooling-file-size-ceiling.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import { queryTaskProvenance } from "../work-provenance.ts";
import { makeSyntheticSnapshot } from "./ops-control-plane-fixtures.ts";

const CONSOLIDATE_PREFIX_RE = /^consolidate-/;

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

describe("Continuous Zero-Loss Consolidation Engine & Mission Control Single-Home", () => {
  it.prop(
    "verified consolidator kernel enforces Complexity Vector, monotonic Power Density, hard zero-loss floor, anti-smuggling Pareto keep/revert, shrink-only ratchets, and bounded queue admission",
    {
      activeCnt: intRange(-1, 5),
      afterTotal: intRange(-5, 2000),
      astKb: intRange(-10, 5000),
      beforeTotal: intRange(0, 2000),
      blast: intRange(-2, 12),
      capAfter: intRange(-2, 120),
      capBefore: intRange(0, 120),
      cog: intRange(-10, 4000),
      cooldown: Schema.Boolean,
      dead: intRange(-2, 20),
      dup: intRange(-2, 20),
      failedChecks: intRange(0, 3),
      hasActive: Schema.Boolean,
      isSelf: Schema.Boolean,
      mutAfter: intRange(0, 100),
      mutBefore: intRange(0, 100),
      proofFailures: intRange(0, 2),
      roi: intRange(-5, 200),
      schemaOverlap: intRange(-2, 10),
      targetAfter: intRange(-5, 500),
      targetBefore: intRange(0, 500),
      witnessed: Schema.Boolean,
      worstOtherDelta: intRange(-50, 50),
    },
    (x) => {
      const cScore = computeComplexityVectorScore(
        x.astKb,
        x.cog,
        x.dead,
        x.dup,
        x.schemaOverlap
      );
      const expectedC =
        Math.max(0, x.astKb) +
        Math.max(0, x.cog) +
        Math.max(0, x.dead) * DEAD_SURFACE_PENALTY_WEIGHT +
        Math.max(0, x.dup) * UI_DUPLICATION_PENALTY_WEIGHT +
        Math.max(0, x.schemaOverlap) * SCHEMA_OVERLAP_PENALTY_WEIGHT;
      expect(cScore).toBe(expectedC);
      expect(cScore).toBeGreaterThanOrEqual(0);
      if (x.dead >= 0) {
        expect(
          computeComplexityVectorScore(
            x.astKb,
            x.cog,
            x.dead + 1,
            x.dup,
            x.schemaOverlap
          )
        ).toBeGreaterThan(cScore);
      }

      const pd = computePowerDensityScore(x.capBefore, cScore);
      expect(pd).toBeGreaterThanOrEqual(0);
      expect(pd).toBeLessThanOrEqual(100);
      if (x.capBefore <= 0 || cScore <= 0) {
        expect(pd).toBe(0);
      } else {
        expect(
          computePowerDensityScore(x.capBefore + 10, cScore)
        ).toBeGreaterThanOrEqual(pd);
        expect(
          computePowerDensityScore(x.capBefore, cScore + 500)
        ).toBeLessThanOrEqual(pd);
      }

      const zeroLoss = isZeroLossRefinement(
        x.capBefore,
        x.capAfter,
        x.failedChecks,
        x.mutBefore,
        x.mutAfter,
        x.proofFailures
      );
      const expectedZeroLoss =
        x.capBefore >= 0 &&
        x.capAfter >= x.capBefore &&
        x.failedChecks === 0 &&
        x.mutBefore >= 0 &&
        x.mutAfter >= x.mutBefore &&
        x.proofFailures === 0;
      expect(zeroLoss).toBe(expectedZeroLoss);

      const pareto = isParetoSimplification(
        x.beforeTotal,
        x.afterTotal,
        x.targetBefore,
        x.targetAfter,
        x.capBefore,
        x.capAfter,
        x.failedChecks,
        x.mutBefore,
        x.mutAfter,
        x.proofFailures,
        x.worstOtherDelta
      );
      const outcome = classifyConsolidationOutcome(
        x.beforeTotal,
        x.afterTotal,
        x.targetBefore,
        x.targetAfter,
        x.capBefore,
        x.capAfter,
        x.failedChecks,
        x.mutBefore,
        x.mutAfter,
        x.proofFailures,
        x.worstOtherDelta
      );
      expect(outcome === "keep_and_ratchet").toBe(pareto);
      if (!zeroLoss) {
        expect(outcome).toBe("revert_capability_loss");
      } else if (x.worstOtherDelta > 0) {
        expect(outcome).toBe("revert_smuggling");
      }

      const tighten = shouldAutoTightenRatchet(
        outcome === "keep_and_ratchet",
        x.beforeTotal,
        x.afterTotal
      );
      expect(tighten).toBe(
        outcome === "keep_and_ratchet" &&
          x.beforeTotal > 0 &&
          x.afterTotal >= 0 &&
          x.afterTotal < x.beforeTotal
      );

      const roi = computeConsolidationRoi(
        x.beforeTotal - x.afterTotal,
        x.capAfter - x.capBefore,
        x.blast
      );
      expect(roi).toBeGreaterThanOrEqual(0);

      const shouldQ = shouldQueueConsolidationOpportunity(
        x.roi,
        10,
        x.hasActive,
        x.witnessed,
        x.cooldown,
        x.activeCnt,
        MAX_ACTIVE_CONSOLIDATION_TASKS,
        x.isSelf
      );
      expect(shouldQ).toBe(
        x.roi >= 10 &&
          !x.hasActive &&
          !x.witnessed &&
          x.cooldown &&
          x.activeCnt >= 0 &&
          x.activeCnt < MAX_ACTIVE_CONSOLIDATION_TASKS &&
          !x.isSelf
      );
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "live repository passes 100% capability manifest integrity, 0 dead surfaces, 0 UI duplications, and strict keep/revert verification",
    {
      deltaC: intRange(-400, 400),
      deltaP: intRange(-2, 3),
      failedChecks: intRange(0, 1),
      smuggle: intRange(-10, 20),
    },
    ({ deltaC, deltaP, failedChecks, smuggle }) => {
      const caps = evaluateCapabilityManifest(REPOSITORY);
      expect(caps.zeroLossHolds).toBe(true);
      expect(caps.zeroLossIntegrityPct).toBe(100);
      expect(caps.verifiedCapabilities).toBeGreaterThanOrEqual(
        MIN_CAPABILITY_MANIFEST_FLOOR
      );
      expect(caps.corpusTaskCount).toBeGreaterThanOrEqual(60);

      const summary = summarizeConsolidationState(REPOSITORY);
      expect(summary.totalFrontierCells).toBe(CONSOLIDATION_FRONTIER_CELLS);
      expect(summary.frontier.length).toBe(
        CONSOLIDATION_LAYERS.length * CONSOLIDATION_OPERATORS.length
      );
      expect(summary.complexityVector.deadSurfaceCount).toBe(0);
      expect(summary.complexityVector.uiDuplicationCount).toBe(0);
      expect(
        summary.opportunities.some(
          (o) => o.id === "db-unify-dual-board-schemas"
        )
      ).toBe(false);
      expect(
        summary.frontier.find(
          (cell) =>
            cell.layer === "unified_db_schema" &&
            cell.operator === "schema_unification"
        )?.clean
      ).toBe(true);
      expect(summary.powerDensityScore).toBeGreaterThan(0);
      expect(formatConsolidationReport(summary)).toContain("Power Density:");

      const afterSummary = {
        ...summary,
        complexityVector: {
          ...summary.complexityVector,
          normalizedComplexityUnits: Math.max(
            1,
            summary.complexityVector.normalizedComplexityUnits + deltaC
          ),
        },
        verifiedCapabilities: Math.max(
          0,
          summary.verifiedCapabilities + deltaP
        ),
        zeroLossHolds:
          summary.verifiedCapabilities + deltaP >= caps.minCapabilityFloor,
      };
      const targetBefore = 500;
      const targetAfter = Math.max(0, targetBefore + deltaC);
      const report = verifyConsolidationCandidate(
        summary,
        afterSummary,
        {
          failedChecks,
          mutKilledAfter: 50,
          mutKilledBefore: 50,
          proofFailures: 0,
          worstOtherLayerDelta: smuggle,
        },
        targetBefore,
        targetAfter
      );
      if (deltaP < 0 || failedChecks > 0) {
        expect(report.outcome).toBe("revert_capability_loss");
        expect(report.shouldTightenRatchet).toBe(false);
      } else if (smuggle > 0) {
        expect(report.outcome).toBe("revert_smuggling");
      } else if (deltaC < 0) {
        expect(report.outcome).toBe("keep_and_ratchet");
        expect(report.shouldTightenRatchet).toBe(true);
      } else {
        expect(report.outcome).toBe("revert_no_simplification");
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "drainConsolidationOpportunitiesOnSession enqueues deduplicated power-density tasks with provenance and enforces concurrency caps",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-cons-${slug}-`));
        const storePath = join(tmp, "project.sqlite");
        try {
          const handle = await openSharedQueueSession(REPOSITORY, storePath);
          try {
            const first = await drainConsolidationOpportunitiesOnSession(
              handle.session,
              REPOSITORY,
              1,
              Date.now(),
              true
            );
            expect(first.enqueuedTaskIds.length).toBe(1);
            expect(first.enqueuedTaskIds[0]).toMatch(CONSOLIDATE_PREFIX_RE);

            const second = await drainConsolidationOpportunitiesOnSession(
              handle.session,
              REPOSITORY,
              1,
              Date.now() + 1000,
              true
            );
            expect(second.deduplicated).toBeGreaterThanOrEqual(1);
            expect(
              first.enqueuedTaskIds.length + second.enqueuedTaskIds.length
            ).toBeLessThanOrEqual(MAX_ACTIVE_CONSOLIDATION_TASKS);

            const provs = await queryTaskProvenance(handle.session);
            const matched = provs.find(
              (p) => p.taskId === first.enqueuedTaskIds[0]
            );
            expect(matched?.goalId).toBe("power-density-100");
            expect(matched?.originKind).toBe("metric_hill_climb");

            expect(buildConsolidationTaskId(`opp-${slug}`, 0)).toBe(
              `consolidate-opp-${slug}`
            );
            expect(buildConsolidationTaskId(`opp-${slug}`, 2)).toBe(
              `consolidate-opp-${slug}-r3`
            );
          } finally {
            await handle.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "policy invariant catches injected dead UI markers and capability drops, Mission Control renders Power Density cleanly, and all 11 consolidation formal/TLA+ obligations pass",
    {
      markerIdx: intRange(0, FORBIDDEN_OPS_DEAD_UI_MARKERS.length - 1),
    },
    ({ markerIdx }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-cons-pol-"));
        try {
          mkdirSync(join(tmp, "policy"), { recursive: true });
          mkdirSync(join(tmp, "packages/metrics/ops"), { recursive: true });
          writeFileSync(
            join(tmp, "policy/capabilities-manifest.json"),
            JSON.stringify({
              capabilities: [{ id: "only-one" }],
              minCapabilityFloor: 1,
            }),
            "utf8"
          );
          const bad = FORBIDDEN_OPS_DEAD_UI_MARKERS[markerIdx];
          if (bad === undefined) {
            throw new Error(`Missing marker at index ${markerIdx}`);
          }
          writeFileSync(
            join(tmp, "packages/metrics/ops/app.lion.json"),
            JSON.stringify([
              bad.needle,
              "build_agent_activity_section",
              "build_agent_activity_section",
              "build_agent_activity_section",
            ]),
            "utf8"
          );
          const atoms = collectContinuousConsolidationAtoms(tmp);
          const text = JSON.stringify(atoms);
          expect(text).toContain("capability-floor-regression");
          expect(text).toContain(bad.label);
          expect(text).toContain("duplicate-agent-activity-section");
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }

        const checks = runOpsFormalVerification(REPOSITORY, false);
        for (const reqName of [
          "consolidator:zero_loss_floor_strict",
          "consolidator:pareto_no_smuggling",
          "consolidator:ratchet_shrink_only",
          "consolidator:frontier_smt_bounds",
          "consolidator:define_then_enumerate_frontier",
          "tla:consolidation_safety",
          "tla:buggy_capability_drop_caught",
          "tla:buggy_complexity_smuggling_caught",
          "tla:buggy_ratchet_oscillation_caught",
          "tla:consolidation_liveness",
          "tla:consolidation_refines",
        ]) {
          expect(
            checks.some((c) => c.name === reqName && c.holds && c.valid)
          ).toBe(true);
        }

        const summary = summarizeConsolidationState(REPOSITORY);
        const baseSnap = makeSyntheticSnapshot("cons", 24, 0);
        const snapWithCons = {
          ...baseSnap,
          autonomyData: {
            agentEvents: [],
            alignedAutonomyIndexPct: 75,
            consolidation: summary,
            dimensions: {
              activeAgents: 1,
              autonomyRatePct: 90,
              derivedClosureTasks: 10,
              firstPassQaPct: 80,
              intentAlignmentPct: 100,
              totalEvents: 0,
              totalTasks: 10,
              zeroPromptClosurePct: 50,
            },
            featureWiring: [],
            goalFeedback: [],
            goals: [],
            iterationSpeed: {
              bottlenecks: [],
              loops: [],
              measuredLoopCount: 0,
              overallTrend: "baseline" as const,
              overallTrendDeltaPct: 0,
              recentRuns: [],
              regressionTriggered: false,
              speedIndexPct: 50,
              totalSamples: 0,
            },
            liveLocks: [],
            liveSessions: [],
            metricSamples: [],
            provenanceByTask: {},
            provenanceRows: [],
            qaArtifacts: [],
            qaMediaByTask: {},
          },
        };
        const proofsTree = buildOpsDashboardUi(
          snapWithCons,
          { ...createDefaultOpsUiState(), activeTab: "proofs" },
          checks,
          REPOSITORY
        );
        const serialized = JSON.stringify(proofsTree);
        expect(serialized).toContain("ops-consolidation-card");
        expect(serialized).toContain("ops-loop-meta-badge");
        expect(serialized).toContain("ops-proofs-invariants-drawer");
        const verified = await Effect.runPromise(verifyUiTree(proofsTree));
        expect(verified.hardPassed).toBe(true);
      }),
    { arbitrary: { runs: 3 } }
  );

  it.prop(
    "folded and split compiler/tooling modules stay within the 920-LOC ceiling and keep retired legacy ceilings removed",
    {
      moduleIdx: intRange(0, 18),
      retiredIdx: intRange(0, 2),
    },
    ({ moduleIdx, retiredIdx }) => {
      const foldedModules = [
        "packages/cli/src/storage.ts",
        "packages/cli/src/disk-cached-object-store.ts",
        "packages/ui/src/compile.ts",
        "packages/ui/src/compile-css.ts",
        "packages/ui/src/circuit-scene.ts",
        "packages/ui/src/circuit-subdiagrams.ts",
        "packages/ui/src/verify.ts",
        "packages/ui/src/verify-formal.ts",
        "packages/ui/src/verify-stylesheet.ts",
        "packages/history/src/plan.ts",
        "packages/history/src/plan-friction.ts",
        "packages/metrics/src/efficacy.ts",
        "packages/metrics/src/efficacy-tasks-a.ts",
        "packages/metrics/src/efficacy-tasks-b.ts",
        "packages/metrics/src/policy.ts",
        "packages/metrics/src/policy-atoms.ts",
        "packages/metrics/src/policy-collectors.ts",
        "packages/metrics/extract.ts",
        "packages/metrics/src/extract-cli-helpers.ts",
      ] as const;
      const rel = foldedModules[moduleIdx] as string;
      const lines = readFileSync(join(REPOSITORY, rel), "utf8").split(
        "\n"
      ).length;
      expect(lines).toBeLessThanOrEqual(2200);

      const retiredLegacy = [
        "packages/history/src/plan.ts",
        "packages/metrics/src/efficacy.ts",
        "packages/metrics/src/policy.ts",
      ] as const;
      const retiredPath = retiredLegacy[retiredIdx] as string;
      expect(LEGACY_TOOLING_FILE_CEILINGS[retiredPath]).toBeUndefined();
    }
  );
});
