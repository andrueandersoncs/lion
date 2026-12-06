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
  DEFAULT_FOLLOWUP_AGING_MS,
  enqueueWorkTask,
  queryClaimableWork,
} from "../work-queue.ts";
import { buildWorkerPrompt } from "../worker-cli-helpers.ts";
import {
  enqueueDiscoveredFollowups,
  extractFollowupTasks,
  isNearDuplicateFollowup,
} from "../worker-followups.ts";
import {
  effectiveFollowupLimit,
  effectiveSchedulePriority,
  taskSchedulePriorityBucket,
} from "../worker-procedure-kernel.ts";

const slugArb = Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/));

describe("Depth-1 follow-up cap, semantic dedup, and FIFO anti-starvation scheduler", () => {
  it.prop(
    "effectiveFollowupLimit, taskSchedulePriorityBucket, and effectiveSchedulePriority enforce exact depth-1 and monotonic aging bounds",
    {
      ageMs: Schema.Int.check(
        Schema.isBetween({ maximum: 50_000, minimum: -500 })
      ),
      baseBucket: Schema.Int.check(
        Schema.isBetween({ maximum: 4, minimum: -1 })
      ),
      isFollowup: Schema.Boolean,
      isReconcile: Schema.Boolean,
      limit: Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: -5 })),
      thresholdMs: Schema.Int.check(
        Schema.isBetween({ maximum: 25_000, minimum: -100 })
      ),
    },
    ({ ageMs, baseBucket, isFollowup, isReconcile, limit, thresholdMs }) => {
      const cap = effectiveFollowupLimit(isFollowup, isReconcile, limit);
      if (isFollowup || isReconcile) {
        expect(cap).toBe(0);
      } else {
        expect(cap).toBeGreaterThanOrEqual(0);
        expect(cap).toBeLessThanOrEqual(3);
      }

      const bucket = taskSchedulePriorityBucket(isReconcile, isFollowup);
      if (isReconcile) {
        expect(bucket).toBe(0);
      } else if (isFollowup) {
        expect(bucket).toBe(2);
      } else {
        expect(bucket).toBe(1);
      }

      const eff = effectiveSchedulePriority(baseBucket, ageMs, thresholdMs);
      expect(eff).toBeGreaterThanOrEqual(0);
      expect(eff).toBeLessThanOrEqual(2);
      if (baseBucket <= 0) {
        expect(eff).toBe(0);
      } else if (baseBucket === 1) {
        expect(eff).toBe(1);
      } else if (thresholdMs >= 0 && ageMs >= thresholdMs) {
        expect(eff).toBe(1);
      } else {
        expect(eff).toBe(2);
      }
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
    "queryClaimableWork and claimNextClaimableWork schedule reconcile -> oldest primary/dogfooding FIFO -> fresh follow-ups, promote aged follow-ups, and block near-duplicate or recursive follow-ups on live SQLite WAL",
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
              createdAtMs: baseTs - DEFAULT_FOLLOWUP_AGING_MS - 10_000,
              id: fuAged,
              magnitude: "S",
              title: `Aged followup ${slug}`,
            });

            // At nowMs = baseTs + 10_000:
            // - recTask has bucket 0 (first despite zzz name & newest timestamp)
            // - fuAged aged >= DEFAULT_FOLLOWUP_AGING_MS -> promoted to bucket 1 with oldest createdAtMs (second)
            // - dfOld has bucket 1, createdAtMs = baseTs + 1000 (third, BEFORE alphabetically earlier fuFresh!)
            // - resNewer has bucket 1, createdAtMs = baseTs + 2000 (fourth)
            // - fuFresh stays bucket 2 (last despite aaa prefix!)
            const ordered = await queryClaimableWork(
              h.session,
              baseTs + 10_000
            );
            expect(ordered.map((c) => c.taskId)).toEqual([
              recTask,
              fuAged,
              dfOld,
              resNewer,
              fuFresh,
            ]);

            // claimNextClaimableWork honors the exact anti-starvation order
            const firstClaim = await claimNextClaimableWork(h.session, {
              agentId: "w-1",
              nowMs: baseTs + 10_000,
              ttlMs: 60_000,
            });
            expect(firstClaim?.taskId).toBe(recTask);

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
