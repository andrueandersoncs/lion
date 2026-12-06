import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  claimNextClaimableWork,
  openSharedQueueSession,
} from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  compareClaimableTasksFifo,
  enqueueWorkTask,
  queryClaimableWork,
} from "../work-queue.ts";
import { buildWorkerPrompt } from "../worker-cli-helpers.ts";
import {
  enqueueDiscoveredFollowups,
  extractFollowupTasks,
  isNearDuplicateFollowup,
} from "../worker-followups.ts";
import { effectiveFollowupLimit } from "../worker-procedure-kernel.ts";

const slugArb = Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/));

describe("Depth-1 follow-up cap, semantic dedup, and pure oldest-first FIFO scheduler", () => {
  it.prop(
    "effectiveFollowupLimit enforces depth-1 follow-up cap and compareClaimableTasksFifo strictly orders oldest createdAt first",
    {
      isFollowup: Schema.Boolean,
      isReconcile: Schema.Boolean,
      limit: Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: -5 })),
      olderTs: Schema.Int.check(
        Schema.isBetween({ maximum: 10_000, minimum: 1 })
      ),
      deltaTs: Schema.Int.check(
        Schema.isBetween({ maximum: 10_000, minimum: 1 })
      ),
    },
    ({ deltaTs, isFollowup, isReconcile, limit, olderTs }) => {
      const cap = effectiveFollowupLimit(isFollowup, isReconcile, limit);
      if (isFollowup || isReconcile) {
        expect(cap).toBe(0);
      } else {
        expect(cap).toBeGreaterThanOrEqual(0);
        expect(cap).toBeLessThanOrEqual(3);
      }

      const newerTs = olderTs + deltaTs;
      expect(
        compareClaimableTasksFifo(olderTs, "res-zzz", newerTs, "followup-aaa")
      ).toBe(-1);
      expect(
        compareClaimableTasksFifo(newerTs, "followup-aaa", olderTs, "res-zzz")
      ).toBe(1);
      expect(compareClaimableTasksFifo(olderTs, "alpha", olderTs, "beta")).toBe(
        -1
      );
      expect(
        compareClaimableTasksFifo(olderTs, "alpha", olderTs, "alpha")
      ).toBe(0);
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "extractFollowupTasks blocks recursive follow-ups from followup-* and reconcile-* parents and isNearDuplicateFollowup catches token-overlapping duplicates",
    {
      slug: slugArb,
    },
    ({ slug }) => {
      const text = [
        `FOLLOWUP: alpha-${slug} | S | First real follow-up item for ${slug}`,
        `FOLLOWUP: beta-${slug} | M | Second real follow-up item for ${slug}`,
      ].join("\n");

      expect(extractFollowupTasks(text, `followup-${slug}`, 3)).toEqual([]);
      expect(extractFollowupTasks(text, `reconcile-${slug}-r1`, 3)).toEqual([]);
      expect(extractFollowupTasks(text, `res-df-${slug}`, 3)).toHaveLength(2);

      const fuPrompt = buildWorkerPrompt(
        `followup-${slug}`,
        `Fix ${slug}`,
        "w-1",
        1,
        `worker/followup-${slug}-e1`,
        "S"
      );
      expect(fuPrompt).toContain("do NOT emit FOLLOWUP:");

      const existing = [
        {
          id: `followup-unify-spec-expr-ref-walker-across-unused-${slug}`,
          title: `Unify spec expression reference walker across unused policy invariants ${slug}`,
        },
      ];
      expect(
        isNearDuplicateFollowup(
          `followup-unify-spec-expr-ref-collector-across-unused-${slug}`,
          `Unify spec expression reference collector across unused policy invariants ${slug}`,
          existing
        )
      ).toBe(true);
      expect(
        isNearDuplicateFollowup(
          `followup-distinct-vector-ann-index-${slug}`,
          `Implement vector ANN index compaction benchmark for ${slug}`,
          existing
        )
      ).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "queryClaimableWork and claimNextClaimableWork schedule strictly oldest-first FIFO across all task classes and block near-duplicate or recursive follow-ups on live SQLite WAL",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-anti-starve-"));
        try {
          const dbPath = join(tmpDir, "project.sqlite");
          const h = await openSharedQueueSession(REPOSITORY, dbPath);
          try {
            const baseTs = 1_700_000_000_000;
            const fuFresh = `followup-aaa-fresh-${slug}`;
            const fuAged = `followup-zzz-aged-${slug}`;
            const dfOld = `res-df-dogfood-${slug}`;
            const resNewer = `res-roadmap-${slug}`;
            const recTask = `reconcile-zzz-${slug}-r1`;

            await enqueueWorkTask(h.session, {
              createdAtMs: baseTs + 5000,
              id: fuFresh,
              magnitude: "S",
              title: `Fresh followup ${slug}`,
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: baseTs + 1000,
              id: dfOld,
              magnitude: "M",
              title: `[dogfooding] Old dogfood task ${slug}`,
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: baseTs + 2000,
              id: resNewer,
              magnitude: "M",
              title: `[roadmap] Newer primary task ${slug}`,
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: baseTs + 6000,
              id: recTask,
              magnitude: "M",
              title: `Reconcile branch ${slug}`,
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: baseTs - 10_000,
              id: fuAged,
              magnitude: "S",
              title: `Aged followup ${slug}`,
            });

            // Strict single-tier oldest-first FIFO ordering regardless of prefix:
            // fuAged (baseTs - 10_000) -> dfOld (+1000) -> resNewer (+2000) -> fuFresh (+5000) -> recTask (+6000)
            const ordered = await queryClaimableWork(h.session);
            expect(ordered.map((c) => c.taskId)).toEqual([
              fuAged,
              dfOld,
              resNewer,
              fuFresh,
              recTask,
            ]);

            // claimNextClaimableWork pulls strictly from the top of the FIFO queue
            const firstClaim = await claimNextClaimableWork(h.session, {
              agentId: "w-1",
              nowMs: baseTs + 10_000,
              ttlMs: 60_000,
            });
            expect(firstClaim?.taskId).toBe(fuAged);

            // Recursive follow-up from followup-* parent enqueues nothing
            const recursiveEnq = await enqueueDiscoveredFollowups(
              h.session,
              `FOLLOWUP: recursive-child-${slug} | S | Recursive child task for ${slug}`,
              fuFresh,
              3
            );
            expect(recursiveEnq).toEqual([]);

            // Primary task enqueues first follow-up and deduplicates near-duplicate sibling
            const primaryEnq = await enqueueDiscoveredFollowups(
              h.session,
              [
                `FOLLOWUP: unify-spec-walker-${slug} | S | Unify spec expression reference walker across unused policy invariants ${slug}`,
                `FOLLOWUP: unify-spec-collector-${slug} | S | Unify spec expression reference collector across unused policy invariants ${slug}`,
              ].join("\n"),
              dfOld,
              3
            );
            expect(primaryEnq).toEqual([`followup-unify-spec-walker-${slug}`]);
          } finally {
            h.close();
          }
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
