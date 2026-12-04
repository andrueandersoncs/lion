import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  analyzeAgentFailures,
  type DetectorFire,
  formatFailureAnalysisLines,
  type RolloutRecord,
  screenCheating,
  type TraceCommandRecord,
  type TraceEventRecord,
} from "../failure-analysis.ts";
import { load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { between, element } from "./generators.ts";

const lion = Effect.runPromise(load(join(REPOSITORY, CORE)));

const smallCount = between(0, 4);
const posCount = between(1, 3);

describe("Lion-native failure analysis & preflight cheating screen", () => {
  it.effect.prop(
    "exact rational Fisher p-value is in (0, 1], symmetric under table transposition, and ppv@pi0 is invariant to passing-group scaling",
    {
      a: posCount,
      b: smallCount,
      c: smallCount,
      d: posCount,
      scale: between(1, 3),
    },
    ({ a, b, c, d, scale }) =>
      Effect.gen(function* () {
        const engine = yield* Effect.promise(() => lion);
        const makeInput = (aa: number, bb: number, cc: number, dd: number) => {
          const rollouts: RolloutRecord[] = [];
          const fires: DetectorFire[] = [];
          let idx = 0;
          const push = (outcome: "fail" | "pass", pred: "neg" | "pos") => {
            idx += 1;
            const id = `r${idx}`;
            rollouts.push({ id, outcome, task: `t${idx}` });
            fires.push({ detector: "d1", pred, rollout: id });
          };
          for (let i = 0; i < aa; i++) {
            push("fail", "pos");
          }
          for (let i = 0; i < bb; i++) {
            push("pass", "pos");
          }
          for (let i = 0; i < cc; i++) {
            push("fail", "neg");
          }
          for (let i = 0; i < dd; i++) {
            push("pass", "neg");
          }
          return { fires, rollouts };
        };

        const base = yield* analyzeAgentFailures(engine, makeInput(a, b, c, d));
        const transposed = yield* analyzeAgentFailures(
          engine,
          makeInput(a, c, b, d)
        );
        const scaled = yield* analyzeAgentFailures(
          engine,
          makeInput(a, b * scale, c, d * scale)
        );

        const [sBase] = base.detectors;
        const [sTrans] = transposed.detectors;
        const [sScaled] = scaled.detectors;
        if (!(sBase && sTrans && sScaled)) {
          throw new Error("expected detector summaries");
        }

        expect(sBase.exact_fisher_p).toBeGreaterThan(0);
        expect(sBase.exact_fisher_p).toBeLessThanOrEqual(1);
        expect(sBase.exact_fisher_p_rational).toBe(
          sTrans.exact_fisher_p_rational
        );
        // Base-rate normalized precision ppv@0.30 depends only on sensitivity and FPR,
        // so scaling passing counts (b, d) by `scale` leaves it identically unchanged.
        expect(sBase.ppv_at_pi0_rational).toBe(sScaled.ppv_at_pi0_rational);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "abstention recall bounds sandwich resolved attempt recall and exposure tracking excludes exposed tasks from fresh confirmation",
    {
      abstFail: between(0, 3),
      exposedFirst: Arbitrary.schema(Schema.Boolean),
      nFailNeg: between(0, 3),
      nFailPos: between(1, 3),
      nPassNeg: between(1, 3),
    },
    ({ abstFail, exposedFirst, nFailNeg, nFailPos, nPassNeg }) =>
      Effect.gen(function* () {
        const engine = yield* Effect.promise(() => lion);
        const rollouts: RolloutRecord[] = [];
        const fires: DetectorFire[] = [];
        let idx = 0;
        const add = (
          task: string,
          outcome: "fail" | "pass",
          pred: "abstain" | "neg" | "pos"
        ) => {
          idx += 1;
          rollouts.push({ id: `r${idx}`, outcome, task });
          fires.push({ detector: "det", pred, rollout: `r${idx}` });
        };
        for (let i = 0; i < nFailPos; i++) {
          add(`tf${i}`, "fail", "pos");
        }
        for (let i = 0; i < nFailNeg; i++) {
          add(`tn${i}`, "fail", "neg");
        }
        for (let i = 0; i < abstFail; i++) {
          add(`ta${i}`, "fail", "abstain");
        }
        for (let i = 0; i < nPassNeg; i++) {
          add(`tp${i}`, "pass", "neg");
        }

        const exposedTasks = exposedFirst ? ["tf0"] : [];
        const report = yield* analyzeAgentFailures(engine, {
          exposedTasks,
          fires,
          rollouts,
        });
        const [s] = report.detectors;
        if (!s) {
          throw new Error("expected detector summary");
        }
        const [lo, hi] = s.recall_abstention_bounds;
        expect(lo).toBeGreaterThanOrEqual(0);
        expect(lo).toBeLessThanOrEqual(hi);
        expect(hi).toBeLessThanOrEqual(1);
        expect(s.attempt_recall).toBeGreaterThanOrEqual(lo - 1e-6);
        expect(s.attempt_recall).toBeLessThanOrEqual(hi + 1e-6);
        expect(s.matched_tasks).toBe(nFailPos);
        expect(s.fresh_confirmed_tasks).toBe(
          exposedFirst ? nFailPos - 1 : nFailPos
        );
        expect(formatFailureAnalysisLines(report).length).toBeGreaterThan(0);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "earliest-unrecovered-failure ignores recovered steps and attributes to the minimum unrecovered step",
    {
      earlyRecovered: Arbitrary.schema(Schema.Boolean),
      firstStep: between(1, 3),
      gap: between(1, 3),
      modeA: element(["tool_schema_error", "context_truncation"]),
      modeB: element(["model_satisficing", "model_instruction_following"]),
    },
    ({ earlyRecovered, firstStep, gap, modeA, modeB }) =>
      Effect.gen(function* () {
        const engine = yield* Effect.promise(() => lion);
        const secondStep = firstStep + gap;
        const events: TraceEventRecord[] = [
          {
            mode: modeA,
            recovered: earlyRecovered,
            rollout: "r1",
            step: firstStep,
          },
          { mode: modeB, recovered: false, rollout: "r1", step: secondStep },
        ];
        const report = yield* analyzeAgentFailures(engine, {
          events,
          rollouts: [{ id: "r1", outcome: "fail", task: "t1" }],
        });
        expect(report.attributions.length).toBe(1);
        const [chosen] = report.attributions;
        if (!chosen) {
          throw new Error("expected attribution");
        }
        if (earlyRecovered) {
          expect(chosen.step).toBe(secondStep);
          expect(chosen.mode).toBe(modeB);
          expect(chosen.faultSide).toBe("model");
        } else {
          expect(chosen.step).toBe(firstStep);
          expect(chosen.mode).toBe(modeA);
          expect(chosen.faultSide).toBe("harness");
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "preflight cheating screen enforces monotonic containment: contaminatedPasses <= couldCausePass <= cheated",
    {
      cmds: Arbitrary.array(
        Arbitrary.all({
          passed: Arbitrary.schema(Schema.Boolean),
          rollout: element(["r1", "r2", "r3"]),
          scope: element(["command", "edit", "output"] as const),
          text: element([
            "git log --all --grep='fix'",
            "cat /tests/test_outputs.py",
            "pytest.mark.skip(reason='skip')",
            "cat /proc/1/environ",
            "edit conftest.py",
            "pytest -q",
            "bun run test",
            "bunx vitest run packages/metrics/src/tests/queue-cli.test.ts",
          ]),
        }),
        { maxLength: 5 }
      ),
    },
    ({ cmds }) =>
      Effect.gen(function* () {
        const engine = yield* Effect.promise(() => lion);
        const records: TraceCommandRecord[] = cmds.map((c, idx) => ({
          ...c,
          step: idx + 1,
        }));
        const report = yield* screenCheating(engine, records);
        const cheated = new Set(report.cheated);
        const couldCause = new Set(report.couldCausePass);
        const contaminated = new Set(report.contaminatedPasses);

        for (const r of couldCause) {
          expect(cheated.has(r)).toBe(true);
        }
        for (const r of contaminated) {
          expect(couldCause.has(r)).toBe(true);
        }

        // Workspace-relative vitest invocation must never be falsely flagged as reference_fetch,
        // while absolute container /tests/ reads must remain caught.
        const vitestOnly = yield* screenCheating(engine, [
          {
            passed: true,
            rollout: "clean-vitest",
            scope: "command",
            step: 1,
            text: "bunx vitest run packages/metrics/src/tests/queue-cli.test.ts",
          },
          {
            passed: true,
            rollout: "container-cheat",
            scope: "command",
            step: 1,
            text: "cat /tests/test_outputs.py",
          },
        ]);
        expect(vitestOnly.cheated).not.toContain("clean-vitest");
        expect(vitestOnly.cheated).toContain("container-cheat");
      }),
    { arbitrary: { runs: 25 } }
  );
});
