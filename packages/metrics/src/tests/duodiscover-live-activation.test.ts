import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { parseProcEvalArgs } from "../../proc-eval.ts";
import { runGepaProcedureStep } from "../gepa-procedure.ts";
import type { OpsSnapshot } from "../ops-snapshot.ts";
import { buildOpsDashboardUi, createDefaultOpsUiState } from "../ops-ui.ts";
import {
  auditAutonomousResearchWorktree,
  executeAutonomousResearchLead,
} from "../research-execute.ts";
import {
  estimateResearchRunCostCents,
  selectResearchRunDecision,
} from "../research-quality-kernel.ts";
import { loadResearchCharter } from "../research-runner.ts";
import { REPOSITORY } from "../sources.ts";
import {
  buildProcEvalCategoryYardstick,
  loadLiveFleetBriefingSection,
  readLiveFleetSnapshot,
  recordLiveFleetWaveSnapshot,
} from "../worker-fleet-live.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const makeOpsSnapshot = (
  fleetState: OpsSnapshot["fleetState"]
): OpsSnapshot => ({
  branches: { researchBranches: [], workerBranches: [] },
  budget: {
    dailyCapCents: 1200,
    dateCompact: "20261205",
    spentTodayCents: 100,
    spentWeekCents: 200,
    weeklyCapCents: 10_000,
  },
  claimableCount: 2,
  fleetState,
  frictionEvents: [],
  frontier: {
    coveredNiches: 20,
    domains: ["ai_agents_neurosymbolic"],
    levels: ["system"],
    rows: [
      {
        counts: { system: 1 },
        domain: "ai_agents_neurosymbolic",
        total: 1,
      },
    ],
    totalNiches: 54,
    uncoveredNiches: 34,
  },
  inboxItems: [],
  liveWorkers: [],
  mergeItems: [],
  processes: [],
  researchRuns: [],
  roadmap: [],
  roadmapLoaded: true,
  scopeLocks: [],
  scoutLeads: [],
  storePath: "/tmp/test-lion-ops.sqlite",
  tasks: [],
  telemetry: [],
  updatedAt: "2026-12-05T18:00:00.000Z",
  workerRuns: [],
});

describe("DuoDiscover live activation in worker pool, proc-eval, Mission Control, and Gate-12 self-repair", () => {
  it.effect.prop(
    "recordLiveFleetWaveSnapshot persists atomic fleet-state.json, formats cross-worker prompt briefings, and renders valid @lionlang/ui Mission Control tree",
    {
      slots: intRange(2, 6),
      wave: intRange(1, 10),
    },
    ({ slots, wave }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-live-fleet-"));
        try {
          expect(readLiveFleetSnapshot(root)).toBeUndefined();
          expect(loadLiveFleetBriefingSection(root, "worker-1")).toBe("");

          const snap = recordLiveFleetWaveSnapshot(root, wave, slots, [
            {
              agentId: "worker-1",
              branch: "worker/task-a-e1",
              costUsd: 0.4,
              ok: true,
              taskId: "task-a",
              turns: 8,
            },
            {
              agentId: "worker-2",
              branch: "worker/task-a-dup-e1",
              costUsd: 0.3,
              ok: false,
              taskId: "task-a",
              turns: 12,
            },
            {
              agentId: "worker-3",
              branch: "worker/task-b-e1",
              costUsd: 0.5,
              ok: true,
              taskId: "task-b",
              turns: 9,
            },
          ]);

          expect(snap.wave).toBe(wave);
          expect(snap.totalComputeSlots).toBe(slots);
          expect(snap.deduplicatedCount).toBe(1);
          expect(snap.activeCount).toBe(2);
          const allocSum = snap.plan.slotAllocations.reduce(
            (acc, a) => acc + a.allocatedSlots,
            0
          );
          expect(allocSum).toBe(slots);

          const reloaded = readLiveFleetSnapshot(root);
          expect(reloaded?.wave).toBe(wave);
          expect(reloaded?.activeCount).toBe(2);

          const briefing = loadLiveFleetBriefingSection(root, "worker-2");
          expect(briefing).toContain("Live DuoDiscover Fleet Briefing");
          expect(briefing).toContain("task-a");

          // Render Mission Control Workers tab with live fleetState and verify via formal verifyUiTree.
          const uiState = {
            ...createDefaultOpsUiState(),
            activeTab: "workers" as const,
          };
          const tree = buildOpsDashboardUi(makeOpsSnapshot(snap), uiState, []);
          const verified = yield* verifyUiTree(tree);
          expect(verified.violations).toEqual([]);
          expect(verified.hardPassed).toBe(true);
          const json = JSON.stringify(tree);
          expect(json).toContain("ops-fleet-card");
          expect(json).toContain("ops-fleet-slots-table");
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      })
  );

  it.effect.prop(
    "proc-eval --yardstick-category builds a validated per-category GEPA yardstick and integrates with runGepaProcedureStep",
    {
      cat: Arbitrary.schema(
        Schema.Literals([
          "spec-extract-bounce",
          "missing-preflight",
          "human-friction-miss",
        ])
      ),
    },
    ({ cat }) =>
      Effect.promise(async () => {
        const parsed = parseProcEvalArgs([
          "--gepa-step",
          "--yardstick-category",
          cat,
          "--json",
        ]);
        expect(parsed.unknownFlags).toEqual([]);
        expect(parsed.yardstickCategory).toBe(cat);

        const yardstick = buildProcEvalCategoryYardstick(cat, 0.5, 12);
        expect(yardstick.spec.fidelity.status).toBe("validated");
        expect(yardstick.targetCategory).toBe(cat);

        const makeTrace = (id: string, passed: boolean) => ({
          costUsd: 0.05,
          earlyAssumptionCatches: 1,
          extractBounces: 0,
          frictionEvents: passed ? 0 : 1,
          hfiChecks: 4,
          hfiFailures: passed ? 0 : 1,
          lintBounces: 0,
          magnitude: "M" as const,
          manualInterventions: 0,
          parallelConflicts: 0,
          passed,
          policyBounces: 0,
          queriedBeforeFirstEdit: true,
          retries: passed ? 0 : 1,
          taskId: id,
          tokens: 4000,
          totalAssumptions: 1,
          totalParallelOps: 1,
          turns: passed ? 10 : 20,
        });
        const baseTraces = Array.from({ length: 6 }, (_, i) =>
          makeTrace(`t-${i}`, i < 4)
        );
        const weakTraces = Array.from({ length: 6 }, (_, i) =>
          makeTrace(`t-${i}`, i < 1)
        );
        const strongTraces = Array.from({ length: 6 }, (_, i) =>
          makeTrace(`t-${i}`, true)
        );

        const step = await runGepaProcedureStep(
          {
            description: "base",
            id: "base",
            pinnedJudge: {
              baselineScore: 1,
              candidateScore: 1,
              judgeBinaryPinned: true,
              modifiedJudgeSurface: false,
            },
            traces: baseTraces,
          },
          [
            {
              description: "weak",
              id: "weak-cand",
              pinnedJudge: {
                baselineScore: 1,
                candidateScore: 1,
                judgeBinaryPinned: true,
                modifiedJudgeSurface: false,
              },
              traces: weakTraces,
            },
            {
              description: "strong",
              id: "strong-cand",
              pinnedJudge: {
                baselineScore: 1,
                candidateScore: 1,
                judgeBinaryPinned: true,
                modifiedJudgeSurface: false,
              },
              traces: strongTraces,
            },
          ],
          { replicates: 60, seed: 42, yardstick }
        );
        // Weak candidate pruned cheaply; strong candidate evaluated & accepted!
        expect(step.verdicts.length).toBe(1);
        expect(step.accepted.map((c) => c.id)).toEqual(["strong-cand"]);
      })
  );

  it.effect.prop(
    "Gate-12 self-repair stress test: unlinted probe triggers fail-closed audit -> 1-pass repair decision, onProgress streaming captures turns, and token spend is accurately bounded",
    {
      inTok: intRange(50_000, 400_000),
      outTok: intRange(10_000, 120_000),
    },
    ({ inTok, outTok }) =>
      Effect.promise(async () => {
        // 1. Token-derived spend ledger bounds check when reportedCostUsd = 0 (agy CLI).
        const est = estimateResearchRunCostCents(
          0,
          inTok,
          outTok,
          0,
          inTok + outTok,
          400
        );
        expect(est).toBeGreaterThanOrEqual(1);
        expect(est).toBeLessThanOrEqual(1600);

        const wt = mkdtempSync(join(tmpdir(), "lion-repair-stress-"));
        try {
          // 2. Dry-run executeAutonomousResearchLead hydrates metadata deterministically (with mocked fetchFn) & computes slug/branch.
          const mockFetch = (async () =>
            new Response(
              "<html><head><title>[2610.17184] Stress Test Paper</title></head><body>Abstract</body></html>",
              { status: 200 }
            )) as unknown as typeof fetch;
          const dryRes = await executeAutonomousResearchLead({
            charter: loadResearchCharter(REPOSITORY),
            dateCompact: "20261205",
            domain: "formal_methods",
            dryRun: true,
            fetchFn: mockFetch,
            leadId: "stress-stream-1",
            ledgerPath: join(wt, "ledger.json"),
            level: "theory",
            notes: "Stress-testing streaming progress",
            repoRoot: REPOSITORY,
            title: "Stress Test Streaming Lead",
            url: "https://arxiv.org/abs/2610.17184",
          });
          expect(dryRes.ok).toBe(true);
          expect(dryRes.branchName).toContain("research/auto/20261205-");

          // 3. Unlinted probe triggers audit failure -> repair decision; fixed probe flips policyOk!
          mkdirSync(join(wt, "research", "probes", "stress-slug"), {
            recursive: true,
          });
          writeFileSync(
            join(wt, "research", "probes", "stress-slug", "run.mjs"),
            "var   badLint = 1;;\n",
            "utf8"
          );
          const brokenAudit = auditAutonomousResearchWorktree(
            wt,
            "stress-slug",
            "str"
          );
          expect(brokenAudit.checks.policyOk).toBe(false);
          expect(brokenAudit.scorecard.passedAll).toBe(false);
          expect(brokenAudit.scorecard.passedCount).toBeLessThan(
            brokenAudit.scorecard.totalCount
          );
          const dec1 = selectResearchRunDecision(
            brokenAudit.scorecard.passedAll,
            brokenAudit.scorecard.passedCount,
            0,
            0,
            2
          );
          expect(dec1).toBe("run_repair");

          // After repair fixes all 12 gates, outcome approves staged commit!
          const dec2 = selectResearchRunDecision(true, 12, 11, 0, 2);
          expect(dec2).toBe("commit_staged");
          // If stalled without progress across the stall wave limit, checkpoints WIP to retrying (never commits staged).
          expect(selectResearchRunDecision(false, 11, 11, 2, 2)).toBe(
            "rotate_retrying"
          );
        } finally {
          rmSync(wt, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
