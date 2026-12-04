import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { LionRuntimeSession } from "../../../cli/src/mcp.ts";
import {
  bisectBatch,
  bisectMidpoint,
  type MergeQueueCandidate,
  nextAimdWindow,
  runSpeculativeMergeCycle,
  selectDisjointBatch,
} from "../merge-queue.ts";
import { REPOSITORY } from "../sources.ts";
import { pathsOverlap } from "../work-queue.ts";

const WORK_QUEUE_ONTOLOGY = JSON.parse(
  readFileSync(join(REPOSITORY, "policy/work-queue.json"), "utf8")
) as unknown;

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const makeCandidate = (
  idx: number,
  paths: readonly string[],
  epoch = 1
): MergeQueueCandidate => ({
  baseSha: "base000",
  branch: `feat/task-${idx}`,
  epoch,
  headSha: `head${idx}`,
  id: `m-${idx}`,
  touchedPaths: paths,
});

describe("Zuul-style speculative merge-queue conductor", () => {
  it.prop(
    "nextAimdWindow and bisectMidpoint satisfy AIMD bounds, fast-path, and split invariants",
    {
      cur: intBetween(-2, 32),
      depth: intBetween(0, 20),
      maxWin: intBetween(1, 16),
      n: intBetween(2, 64),
    },
    ({ cur, depth, maxWin, n }) => {
      const up = nextAimdWindow(cur, true, maxWin, depth);
      const down = nextAimdWindow(cur, false, maxWin, depth);
      expect(up).toBeGreaterThanOrEqual(1);
      expect(up).toBeLessThanOrEqual(maxWin);
      expect(down).toBeGreaterThanOrEqual(1);
      expect(down).toBeLessThanOrEqual(maxWin);
      if (depth <= 1) {
        expect(up).toBe(1);
        expect(down).toBe(1);
      } else {
        const clampedCur = Math.max(1, Math.min(maxWin, cur));
        expect(up).toBe(Math.min(maxWin, clampedCur + 1));
        expect(down).toBe(Math.max(1, Math.floor(clampedCur / 2)));
        expect(down).toBeLessThanOrEqual(clampedCur);
      }

      const mid = bisectMidpoint(n);
      expect(mid).toBeGreaterThanOrEqual(1);
      expect(mid).toBeLessThan(n);
      const arr = Array.from({ length: n }, (_, i) => i);
      const [left, right] = bisectBatch(arr);
      expect(left.length).toBe(mid);
      expect(right.length).toBe(n - mid);
      expect([...left, ...right]).toEqual(arr);
    }
  );

  it.prop(
    "selectDisjointBatch enforces pairwise path disjointness, window cap, epoch fencing, and partition conservation",
    {
      epochs: Arbitrary.schema(
        Schema.Array(
          Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: 0 }))
        ).check(Schema.isMinLength(1), Schema.isMaxLength(10))
      ),
      minEpoch: intBetween(1, 3),
      windowSize: intBetween(1, 8),
    },
    ({ epochs, minEpoch, windowSize }) => {
      const candidates = epochs.map((ep, idx) =>
        makeCandidate(idx, [`packages/pkg-${idx % 4}/file-${idx}.ts`], ep)
      );
      const sel = selectDisjointBatch(candidates, windowSize, minEpoch);
      expect(sel.batch.length).toBeLessThanOrEqual(windowSize);
      expect(
        sel.batch.length + sel.deferred.length + sel.rejectedStale.length
      ).toBe(candidates.length);
      for (const stale of sel.rejectedStale) {
        expect(stale.item.epoch).toBeLessThan(minEpoch);
      }
      for (let i = 0; i < sel.batch.length; i++) {
        const a = sel.batch[i];
        if (a === undefined) {
          continue;
        }
        expect(a.epoch).toBeGreaterThanOrEqual(minEpoch);
        for (let j = i + 1; j < sel.batch.length; j++) {
          const b = sel.batch[j];
          if (b === undefined) {
            continue;
          }
          for (const pa of a.touchedPaths) {
            for (const pb of b.touchedPaths) {
              expect(pathsOverlap(pa, pb)).toBe(false);
            }
          }
        }
      }
    }
  );

  it.effect.prop(
    "binary bisection isolates any single failing culprit while merging all innocent items and updating work/merge_item",
    {
      count: intBetween(2, 8),
      culpritSeed: intBetween(0, 100),
    },
    ({ count, culpritSeed }) =>
      Effect.promise(async () => {
        const culpritIdx = culpritSeed % count;
        const culpritId = `m-${culpritIdx}`;
        const candidates = Array.from({ length: count }, (_, idx) =>
          makeCandidate(idx, [`packages/mod-${idx}/index.ts`], 2)
        );
        // Add one zombie stale-epoch candidate to verify fencing
        const zombie = makeCandidate(99, ["packages/zombie/index.ts"], 1);

        const session = await Effect.runPromise(LionRuntimeSession.create({}));
        await Effect.runPromise(session.commit(WORK_QUEUE_ONTOLOGY));
        const slotDir = mkdtempSync(join(tmpdir(), "lion-merge-slots-"));
        const regenBatches: number[] = [];

        try {
          const result = await runSpeculativeMergeCycle(
            [...candidates, zombie],
            (batch) => {
              const hasCulprit = batch.some((item) => item.id === culpritId);
              return Promise.resolve(
                hasCulprit
                  ? { error: `fault-in-${culpritId}`, ok: false }
                  : { ok: true }
              );
            },
            {
              currentWindow: count,
              maxSlots: 2,
              maxWindow: 8,
              minEpoch: 2,
              onBatchMerged: (batch) => {
                regenBatches.push(batch.length);
                return Promise.resolve();
              },
              session,
              slotDir,
            }
          );

          expect(result.merged.map((m) => m.id).sort()).toEqual(
            candidates
              .filter((c) => c.id !== culpritId)
              .map((c) => c.id)
              .sort()
          );
          expect(result.rejected.map((r) => r.item.id).sort()).toEqual(
            [culpritId, zombie.id].sort()
          );
          expect(result.bisectionSteps).toBeGreaterThanOrEqual(1);
          expect(result.nextWindow).toBe(Math.max(1, Math.floor(count / 2)));
          expect(regenBatches.reduce((a, b) => a + b, 0)).toBe(count - 1);

          // Verify Project DB work/merge_item status matches outcomes
          const rows = (
            await Effect.runPromise(
              session.evalReadOnly([
                "query",
                ["work/merge_item", "?id", "?_", "?_", "?_", "?_", "?status"],
              ])
            )
          ).value as readonly {
            readonly id: string;
            readonly status: string;
          }[];
          const statusById = new Map(rows.map((r) => [r.id, r.status]));
          expect(statusById.get(culpritId)).toBe("rejected");
          expect(statusById.get(zombie.id)).toBe("rejected");
          for (const okItem of result.merged) {
            expect(statusById.get(okItem.id)).toBe("merged");
          }
        } finally {
          rmSync(slotDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 15 } }
  );
});
