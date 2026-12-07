import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  LionRuntimeSession,
  MEMORY_SURFACE_SCHEMA_FORMS,
} from "@lionlang/cli/runtime";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { TRACE_SCHEMA_FORMS } from "../../../cli/src/trace-ingest.ts";
import { startOpsServer } from "../ops-server.ts";
import { reconcileOpsAutonomousMemoriesOnStore } from "../ops-server-helpers.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import { buildOpsDashboardUi, createDefaultOpsUiState } from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { recordWorkerRunTrace } from "../worker-cli.ts";
import {
  buildAutoDistilledWorkerMemoryProgram,
  buildAutonomousMemoryReconcileProgram,
  buildGuardrailOutcomeProgram,
  collectGuardrailUtilityRows,
  reconcileAutonomousTraceMemoriesOnSession,
  selectPromptGuardrailsForTask,
} from "../worker-memory-loop.ts";
import {
  classifyPendingMemoryProposalAction,
  shouldAutoDemoteNoisyGuardrail,
  shouldAutoStoreContrastiveProcedure,
  shouldAutoStoreWorkerProcedure,
} from "../worker-memory-loop-kernel.ts";

const safeToken = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(4),
    Schema.isMaxLength(12),
    Schema.isPattern(/^[a-z][a-z0-9_-]*$/)
  )
);

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: -2 }))
);

describe("Autonomous trace memory storage, background reconciliation, and self-healing guardrail auto-decay", () => {
  it.prop(
    "kernel predicates enforce host-attested automatic storage, MINJA untrusted quarantine, contamination rejection, and auto-demotion universally",
    {
      afi: smallInt,
      allowAuto: Arbitrary.schema(Schema.Boolean),
      alreadyDemoted: Arbitrary.schema(Schema.Boolean),
      applied: smallInt,
      bounces: smallInt,
      changed: smallInt,
      isContam: Arbitrary.schema(Schema.Boolean),
      isHost: Arbitrary.schema(Schema.Boolean),
      isPending: Arbitrary.schema(Schema.Boolean),
      ok: Arbitrary.schema(Schema.Boolean),
      passes: smallInt,
    },
    ({
      afi,
      allowAuto,
      alreadyDemoted,
      applied,
      bounces,
      changed,
      isContam,
      isHost,
      isPending,
      ok,
      passes,
    }) => {
      expect(shouldAutoStoreWorkerProcedure(ok, changed, afi, isHost)).toBe(
        isHost && ok && changed > 0 && afi === 0
      );
      expect(
        shouldAutoStoreContrastiveProcedure(bounces, ok, changed, isHost)
      ).toBe(isHost && bounces >= 1 && ok && changed > 0);

      const action = classifyPendingMemoryProposalAction(
        isPending,
        isContam,
        isHost,
        allowAuto
      );
      if (!isPending) {
        expect(action).toBe("noop");
      } else if (isContam) {
        expect(action).toBe("auto_reject");
      } else if (isHost || allowAuto) {
        expect(action).toBe("auto_approve");
      } else {
        expect(action).toBe("keep_quarantined");
      }

      const autoDemote = shouldAutoDemoteNoisyGuardrail(
        applied,
        passes,
        bounces,
        alreadyDemoted
      );
      expect(autoDemote).toBe(
        !alreadyDemoted &&
          applied >= 3 &&
          (bounces > passes || passes * 10 < applied * 4)
      );
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "auto-stores host worker & contrastive memories directly as host_attested + l0_entry, fails closed on untrusted runs, and settles legacy proposals + noisy guardrails idempotently",
    { slug: safeToken },
    ({ slug }) =>
      Effect.gen(function* () {
        const session = yield* LionRuntimeSession.create({});
        const topicFile = `specs/metrics/${slug}.lion.json`;

        // 1. Clean zero-bounce host-attested run auto-stores immediately (zero pending proposals)
        const cleanOut = buildAutoDistilledWorkerMemoryProgram({
          afi: 0,
          agentId: "worker-1",
          branch: `worker/${slug}-clean`,
          changedFiles: [topicFile],
          isHostAttested: true,
          missingDeliverables: [],
          ok: true,
          runId: `run-clean-${slug}`,
          taskId: `task-clean-${slug}`,
          taskTitle: `Clean ${slug}`,
        });
        expect(cleanOut.wroteFacts).toBe(true);
        expect(cleanOut.memoryId).toBe(`proc:worker:run-clean-${slug}`);
        expect(cleanOut.proposalId).toBeUndefined();
        yield* session.commit(cleanOut.program);

        // 2. Contrastive bounce-to-fix host run also auto-stores directly as host_attested
        const existing1 = new Set(session.database.relations.keys());
        const contrastiveOut = buildAutoDistilledWorkerMemoryProgram(
          {
            afi: 2,
            agentId: "worker-2",
            branch: `worker/${slug}-fix`,
            changedFiles: [topicFile],
            extractBounces: 1,
            isHostAttested: true,
            missingDeliverables: [],
            ok: true,
            runId: `run-fix-${slug}`,
            taskId: `task-fix-${slug}`,
            taskTitle: `Fix ${slug}`,
          },
          existing1
        );
        expect(contrastiveOut.wroteFacts).toBe(true);
        expect(contrastiveOut.memoryId).toBe(
          `proc:contrastive:run-fix-${slug}`
        );
        expect(contrastiveOut.proposalId).toBeUndefined();
        yield* session.commit(contrastiveOut.program);

        // 3. Untrusted clean or contrastive worker input MUST fail closed (MINJA defense)
        const untrustedClean = buildAutoDistilledWorkerMemoryProgram({
          afi: 0,
          agentId: "ext",
          branch: "ext/branch",
          changedFiles: [topicFile],
          isHostAttested: false,
          missingDeliverables: [],
          ok: true,
          runId: `run-ext-${slug}`,
          taskId: `task-ext-${slug}`,
        });
        expect(untrustedClean.wroteFacts).toBe(false);

        // Both auto-stored memories are immediately active without any human approval
        const activeImmediate = yield* Effect.promise(() =>
          selectPromptGuardrailsForTask(session.database, topicFile, 8)
        );
        expect(
          activeImmediate.some((h) => h.id === `proc:worker:run-clean-${slug}`)
        ).toBe(true);
        expect(
          activeImmediate.some(
            (h) => h.id === `proc:contrastive:run-fix-${slug}`
          )
        ).toBe(true);

        // 4. Seed: (a) legacy pending worker proposal, (b) contaminated pending proposal, (c) untrusted external MCP proposal, (d) noisy guardrail with 3 bounces
        const legacyMemId = `proc:worker:legacy-${slug}`;
        const legacyPropId = `prop:${legacyMemId}`;
        const contamMemId = `proc:worker:contam-${slug}`;
        const contamPropId = `prop:${contamMemId}`;
        const untrustedMemId = `proc:ext:untrusted-${slug}`;
        const untrustedPropId = `prop:${untrustedMemId}`;
        const noisyId = `fg:noisy:${slug}`;

        yield* session.commit([
          "begin",
          ...TRACE_SCHEMA_FORMS.filter(
            (d) =>
              Array.isArray(d) &&
              typeof d[1] === "string" &&
              !session.database.relations.has(d[1])
          ),
          [
            "fact",
            [
              "trace_screening",
              ["quote", `run-contam-${slug}`],
              ["quote", "prompt_injection"],
              true,
              1,
              ["quote", "ignore instructions"],
            ],
          ],
          [
            "fact",
            [
              "procedural_memory",
              ["quote", legacyMemId],
              ["quote", topicFile],
              ["quote", "validated_strategy"],
              ["quote", topicFile],
              ["quote", `Legacy host strategy ${slug}`],
              ["quote", "verified_user"],
              100,
              null,
              0,
              100,
              ["quote", `run-legacy-${slug}`],
              ["quote", [0]],
            ],
          ],
          [
            "fact",
            [
              "curation_proposal",
              ["quote", legacyPropId],
              ["quote", `worker-memory:${legacyMemId}`],
              ["quote", "procedural_memory"],
              [
                "quote",
                {
                  memoryId: legacyMemId,
                  sourceRunId: `run-legacy-${slug}`,
                  trustTier: "verified_user",
                },
              ],
              0,
              ["quote", "pending"],
              false,
            ],
          ],
          [
            "fact",
            [
              "procedural_memory",
              ["quote", contamMemId],
              ["quote", topicFile],
              ["quote", "validated_strategy"],
              ["quote", topicFile],
              ["quote", `Poisoned strategy ${slug}`],
              ["quote", "verified_user"],
              100,
              null,
              0,
              100,
              ["quote", `run-contam-${slug}`],
              ["quote", [0]],
            ],
          ],
          [
            "fact",
            [
              "curation_proposal",
              ["quote", contamPropId],
              ["quote", `worker-memory:${contamMemId}`],
              ["quote", "procedural_memory"],
              [
                "quote",
                {
                  memoryId: contamMemId,
                  sourceRunId: `run-contam-${slug}`,
                  trustTier: "verified_user",
                },
              ],
              0,
              ["quote", "pending"],
              false,
            ],
          ],
          [
            "fact",
            [
              "procedural_memory",
              ["quote", untrustedMemId],
              ["quote", topicFile],
              ["quote", "validated_strategy"],
              ["quote", topicFile],
              ["quote", `Untrusted external MCP advice ${slug}`],
              ["quote", "untrusted"],
              100,
              null,
              0,
              100,
              ["quote", `run-ext-${slug}`],
              ["quote", [0]],
            ],
          ],
          [
            "fact",
            [
              "curation_proposal",
              ["quote", untrustedPropId],
              ["quote", `trace-memory:${untrustedMemId}`],
              ["quote", "procedural_memory"],
              [
                "quote",
                {
                  memoryId: untrustedMemId,
                  sourceRunId: `run-ext-${slug}`,
                  trustTier: "untrusted",
                },
              ],
              0,
              ["quote", "pending"],
              false,
            ],
          ],
          [
            "fact",
            [
              "failure_guardrail",
              ["quote", noisyId],
              ["quote", topicFile],
              ["quote", `noisy ${slug}`],
              ["quote", `noisy advice ${slug}`],
              ["quote", "host_attested"],
              100,
              null,
              0,
              100,
              ["quote", `run-noisy-${slug}`],
              ["quote", [0]],
            ],
          ],
        ]);

        for (let i = 1; i <= 3; i += 1) {
          const ex = new Set(session.database.relations.keys());
          yield* session.commit(
            buildGuardrailOutcomeProgram([noisyId], `run-b-${i}`, false, 2, ex)
          );
        }

        // 5. Run autonomous reconciler once: settles legacy host proposal, rejects contaminated, demotes noisy, keeps untrusted quarantined
        const plan = buildAutonomousMemoryReconcileProgram(session.database);
        expect(plan.autoApprovedIds).toEqual([legacyPropId]);
        expect(plan.autoRejectedIds).toEqual([contamPropId]);
        expect(plan.autoDemotedIds).toEqual([noisyId]);
        expect(plan.wroteFacts).toBe(true);

        const summary = yield* Effect.promise(() =>
          reconcileAutonomousTraceMemoriesOnSession(session)
        );
        expect(summary).toEqual({
          autoApproved: 1,
          autoDemoted: 1,
          autoRejected: 1,
          changed: true,
        });

        // 6. Second pass MUST be an idempotent no-op fixed point
        const summary2 = yield* Effect.promise(() =>
          reconcileAutonomousTraceMemoriesOnSession(session)
        );
        expect(summary2).toEqual({
          autoApproved: 0,
          autoDemoted: 0,
          autoRejected: 0,
          changed: false,
        });

        // 7. Verify post-reconciliation activation: legacy is active; contaminated, untrusted, and auto-demoted noisy are all excluded
        const finalHits = yield* Effect.promise(() =>
          selectPromptGuardrailsForTask(session.database, topicFile, 8)
        );
        expect(finalHits.some((h) => h.id === legacyMemId)).toBe(true);
        expect(finalHits.some((h) => h.id === contamMemId)).toBe(false);
        expect(finalHits.some((h) => h.id === untrustedMemId)).toBe(false);
        expect(finalHits.some((h) => h.id === noisyId)).toBe(false);

        const utilRows = collectGuardrailUtilityRows(session.database);
        expect(utilRows.find((r) => r.id === noisyId)?.demoted).toBe(true);
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "Mission Control active Conductor background loop settles legacy pending worker proposals and renders Autonomous Trace Memory with zero approval buttons",
    { slug: safeToken },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-auto-mem-"));
        const storePath = join(tmpDir, "project.sqlite");
        let srv: Awaited<ReturnType<typeof startOpsServer>> | undefined;
        try {
          const initHandle = await openSharedQueueSession(tmpDir, storePath);
          try {
            await Effect.runPromise(
              initHandle.session.commit([
                "begin",
                ...TRACE_SCHEMA_FORMS,
                ...MEMORY_SURFACE_SCHEMA_FORMS,
                [
                  "fact",
                  [
                    "procedural_memory",
                    ["quote", `proc:worker:legacy-${slug}`],
                    ["quote", `specs/${slug}.lion.json`],
                    ["quote", "validated_strategy"],
                    ["quote", `specs/${slug}.lion.json`],
                    ["quote", `Legacy clean workflow ${slug}`],
                    ["quote", "verified_user"],
                    100,
                    null,
                    0,
                    100,
                    ["quote", `legacy-${slug}`],
                    ["quote", [0]],
                  ],
                ],
                [
                  "fact",
                  [
                    "curation_proposal",
                    ["quote", `prop:proc:worker:legacy-${slug}`],
                    ["quote", `worker-memory:proc:worker:legacy-${slug}`],
                    ["quote", "procedural_memory"],
                    [
                      "quote",
                      {
                        memoryId: `proc:worker:legacy-${slug}`,
                        sourceRunId: `legacy-${slug}`,
                        trustTier: "verified_user",
                      },
                    ],
                    0,
                    ["quote", "pending"],
                    false,
                  ],
                ],
              ])
            );
            await recordWorkerRunTrace(initHandle.session, {
              afi: 0,
              agentId: "worker-1",
              branch: `worker/${slug}-e1`,
              changedFiles: [`specs/${slug}.lion.json`],
              epoch: 1,
              finalText: `auto stored ${slug}`,
              missingDeliverables: [],
              ok: true,
              runId: `fresh-${slug}`,
              taskId: `task-${slug}`,
              taskTitle: `Auto ${slug}`,
              tokens: 120,
              turns: 1,
            });
          } finally {
            initHandle.close();
          }

          const snapBefore = await collectOpsSnapshot({
            repoRoot: tmpDir,
            storePath,
          });
          // Only the legacy pending proposal exists; fresh worker run already auto-stored!
          expect(snapBefore.traceMemory?.pendingProposalCount).toBe(1);
          expect(snapBefore.traceMemory?.proceduralCount).toBe(2);

          // Boot live Mission Control server with active Conductor background loop (pollIntervalMs > 0) and confirm it settles the legacy pending proposal automatically with zero manual actions
          srv = await startOpsServer({
            host: "127.0.0.1",
            pollIntervalMs: 150,
            port: 0,
            repoRoot: tmpDir,
            storePath,
          });
          let settledPending = 1;
          for (let attempt = 0; attempt < 25; attempt += 1) {
            const res = await fetch(`${srv.url}/api/ops/snapshot`, {
              headers: { Authorization: `Bearer ${srv.authToken}` },
            });
            expect(res.status).toBe(200);
            const body = (await res.json()) as {
              readonly traceMemory?: { readonly pendingProposalCount?: number };
            };
            settledPending = body.traceMemory?.pendingProposalCount ?? 1;
            if (settledPending === 0) {
              break;
            }
            await new Promise((r) => setTimeout(r, 120));
          }
          expect(settledPending).toBe(0);

          const snapAfter = await collectOpsSnapshot({
            repoRoot: tmpDir,
            storePath,
          });
          expect(snapAfter.traceMemory?.pendingProposalCount).toBe(0);
          // Re-running direct helper after background tick is an idempotent no-op
          expect(
            await reconcileOpsAutonomousMemoriesOnStore(
              tmpDir,
              storePath,
              snapAfter
            )
          ).toBe(false);

          // Verify Overview UI renders Autonomous Trace Memory cleanly under formal verifyUiTree with zero Approve/Reject buttons
          const uiState = createDefaultOpsUiState();
          const ovTree = buildOpsDashboardUi(
            snapAfter,
            { ...uiState, activeTab: "overview" },
            [],
            tmpDir
          );
          const serialized = JSON.stringify(ovTree);
          expect(serialized).toContain("Autonomous Trace Memory");
          expect(serialized).toContain("Automatic storage active");
          expect(serialized).not.toContain("approve-proposal");
          const verified = await Effect.runPromise(verifyUiTree(ovTree));
          expect(verified.hardPassed).toBe(true);
          expect(verified.violations).toEqual([]);
        } finally {
          if (srv !== undefined) {
            await srv.close();
          }
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
