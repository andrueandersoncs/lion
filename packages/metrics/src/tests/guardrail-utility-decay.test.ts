import { describe, expect, it } from "@effect/vitest";
import { LionRuntimeSession } from "@lionlang/cli/runtime";
import { Arbitrary, Effect, Schema } from "effect";
import {
  classifyGuardrailHealth,
  computeGuardrailPriorityScore,
  computeGuardrailUtilityPermille,
  shouldAutoFlagDemotion,
  shouldDistillContrastiveBounce,
} from "../../../agent/src/guardrail-utility-kernel.ts";
import { isAllowedOpsAction } from "../ops-kernel.ts";
import {
  buildAutoDistilledWorkerMemoryProgram,
  buildGuardrailOutcomeProgram,
  collectGuardrailUtilityRows,
  demoteOpsGuardrailOnSession,
  selectPromptGuardrailsForTask,
} from "../worker-memory-loop.ts";

const intSmall = Schema.Int.check(
  Schema.isBetween({ maximum: 40, minimum: -5 })
);
const slugSchema = Schema.String.check(
  Schema.isMinLength(4),
  Schema.isMaxLength(12),
  Schema.isPattern(/^[a-z][a-z0-9_-]*$/)
);

describe("Stage-9 guardrail utility kernel, contrastive bounce distillation, and demote-guardrail", () => {
  it.prop(
    "guardrail-utility-kernel invariants and ALLOWED_OPS_ACTIONS demote-guardrail hold universally",
    {
      applied: Arbitrary.schema(intSmall),
      baseWeight: Arbitrary.schema(intSmall),
      bounces: Arbitrary.schema(intSmall),
      demoted: Arbitrary.schema(Schema.Boolean),
      finalPassed: Arbitrary.schema(Schema.Boolean),
      hasDiff: Arbitrary.schema(Schema.Boolean),
      idleRuns: Arbitrary.schema(intSmall),
      passes: Arbitrary.schema(intSmall),
    },
    ({
      applied,
      baseWeight,
      bounces,
      demoted,
      finalPassed,
      hasDiff,
      idleRuns,
      passes,
    }) => {
      // Action allowlist always permits demote-guardrail
      expect(isAllowedOpsAction("demote-guardrail")).toBe(true);

      // Utility permille is bounded in [0, 1000] and 500 prior for applied <= 0
      const util = computeGuardrailUtilityPermille(applied, passes, bounces);
      expect(util).toBeGreaterThanOrEqual(0);
      expect(util).toBeLessThanOrEqual(1000);
      if (applied <= 0) {
        expect(util).toBe(500);
      }

      // Auto-flag demotion never triggers below minimum sample count 3
      const autoFlag = shouldAutoFlagDemotion(applied, passes, bounces);
      if (applied < 3) {
        expect(autoFlag).toBe(false);
      }
      if (applied >= 3 && bounces > passes) {
        expect(autoFlag).toBe(true);
      }
      if (applied >= 3 && passes >= bounces && passes * 10 >= applied * 4) {
        expect(autoFlag).toBe(false);
      }

      // Health classifier aligns strictly with autoFlag / warming / stale / healthy
      const health = classifyGuardrailHealth(
        applied,
        passes,
        bounces,
        idleRuns
      );
      if (autoFlag) {
        expect(health).toBe("flagged_demote");
      } else if (applied < 3) {
        expect(health).toBe("warming");
      } else if (idleRuns >= 25) {
        expect(health).toBe("flagged_stale");
      } else {
        expect(health).toBe("healthy");
      }

      // Contrastive bounce distillation fails closed on unverified failure or zero bounces/diff
      const distill = shouldDistillContrastiveBounce(
        bounces,
        finalPassed,
        hasDiff
      );
      expect(distill).toBe(bounces >= 1 && finalPassed && hasDiff);

      // Priority score returns 0 iff demoted, else strictly positive
      const prio = computeGuardrailPriorityScore(util, baseWeight, demoted);
      if (demoted) {
        expect(prio).toBe(0);
      } else {
        expect(prio).toBeGreaterThan(0);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "distills contrastive_repair on bounced-then-passing runs, tracks proc/guardrail_outcome utility, flags noisy guardrails, and excludes demoted guardrails from prompt injection",
    { slug: Arbitrary.schema(slugSchema) },
    ({ slug }) =>
      Effect.gen(function* () {
        const session = yield* LionRuntimeSession.create({});
        const topicFile = `specs/metrics/${slug}.lion.json`;

        // 1. Bounced-then-verified run -> stages contrastive_repair proposal (never for unverified failure or empty diff)
        const bouncedPass = buildAutoDistilledWorkerMemoryProgram({
          afi: 2,
          agentId: "worker-1",
          branch: `worker/${slug}-e1`,
          changedFiles: [topicFile],
          isHostAttested: true,
          missingDeliverables: [],
          ok: true,
          runId: `run-contrastive-${slug}`,
          taskId: `task-${slug}`,
          taskTitle: `Fix ${slug}`,
        });
        expect(bouncedPass.wroteFacts).toBe(true);
        expect(bouncedPass.memoryId).toBe(
          `proc:contrastive:run-contrastive-${slug}`
        );
        expect(bouncedPass.proposalId).toBeUndefined();
        expect(JSON.stringify(bouncedPass.program)).toContain(
          "contrastive_repair"
        );

        const failedNoContrastive = buildAutoDistilledWorkerMemoryProgram({
          afi: 2,
          agentId: "worker-1",
          branch: `worker/${slug}-e1`,
          changedFiles: [topicFile],
          error: "still failing",
          isHostAttested: true,
          missingDeliverables: [],
          ok: false,
          runId: `run-failed-${slug}`,
          taskId: `task-${slug}`,
        });
        expect(JSON.stringify(failedNoContrastive.program)).not.toContain(
          "contrastive_repair"
        );

        // 2. Seed two host_attested failure guardrails on the same topic
        const goodId = `fg:good:${slug}`;
        const noisyId = `fg:noisy:${slug}`;
        yield* session.commit(bouncedPass.program);
        yield* session.commit([
          "begin",
          [
            "fact",
            [
              "failure_guardrail",
              ["quote", goodId],
              ["quote", topicFile],
              ["quote", `good symptom ${slug}`],
              ["quote", `always verify ${slug} schema before extract`],
              ["quote", "host_attested"],
              1000,
              null,
              0,
              1000,
              ["quote", `run-good-${slug}`],
              ["quote", [0]],
            ],
          ],
          [
            "fact",
            [
              "failure_guardrail",
              ["quote", noisyId],
              ["quote", topicFile],
              ["quote", `noisy symptom ${slug}`],
              ["quote", `stale advice for ${slug}`],
              ["quote", "host_attested"],
              1000,
              null,
              0,
              1000,
              ["quote", `run-noisy-${slug}`],
              ["quote", [0]],
            ],
          ],
        ]);

        // 3. Record 3 clean passes for goodId, and 1 pass + 3 bounces for noisyId
        for (let i = 1; i <= 3; i += 1) {
          const existing = new Set(session.database.relations.keys());
          yield* session.commit(
            buildGuardrailOutcomeProgram(
              [goodId],
              `run-g-${i}`,
              true,
              0,
              existing
            )
          );
        }
        {
          const existing = new Set(session.database.relations.keys());
          yield* session.commit(
            buildGuardrailOutcomeProgram(
              [noisyId],
              "run-n-1",
              true,
              0,
              existing
            )
          );
        }
        for (let i = 2; i <= 4; i += 1) {
          const existing = new Set(session.database.relations.keys());
          yield* session.commit(
            buildGuardrailOutcomeProgram(
              [noisyId],
              `run-n-${i}`,
              false,
              2,
              existing
            )
          );
        }

        // 4. collectGuardrailUtilityRows classifies goodId as healthy (1000‰) and noisyId as flagged_demote (250‰)
        const rowsBefore = collectGuardrailUtilityRows(session.database);
        const goodRow = rowsBefore.find((r) => r.id === goodId);
        const noisyRow = rowsBefore.find((r) => r.id === noisyId);
        expect(goodRow?.health).toBe("healthy");
        expect(goodRow?.utilityPermille).toBe(1000);
        expect(goodRow?.autoFlagged).toBe(false);
        expect(noisyRow?.health).toBe("flagged_demote");
        expect(noisyRow?.utilityPermille).toBe(250);
        expect(noisyRow?.autoFlagged).toBe(true);
        // Flagged-for-demotion guardrail surfaces at the top of Mission Control table for operator review
        expect(rowsBefore[0]?.id).toBe(noisyId);

        // 5. Utility-weighted prompt selection picks goodId over noisyId when competing for a single slot
        const selectedTop1 = yield* Effect.promise(() =>
          selectPromptGuardrailsForTask(session.database, topicFile, 1)
        );
        expect(selectedTop1.map((h) => h.id)).toEqual([goodId]);

        // 6. Operator clicks Demote in Mission Control -> commits proc/guardrail_demoted and permanently excludes noisyId from prompt injection
        const msg = yield* Effect.promise(() =>
          demoteOpsGuardrailOnSession(session, {
            guardrailId: noisyId,
            reason: "high post-injection bounce rate",
          })
        );
        expect(msg).toContain(noisyId);

        const rowsAfter = collectGuardrailUtilityRows(session.database);
        const noisyAfter = rowsAfter.find((r) => r.id === noisyId);
        expect(noisyAfter?.demoted).toBe(true);
        expect(noisyAfter?.health).toBe("demoted");

        const selectedAfter = yield* Effect.promise(() =>
          selectPromptGuardrailsForTask(session.database, topicFile, 4)
        );
        expect(selectedAfter.some((h) => h.id === goodId)).toBe(true);
        expect(selectedAfter.some((h) => h.id === noisyId)).toBe(false);
      }),
    { arbitrary: { runs: 4 } }
  );
});
