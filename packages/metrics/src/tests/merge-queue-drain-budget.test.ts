import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  type MergeQueueCandidate,
  runSpeculativeMergeCycle,
} from "../merge-queue.ts";
import { compareMergeCandidatePriority } from "../merge-queue-cli-helpers.ts";
import { buildOpsAutoLandSpawnArgs } from "../ops-server-helpers.ts";
import { collectRejectedBranchHeads } from "../ops-zero-click-autonomy.ts";
import {
  acquireSharedMergeLockBlocking,
  hasLiveMergeLockWaiter,
} from "../shared-merge-lock.ts";

const candidate = (i: number, epoch = 1): MergeQueueCandidate => ({
  baseSha: "base",
  branch: `worker/task-${i}-e${epoch}`,
  epoch,
  headSha: `head${i}`,
  id: `mq-task-${i}-e${epoch}`,
  touchedPaths: [`packages/p${i}/file.ts`],
});

describe("merge queue drains within a time budget and never starves fresh work", () => {
  it.effect.prop(
    "drainAll keeps landing batches until the queue is empty, while an exhausted drainBudgetMs stops after the first window",
    {
      count: Schema.Int.check(Schema.isBetween({ maximum: 30, minimum: 3 })),
      window: Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 1 })),
    },
    ({ count, window }) =>
      Effect.promise(async () => {
        const cands = Array.from({ length: count }, (_, i) => candidate(i));
        const pass = () => Promise.resolve({ ok: true });
        const full = await runSpeculativeMergeCycle(cands, pass, {
          currentWindow: window,
          drainAll: true,
          maxWindow: window,
        });
        expect(full.merged.length).toBe(count);
        expect(full.deferred.length).toBe(0);

        const budgeted = await runSpeculativeMergeCycle(cands, pass, {
          currentWindow: window,
          drainAll: true,
          drainBudgetMs: 0,
          maxWindow: window,
        });
        expect(budgeted.merged.length).toBe(Math.min(window, count));
        expect(budgeted.merged.length + budgeted.deferred.length).toBe(count);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "a retried candidate (higher epoch) sorts behind every fresher candidate regardless of how far behind main either is",
    {
      fresh: Schema.Int.check(Schema.isBetween({ maximum: 3, minimum: 1 })),
      extra: Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: 1 })),
      freshBehind: Schema.Int.check(
        Schema.isBetween({ maximum: 500, minimum: 0 })
      ),
      retriedBehind: Schema.Int.check(
        Schema.isBetween({ maximum: 500, minimum: 0 })
      ),
    },
    ({ fresh, extra, freshBehind, retriedBehind }) => {
      const retried = fresh + extra;
      expect(
        compareMergeCandidatePriority(
          false,
          retried,
          retriedBehind,
          "a",
          false,
          fresh,
          freshBehind,
          "z"
        )
      ).toBe(1);
      expect(
        compareMergeCandidatePriority(
          false,
          fresh,
          freshBehind,
          "z",
          false,
          retried,
          retriedBehind,
          "a"
        )
      ).toBe(-1);
    }
  );

  it("Mission Control spawns bounded drains instead of single-window merge-queue runs", () => {
    const args = buildOpsAutoLandSpawnArgs(
      "/nonexistent-repo",
      [],
      false,
      undefined
    );
    expect(args).toContain("packages/metrics/merge-queue.ts");
    expect(args).not.toContain("--no-drain-all");
  });
});

describe("orphan-branch sweep never re-queues a branch at a head the merge queue already rejected", () => {
  it.prop(
    "collectRejectedBranchHeads holds exactly the branch@head pairs of rejected items",
    {
      items: Schema.Array(
        Schema.Struct({
          branch: Schema.String.check(Schema.isMaxLength(8)),
          headSha: Schema.String.check(Schema.isMaxLength(8)),
          status: Schema.Literals([
            "queued",
            "testing",
            "bisected",
            "merged",
            "rejected",
          ]),
        })
      ).check(Schema.isMaxLength(20)),
    },
    ({ items }) => {
      const heads = collectRejectedBranchHeads(items);
      for (const it of items) {
        if (it.status === "rejected") {
          expect(heads.has(`${it.branch}@${it.headSha}`)).toBe(true);
        }
      }
      for (const key of heads) {
        expect(
          items.some(
            (it) =>
              it.status === "rejected" && `${it.branch}@${it.headSha}` === key
          )
        ).toBe(true);
      }
    }
  );
});

describe("the merge queue hands the merge lock to a waiting merge-main between batches", () => {
  it.effect.prop(
    "a drain stops after its first window whenever an interactive landing is waiting, and drains everything when none is",
    {
      count: Schema.Int.check(Schema.isBetween({ maximum: 24, minimum: 3 })),
      window: Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 1 })),
    },
    ({ count, window }) =>
      Effect.promise(async () => {
        const cands = Array.from({ length: count }, (_, i) => candidate(i));
        const pass = () => Promise.resolve({ ok: true });
        const yielded = await runSpeculativeMergeCycle(cands, pass, {
          currentWindow: window,
          drainAll: true,
          maxWindow: window,
          shouldYield: () => true,
        });
        expect(yielded.merged.length).toBe(Math.min(window, count));
        expect(yielded.merged.length + yielded.deferred.length).toBe(count);
        const full = await runSpeculativeMergeCycle(cands, pass, {
          currentWindow: window,
          drainAll: true,
          maxWindow: window,
          shouldYield: () => false,
        });
        expect(full.merged.length).toBe(count);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "waiter PID files count only live processes, dead ones are pruned, and a merge-main that gives up leaves no waiter behind",
    {
      deadPid: Schema.Int.check(
        Schema.isBetween({ maximum: 4_000_000, minimum: 3_000_000 })
      ),
    },
    ({ deadPid }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-merge-waiters-"));
      const lockPath = join(dir, "project.sqlite.merge.lock");
      try {
        expect(hasLiveMergeLockWaiter(lockPath)).toBe(false);
        mkdirSync(`${lockPath}.waiters`, { recursive: true });
        writeFileSync(join(`${lockPath}.waiters`, String(deadPid)), "");
        expect(hasLiveMergeLockWaiter(lockPath)).toBe(false);
        expect(readdirSync(`${lockPath}.waiters`)).toEqual([]);
        writeFileSync(join(`${lockPath}.waiters`, String(process.pid)), "");
        expect(hasLiveMergeLockWaiter(lockPath)).toBe(true);
        rmSync(join(`${lockPath}.waiters`, String(process.pid)));
        writeFileSync(
          lockPath,
          JSON.stringify({
            holder: "merge-queue",
            pid: process.ppid,
            startedAtMs: Date.now(),
          })
        );
        const handle = acquireSharedMergeLockBlocking({
          holder: "merge-main",
          lockPath,
          pollMs: 5,
          waitMs: 20,
        });
        expect(handle.acquired).toBe(false);
        expect(
          existsSync(join(`${lockPath}.waiters`, String(process.pid)))
        ).toBe(false);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );
});
