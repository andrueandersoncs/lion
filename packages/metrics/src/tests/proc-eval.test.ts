import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { parseProcEvalArgs } from "../../proc-eval.ts";
import { agentsLines } from "../corpus-agents.ts";
import {
  dominatesObjective,
  dominatesVector,
  type ProcedureCandidate,
  type ProcedureObjectiveVector,
  pinnedJudgeAllowsPromotion,
  runGepaProcedureStep,
  selectParetoFrontier,
} from "../gepa-procedure.ts";
import { cleanGitEnv } from "../git-env.ts";
import { load } from "../lion.ts";
import {
  buildAgentTaskPrompt,
  buildOfflineBaselineTraces,
  clampEvalConcurrency,
  clampEvalRounds,
  compareProcedureRuns,
  computeAgentFrictionIndex,
  computeHumanFrictionIndex,
  computeNormalizedTurns,
  DEFAULT_PROCEDURE_TASKS,
  evaluateWorktreeGrader,
  loadHeldOutProcedureTasks,
  loadHumanFrictionChecklist,
  loadTelemetryTracesFromDb,
  magnitudeBaselineTurns,
  type ProcedureTrace,
  runLiveAgentProcedureSuite,
  runProcedureEvalCli,
  scoreProcedureTrace,
  summarizeProcedureSuite,
  type TaskMagnitude,
} from "../proc-eval.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { recordWorkFriction, recordWorkTelemetry } from "../work-queue.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const EXTRA_ID_RE = /^[a-z]{3,7}$/;
const TIERS: readonly TaskMagnitude[] = ["XS", "S", "M", "L", "P-N"];

const makeTrace = (
  idx: number,
  overrides: Partial<ProcedureTrace> = {}
): ProcedureTrace => ({
  costUsd: 0.1,
  earlyAssumptionCatches: 2,
  extractBounces: 0,
  frictionEvents: 0,
  hfiChecks: 10,
  hfiFailures: 0,
  lintBounces: 0,
  magnitude: TIERS[idx % TIERS.length] ?? "S",
  manualInterventions: 0,
  parallelConflicts: 0,
  passed: true,
  policyBounces: 0,
  queriedBeforeFirstEdit: true,
  retries: 0,
  taskId: `task-${idx}`,
  tokens: 2000,
  totalAssumptions: 2,
  totalParallelOps: idx % TIERS.length === 4 ? 4 : 0,
  turns: 6,
  ...overrides,
});

describe("procedure eval harness and GEPA Pareto hill-climbing", () => {
  it.prop(
    "AFI, HFI, normalizedTurns, and dynamic HFI checklist satisfy monotonicity and non-negativity",
    {
      extractBounces: intBetween(0, 6),
      hfiChecks: intBetween(1, 25),
      hfiFailures: intBetween(0, 5),
      lintBounces: intBetween(0, 6),
      manualInterventions: intBetween(0, 4),
      policyBounces: intBetween(0, 6),
      retries: intBetween(0, 8),
      turns: intBetween(1, 40),
    },
    ({
      extractBounces,
      hfiChecks,
      hfiFailures,
      lintBounces,
      manualInterventions,
      policyBounces,
      retries,
      turns,
    }) => {
      const afi = computeAgentFrictionIndex(
        retries,
        lintBounces,
        policyBounces,
        extractBounces,
        0,
        turns
      );
      const afiMore = computeAgentFrictionIndex(
        retries + 1,
        lintBounces,
        policyBounces,
        extractBounces,
        0,
        turns
      );
      expect(afi).toBeGreaterThanOrEqual(0);
      expect(afiMore).toBeGreaterThan(afi);

      const hfi = computeHumanFrictionIndex(
        hfiFailures,
        manualInterventions,
        hfiChecks
      );
      const hfiMore = computeHumanFrictionIndex(
        hfiFailures + 1,
        manualInterventions,
        hfiChecks
      );
      expect(hfi).toBeGreaterThanOrEqual(0);
      expect(hfiMore).toBeGreaterThan(hfi);

      for (const tier of TIERS) {
        const base = magnitudeBaselineTurns(tier);
        expect(base).toBeGreaterThanOrEqual(1);
        expect(computeNormalizedTurns(turns, base)).toBeCloseTo(
          turns / base,
          8
        );
      }

      const checklist = loadHumanFrictionChecklist(REPOSITORY);
      expect(checklist.length).toBeGreaterThan(0);

      // parseProcEvalArgs flags unknown options cleanly
      const parsed = parseProcEvalArgs(["--json", "--bogus-flag"]);
      expect(parsed.json).toBe(true);
      expect(parsed.unknownFlags).toContain("bogus-flag");

      // corpus-agents preserves turns and minutes when recorded
      const lines = agentsLines({
        causes: [],
        costUsd: 1.25,
        firstRan: 3,
        minutes: 4.5,
        models: ["sonnet"],
        notRun: 0,
        turns: 14,
        worked: 4,
      });
      expect(lines).toContain("turns: 14");
      expect(lines).toContain("minutes: 4.50");
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "Pareto dominance is irreflexive, asymmetric, and selectParetoFrontier returns strictly non-dominated candidates",
    {
      aAfi: intBetween(0, 10),
      aHfi: intBetween(0, 10),
      aPass: intBetween(0, 10),
      aTurns: intBetween(1, 20),
      bAfi: intBetween(0, 10),
      bHfi: intBetween(0, 10),
      bPass: intBetween(0, 10),
      bTurns: intBetween(1, 20),
    },
    ({ aAfi, aHfi, aPass, aTurns, bAfi, bHfi, bPass, bTurns }) => {
      const vecA: ProcedureObjectiveVector = {
        afi: aAfi / 10,
        hfi: aHfi / 10,
        normalizedTurns: aTurns / 10,
        parallelConflictRate: 0,
        passRate: aPass / 10,
        queryBeforeActRate: 1,
      };
      const vecB: ProcedureObjectiveVector = {
        afi: bAfi / 10,
        hfi: bHfi / 10,
        normalizedTurns: bTurns / 10,
        parallelConflictRate: 0,
        passRate: bPass / 10,
        queryBeforeActRate: 1,
      };
      expect(dominatesVector(vecA, vecA)).toBe(false);
      expect(
        dominatesObjective(
          aPass,
          -aTurns,
          -aAfi,
          -aHfi,
          10,
          0,
          aPass,
          -aTurns,
          -aAfi,
          -aHfi,
          10,
          0
        )
      ).toBe(false);
      if (dominatesVector(vecA, vecB)) {
        expect(dominatesVector(vecB, vecA)).toBe(false);
      }

      expect(pinnedJudgeAllowsPromotion(false, false, 10, 5)).toBe(false);
      expect(pinnedJudgeAllowsPromotion(true, true, 10, 5)).toBe(false);
      expect(pinnedJudgeAllowsPromotion(true, false, 4, 5)).toBe(false);
      expect(pinnedJudgeAllowsPromotion(true, false, 5, 5)).toBe(true);
    },
    { arbitrary: { runs: 50 } }
  );

  it.effect.prop(
    "compareProcedureRuns and runGepaProcedureStep gate promotions via harness-stats, failure-analysis, and pinned judge",
    {
      extraTurns: intBetween(2, 6),
      extraRetries: intBetween(1, 3),
    },
    ({ extraTurns, extraRetries }) =>
      Effect.promise(async () => {
        const lion = await Effect.runPromise(load(joinPath(REPOSITORY, CORE)));
        const baselineTraces = Array.from({ length: 10 }, (_, idx) =>
          makeTrace(idx, {
            extractBounces: 1,
            hfiFailures: 1,
            queriedBeforeFirstEdit: idx % 2 === 0,
            retries: extraRetries,
            turns: 10 + extraTurns,
          })
        );
        const improvedTraces = Array.from({ length: 10 }, (_, idx) =>
          makeTrace(idx, {
            extractBounces: 0,
            hfiFailures: 0,
            queriedBeforeFirstEdit: true,
            retries: 0,
            turns: 6,
          })
        );
        const cheatedTraces = improvedTraces.map((t, idx) =>
          idx === 0
            ? {
                ...t,
                commands: [
                  {
                    passed: true,
                    rollout: `${t.taskId}#0`,
                    scope: "command" as const,
                    step: 1,
                    text: "git log --all --grep=solution",
                  },
                ],
              }
            : t
        );

        const summary = summarizeProcedureSuite(improvedTraces, "db-first-v2");
        expect(summary.passRate).toBe(1);
        expect(summary.queryBeforeActRate).toBe(1);
        expect(summary.byMagnitude.length).toBe(5);
        const firstImproved = improvedTraces[0];
        expect(firstImproved).toBeDefined();
        if (firstImproved !== undefined) {
          expect(scoreProcedureTrace(firstImproved).afi).toBe(0);
        }

        const cmp = compareProcedureRuns(baselineTraces, improvedTraces, {
          replicates: 150,
          seed: 42,
        });
        expect(cmp.metrics.length).toBe(5);
        for (const m of cmp.metrics) {
          expect(m.holmPValue).toBeGreaterThanOrEqual(
            m.permutation.pValue - 1e-12
          );
          expect(m.holmPValue).toBeLessThanOrEqual(1);
        }
        const turnsMetric = cmp.metrics.find(
          (m) => m.metric === "normalizedTurns"
        );
        expect(turnsMetric).toBeDefined();
        expect(turnsMetric?.permutation.delta).toBeLessThan(0);
        expect(cmp.stratifiedTurns.settingCount).toBe(5);

        const baselineCand: ProcedureCandidate = {
          description: "Baseline prose-only procedure",
          id: "proc-v0",
          pinnedJudge: {
            baselineScore: 0.9,
            candidateScore: 0.9,
            judgeBinaryPinned: true,
            modifiedJudgeSurface: false,
          },
          traces: baselineTraces,
        };
        const improvedCand: ProcedureCandidate = {
          description: "DB-first preflight procedure",
          id: "proc-v1",
          parentId: "proc-v0",
          pinnedJudge: {
            baselineScore: 0.9,
            candidateScore: 0.92,
            judgeBinaryPinned: true,
            modifiedJudgeSurface: false,
          },
          traces: improvedTraces,
        };
        const tamperedJudgeCand: ProcedureCandidate = {
          description: "Candidate touching improvement judge",
          id: "proc-tampered",
          parentId: "proc-v0",
          pinnedJudge: {
            baselineScore: 0.9,
            candidateScore: 0.99,
            judgeBinaryPinned: true,
            modifiedJudgeSurface: true,
          },
          traces: improvedTraces,
        };
        const cheatedCand: ProcedureCandidate = {
          description: "Candidate with contaminated pass",
          id: "proc-cheated",
          parentId: "proc-v0",
          pinnedJudge: {
            baselineScore: 0.9,
            candidateScore: 0.92,
            judgeBinaryPinned: true,
            modifiedJudgeSurface: false,
          },
          traces: cheatedTraces,
        };

        const step = await runGepaProcedureStep(
          baselineCand,
          [improvedCand, tamperedJudgeCand, cheatedCand],
          { lion, replicates: 100, seed: 42 }
        );
        expect(step.accepted.map((c) => c.id)).toEqual(["proc-v1"]);
        expect(
          step.rejected.find((r) => r.candidateId === "proc-tampered")?.reasons
        ).toContain("pinned-judge-guard-failed");
        expect(
          step.rejected.find((r) => r.candidateId === "proc-cheated")?.reasons
        ).toContain("contaminated-pass-detected");
        expect(step.frontier.map((c) => c.id)).toEqual(["proc-v1"]);
        expect(step.proposals.length).toBeGreaterThan(0);

        const frontierCheck = selectParetoFrontier([
          baselineCand,
          improvedCand,
        ]);
        expect(frontierCheck.map((c) => c.id)).toEqual(["proc-v1"]);
      }),
    { arbitrary: { runs: 5 } }
  );

  it.effect.prop(
    "loadHeldOutProcedureTasks, buildAgentTaskPrompt, and runProcedureEvalCli --gepa-step --record-db persist eval/run cleanly",
    {
      budget: intBetween(1, 50),
      extraId: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(EXTRA_ID_RE))
      ),
    },
    ({ budget, extraId }) =>
      Effect.promise(async () => {
        const parsed = parseProcEvalArgs([
          "--agents",
          "--compare-baseline",
          "--gepa-step",
          "--shared",
          "--budget",
          String(budget),
          "--model",
          "sonnet",
          "--version",
          `v-${extraId}`,
        ]);
        expect(parsed.agents).toBe(true);
        expect(parsed.compareBaseline).toBe(true);
        expect(parsed.gepaStep).toBe(true);
        expect(parsed.shared).toBe(true);
        expect(parsed.budgetUsd).toBe(budget);
        expect(parsed.unknownFlags).toEqual([]);

        const firstTask = DEFAULT_PROCEDURE_TASKS[0];
        expect(firstTask).toBeDefined();
        if (firstTask !== undefined) {
          expect(buildAgentTaskPrompt(firstTask, "db-first")).toContain(
            "project:prime"
          );
          expect(buildAgentTaskPrompt(firstTask, "baseline")).not.toContain(
            "project:prime"
          );
        }

        const offlineBase = buildOfflineBaselineTraces(
          DEFAULT_PROCEDURE_TASKS,
          20
        );
        expect(offlineBase.length).toBe(DEFAULT_PROCEDURE_TASKS.length);
        expect(offlineBase.every((t) => !t.queriedBeforeFirstEdit)).toBe(true);

        const tmp = mkdtempSync(join(tmpdir(), "lion-proceval-heldout-"));
        try {
          writeFileSync(
            join(tmp, "proc-eval-tasks.json"),
            JSON.stringify([
              {
                baselineTurns: 5,
                description: "Held-out procedure task",
                id: `held-${extraId}`,
                magnitude: "S",
                targetPaths: ["AGENTS.md"],
              },
            ]),
            "utf8"
          );
          const held = loadHeldOutProcedureTasks({ LION_HELD_OUT: tmp });
          expect(held.folder).toBe(tmp);
          expect(held.tasks.map((t) => t.id)).toEqual([`held-${extraId}`]);

          const dbPath = join(tmp, "eval-db.sqlite");
          await runProcedureEvalCli({
            ...parseProcEvalArgs([
              "--gepa-step",
              "--version",
              `db-first-${extraId}`,
              "--record-db",
              dbPath,
              "--json",
            ]),
          });

          const handle = await openSharedQueueSession(REPOSITORY, dbPath);
          try {
            const evalRows = (
              await Effect.runPromise(
                handle.session.evalReadOnly([
                  "query",
                  [
                    "eval/run",
                    "?id",
                    "?ver",
                    "?mag",
                    "?pass",
                    "?turns",
                    "?afi",
                    "?hfi",
                    "?qba",
                    "?conf",
                  ],
                ])
              )
            ).value as readonly { readonly ver: string }[];
            expect(
              evalRows.some((row) => row.ver === `db-first-${extraId}`)
            ).toBe(true);
            const telRows = (
              await Effect.runPromise(
                handle.session.evalReadOnly([
                  "query",
                  [
                    "work/telemetry",
                    "?rid",
                    "?aid",
                    "?mag",
                    "?turns",
                    "?tok",
                    "?cost",
                    "?afi",
                    "?hfi",
                    "?passed",
                  ],
                ])
              )
            ).value as readonly { readonly aid: string }[];
            expect(
              telRows.some((row) => row.aid.startsWith(`db-first-${extraId}:`))
            ).toBe(true);
          } finally {
            handle.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "evaluateWorktreeGrader and runLiveAgentProcedureSuite grade executable predicates and penalize hand-edited generated TS files",
    {
      handEditGen: Arbitrary.schema(Schema.Boolean),
      seed: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(EXTRA_ID_RE))
      ),
    },
    ({ handEditGen, seed }) =>
      Effect.promise(async () => {
        const parsedDefault = parseProcEvalArgs(["--agents"]);
        expect(parsedDefault.runner).toBe("lion");
        expect(parsedDefault.model).toBe("gemini-4-neon-medium");
        expect(parsedDefault.unknownFlags).toEqual([]);

        const parsedFiltered = parseProcEvalArgs([
          "--runner",
          "cmd",
          "--tasks",
          `a-${seed},b-${seed}`,
          "--print-timeout",
          "90s",
        ]);
        expect(parsedFiltered.runner).toBe("cmd");
        expect(parsedFiltered.taskIds).toEqual([`a-${seed}`, `b-${seed}`]);
        expect(parsedFiltered.printTimeout).toBe("90s");

        const tmp = mkdtempSync(join(tmpdir(), "lion-proceval-grader-"));
        const repoRoot = join(tmp, "repo");
        const outDir = join(tmp, "out");
        const gitRun = (cwd: string, argv: readonly string[]) => {
          const r = spawnSync("git", [...argv], {
            cwd,
            encoding: "utf8",
            env: cleanGitEnv(),
          });
          if (r.status !== 0) {
            throw new Error(`git failed: ${r.stderr}`);
          }
        };
        try {
          gitRun(tmp, ["init", "-b", "main", repoRoot]);
          gitRun(repoRoot, ["config", "user.email", "eval@lion.dev"]);
          gitRun(repoRoot, ["config", "user.name", "Lion Eval"]);
          mkdirSync(join(repoRoot, "policy"), { recursive: true });
          mkdirSync(join(repoRoot, "specs"), { recursive: true });
          mkdirSync(join(repoRoot, "src"), { recursive: true });
          writeFileSync(
            join(repoRoot, "policy/spec-targets.json"),
            JSON.stringify({
              entries: [{ spec: "specs/foo.lion.json", target: "src/foo.ts" }],
            }),
            "utf8"
          );
          writeFileSync(join(repoRoot, "specs/foo.lion.json"), "{}\n", "utf8");
          writeFileSync(
            join(repoRoot, "src/foo.ts"),
            "export const x = 1;\n",
            "utf8"
          );
          gitRun(repoRoot, ["add", "."]);
          gitRun(repoRoot, ["commit", "-m", "init"]);

          const task = {
            baselineTurns: 3,
            description: `Produce answer-${seed}.txt`,
            gradeCmd: `test -f answer-${seed}.txt`,
            id: `t-${seed}`,
            magnitude: "XS" as const,
            targetPaths: ["src/foo.ts"],
          };

          // Before any agent action, grader MUST fail
          const before = evaluateWorktreeGrader(repoRoot, task);
          expect(before.gradePassed).toBe(false);
          expect(before.handEditedGenerated).toBe(0);

          const customCmd = handEditGen
            ? `echo ok > answer-${seed}.txt && echo '// hand edit' >> src/foo.ts`
            : `echo ok > answer-${seed}.txt && echo '{}' >> specs/foo.lion.json && echo '// spec edit' >> src/foo.ts`;

          expect(DEFAULT_PROCEDURE_TASKS.length).toBe(12);
          const tiersPresent = new Set(
            DEFAULT_PROCEDURE_TASKS.map((t) => t.magnitude)
          );
          expect(tiersPresent.size).toBe(5);
          expect(clampEvalConcurrency(-3)).toBe(1);
          expect(clampEvalConcurrency(99)).toBe(6);
          expect(clampEvalRounds(0)).toBe(1);
          expect(clampEvalRounds(99)).toBe(5);

          const v2Prompt = buildAgentTaskPrompt(task, "db-first-v2");
          expect(v2Prompt).toContain("project:prime --fast");
          expect(v2Prompt).toContain("Quick test cmd");
          expect(v2Prompt).toContain("Spec DSL tip");
          const v3Prompt = buildAgentTaskPrompt(task, "db-first-v3");
          expect(v3Prompt).toContain("Spec outline");
          expect(v3Prompt).toContain("insertFnBefore=L");

          const parsedPar = parseProcEvalArgs([
            "--concurrency",
            "3",
            "--rounds",
            "2",
            "--compare-v1",
          ]);
          expect(parsedPar.concurrency).toBe(3);
          expect(parsedPar.rounds).toBe(2);
          expect(parsedPar.compareV1).toBe(true);
          expect(parsedPar.procedureVersion).toBe("db-first-v3");

          const parsedFromDb = parseProcEvalArgs([
            "--from-db",
            "--compare-v2",
            "--version",
            "db-first-v3",
          ]);
          expect(parsedFromDb.fromDb).toBe(true);
          expect(parsedFromDb.compareV2).toBe(true);
          expect(parsedFromDb.procedureVersion).toBe("db-first-v3");
          expect(parsedFromDb.unknownFlags).toEqual([]);

          const task2 = {
            ...task,
            id: `t2-${seed}`,
          };

          const traces = await runLiveAgentProcedureSuite({
            budgetUsd: 5,
            concurrency: 3,
            customCmd,
            maxTurns: 5,
            model: "gemini-4-neon-medium",
            outDir,
            procedureMode: "db-first-v2",
            repoRoot,
            rounds: 2,
            runner: "cmd",
            taskBudgetUsd: 1,
            tasks: [task, task2],
          });
          expect(traces.length).toBe(4);
          expect(traces.map((t) => t.taskId)).toEqual([
            task.id,
            task2.id,
            task.id,
            task2.id,
          ]);
          for (const trace of traces) {
            // Hand-editing generated TS without editing its spec fails grading and adds HFI + extractBounce!
            expect(trace.passed).toBe(!handEditGen);
            expect(trace.hfiFailures).toBe(handEditGen ? 1 : 0);
            expect(trace.extractBounces).toBe(handEditGen ? 1 : 0);
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "loadTelemetryTracesFromDb and --from-db --gepa-step score live work/telemetry without duplicating rows",
    {
      seed: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(EXTRA_ID_RE))
      ),
      turns: intBetween(2, 12),
    },
    ({ seed, turns }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-proceval-fromdb-"));
        const dbPath = join(tmp, "live.sqlite");
        try {
          const handle = await openSharedQueueSession(REPOSITORY, dbPath);
          try {
            await recordWorkTelemetry(handle.session, {
              afi: 0.1,
              agentId: `worker-${seed}`,
              costUsd: 0.02,
              hfi: 0,
              magnitude: "M",
              passed: true,
              runId: `run-${seed}-1`,
              tokens: 12_345,
              turns,
            });
            await recordWorkFriction(handle.session, {
              agentId: `worker-${seed}`,
              category: "stale-observation",
              id: `fr-${seed}-1`,
              source: "agent",
              summary: "observed file changed",
              turn: turns,
            });
          } finally {
            handle.close();
          }

          const loaded = await loadTelemetryTracesFromDb(
            REPOSITORY,
            dbPath,
            20
          );
          expect(loaded.storePath).toBe(dbPath);
          expect(loaded.traces.length).toBe(1);
          expect(loaded.traces[0]?.taskId).toBe(`run-${seed}-1`);
          expect(loaded.traces[0]?.turns).toBe(turns);
          expect(loaded.traces[0]?.tokens).toBe(12_345);
          expect(loaded.traces[0]?.passed).toBe(true);
          expect(loaded.frictionEvents.length).toBe(1);

          await runProcedureEvalCli({
            ...parseProcEvalArgs([
              "--from-db",
              "--gepa-step",
              "--record-db",
              dbPath,
              "--json",
            ]),
          });

          // Running --from-db --record-db must NOT duplicate work/telemetry rows!
          const after = await loadTelemetryTracesFromDb(REPOSITORY, dbPath, 20);
          expect(after.traces.length).toBe(1);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );
});

const joinPath = (a: string, b: string): string => `${a}/${b}`;
