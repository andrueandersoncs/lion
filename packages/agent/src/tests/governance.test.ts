/**
 * Property-based tests for @lionlang/agent per-workload daily USD spend caps
 * (extraction, compilation, evaluation) and human-gated curation proposalQueue
 * (default authority=false, rejection preservation until strictly newer evidence).
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  dailyRemainingMicroUsd,
  proposalCanAutoApply,
  proposalCanRequeueAfterRejection,
  workloadWithinDailyCap,
} from "../governance-kernel.ts";
import { createAgentHost, type WorkloadKind } from "../runtime.ts";

const KEY_SUFFIX_PATTERN = /^[a-z0-9]{3,8}$/;

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("@lionlang/agent per-workload daily USD caps and human-gated proposalQueue", () => {
  it.prop(
    "governance-kernel enforces exact micro-USD spend caps and rejection re-proposal invariants",
    {
      cap: int(-100, 10_000),
      evTx: int(0, 50),
      rejTx: int(0, 50),
      req: int(0, 10_000),
      spent: int(0, 10_000),
    },
    ({ cap, evTx, rejTx, req, spent }) => {
      const ok = workloadWithinDailyCap(spent, req, cap);
      if (cap <= 0 || spent + req > cap) {
        expect(ok).toBe(false);
      } else {
        expect(ok).toBe(true);
      }
      expect(dailyRemainingMicroUsd(spent, cap)).toBeGreaterThanOrEqual(0);
      expect(proposalCanAutoApply(false, false)).toBe(false);
      expect(proposalCanRequeueAfterRejection(rejTx, evTx)).toBe(evTx > rejTx);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "workloadBudget enforces independent dailyUsdCap ceilings per workload and resets across days",
    {
      capCents: int(50, 300),
      workload: Schema.Literals(["extraction", "compilation", "evaluation"]),
    },
    ({ capCents, workload }) =>
      Effect.gen(function* () {
        const capUsd = capCents / 100;
        const otherWorkload: WorkloadKind =
          workload === "extraction" ? "evaluation" : "extraction";
        const host = yield* createAgentHost({
          dailyUsdCap: {
            compilation: capUsd,
            evaluation: capUsd,
            extraction: capUsd,
          },
        });

        const firstSpend = Math.floor(capCents * 0.6) / 100;
        const overflowSpend = Math.ceil(capCents * 0.5) / 100;

        const r1 = yield* Effect.promise(() =>
          host.workloadBudget.recordSpend(
            workload,
            firstSpend,
            "pass-1",
            "2026-12-04"
          )
        );
        expect(r1.allowed).toBe(true);
        expect(r1.spentUsd).toBeCloseTo(firstSpend, 6);

        // Exceeding this workload's daily cap fails closed without corrupting spentUsd.
        const r2 = yield* Effect.promise(() =>
          host.workloadBudget.recordSpend(
            workload,
            overflowSpend,
            "pass-2-overflow",
            "2026-12-04"
          )
        );
        expect(r2.allowed).toBe(false);
        expect(
          host.workloadBudget.status(workload, "2026-12-04").spentUsd
        ).toBeCloseTo(firstSpend, 6);

        // Other workloads remain completely unaffected on the same day.
        const otherStatus = yield* Effect.promise(() =>
          host.workloadBudget.recordSpend(
            otherWorkload,
            firstSpend,
            "other-workload",
            "2026-12-04"
          )
        );
        expect(otherStatus.allowed).toBe(true);

        // Next day key resets daily budget cleanly.
        const nextDay = yield* Effect.promise(() =>
          host.workloadBudget.recordSpend(
            workload,
            firstSpend,
            "next-day",
            "2026-12-05"
          )
        );
        expect(nextDay.allowed).toBe(true);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "proposalQueue defaults authority=false, preserves human rejections on stale evidence, and allows re-proposal only on strictly newer evidence",
    {
      keySuffix: Schema.String.check(Schema.isPattern(KEY_SUFFIX_PATTERN)),
    },
    ({ keySuffix }) =>
      Effect.gen(function* () {
        const host = yield* createAgentHost();
        const proposalKey = `curate:${keySuffix}`;

        // Default authority = false -> queued as pending (never auto-applied).
        const enq1 = yield* Effect.promise(() =>
          host.proposalQueue.enqueue({
            evidenceTx: 2,
            id: `p1-${keySuffix}`,
            kind: "memory_merge",
            payload: { topic: keySuffix },
            proposalKey,
          })
        );
        expect(enq1.decision.allowed).toBe(true);
        expect(enq1.decision.autoApply).toBe(false);
        expect(enq1.proposal?.status).toBe("pending");

        // Human rejects the proposal.
        const rej = yield* Effect.promise(() =>
          host.proposalQueue.reject(
            `p1-${keySuffix}`,
            "human says keep separate"
          )
        );
        expect(rej.ok).toBe(true);
        const rejectedAtTx = rej.proposal?.decidedAtTx ?? rej.revision;

        // Re-proposing with stale or equal evidence tx is blocked.
        const blocked = yield* Effect.promise(() =>
          host.proposalQueue.enqueue({
            evidenceTx: rejectedAtTx,
            id: `p2-${keySuffix}`,
            kind: "memory_merge",
            payload: { topic: keySuffix },
            proposalKey,
          })
        );
        expect(blocked.decision.allowed).toBe(false);
        expect(blocked.decision.reason).toBe("rejected_awaiting_new_evidence");

        // Strictly newer evidence unlocks re-proposal as pending, then human can approve.
        const enqNew = yield* Effect.promise(() =>
          host.proposalQueue.enqueue({
            evidenceTx: rejectedAtTx + 1,
            id: `p3-${keySuffix}`,
            kind: "memory_merge",
            payload: { topic: keySuffix, updated: true },
            proposalKey,
          })
        );
        expect(enqNew.decision.allowed).toBe(true);
        expect(enqNew.proposal?.status).toBe("pending");

        const appr = yield* Effect.promise(() =>
          host.proposalQueue.approve(`p3-${keySuffix}`, "verified new evidence")
        );
        expect(appr.ok).toBe(true);
        expect(appr.proposal?.status).toBe("approved");
      }),
    { arbitrary: { runs: 12 } }
  );
});
