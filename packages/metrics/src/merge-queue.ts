// Generated from specs/metrics/merge-queue.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Zuul-style fenced speculative merge-queue conductor with TCP-AIMD adaptive batching, disjoint path selection, binary bisection, and compute-slot admission.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] nextAimdWindow is always bounded in [1, max(1, maxWindow)] (proved: true, proof/valid?: true)
 * - [prove] nextAimdWindow uses fast-path window 1 whenever queueDepth <= 1 (proved: true, proof/valid?: true)
 * - [prove] bisectMidpoint strictly splits every batch of length >= 2 into two non-empty halves (proved: true, proof/valid?: true)
 */

import type { LionRuntimeSession } from "../../cli/src/mcp.ts";
import { withComputeSlot } from "./compute-slots.ts";
import { classifyMergeCommitFailure } from "./merge-queue-lock-kernel.ts";
import { enqueueMergeItem, pathsOverlap } from "./work-queue.ts";

export interface MergeQueueCandidate {
  readonly baseSha: string;
  readonly branch: string;
  readonly epoch: number;
  readonly headSha: string;
  readonly id: string;
  readonly touchedPaths: readonly string[];
}

export interface MergeBatchValidationResult {
  readonly error?: string;
  readonly ok: boolean;
}

export interface RejectedMergeItem {
  readonly item: MergeQueueCandidate;
  readonly reason: string;
}

export interface DisjointBatchSelection {
  readonly batch: readonly MergeQueueCandidate[];
  readonly deferred: readonly MergeQueueCandidate[];
  readonly rejectedStale: readonly RejectedMergeItem[];
}

export interface MergeCycleOptions {
  readonly currentWindow?: number;
  readonly drainAll?: boolean;
  readonly isIgnoredPath?: (path: string) => boolean;
  readonly maxSlots?: number;
  readonly maxWindow?: number;
  readonly minEpoch?: number;
  readonly onBatchMerged?: (batch: readonly MergeQueueCandidate[]) => Promise<void>;
  readonly onItemRejected?: (item: MergeQueueCandidate, reason: string) => Promise<void>;
  readonly recordStatusOverride?: (item: MergeQueueCandidate, status: "bisected" | "merged" | "queued" | "rejected" | "testing") => Promise<void>;
  readonly session?: LionRuntimeSession;
  readonly slotDir?: string;
}

export interface MergeCycleResult {
  readonly batchSize: number;
  readonly bisectionSteps: number;
  readonly deferred: readonly MergeQueueCandidate[];
  readonly merged: readonly MergeQueueCandidate[];
  readonly nextWindow: number;
  readonly rejected: readonly RejectedMergeItem[];
  readonly validationsRun: number;
}

export const DEFAULT_MAX_MERGE_WINDOW: number = 8;

/** TCP-AIMD merge batch window: fast-path 1 at queueDepth <= 1, +1 additive increase on pass up to maxWindow, /2 multiplicative backoff on failure. */
export const nextAimdWindow = (currentWindow: number, passed: boolean, maxWindow: number, queueDepth: number): number => {
  if (queueDepth <= 1) {
    return 1;
  }
  const cap = maxWindow > 1 ? maxWindow : 1;
  const clampedLow = currentWindow > 1 ? currentWindow : 1;
  const cur = clampedLow < cap ? clampedLow : cap;
  if (passed) {
    if ((cur + 1) < cap) {
      return cur + 1;
    }
    return cap;
  }
  const half = Math.floor((cur / 2));
  if (half > 1) {
    return half;
  }
  return 1;
};

/** Midpoint index splitting a failing merge batch of length >= 2 into two non-empty halves. */
export const bisectMidpoint = (length: number): number => {
  const half = Math.floor((length / 2));
  if (half > 1) {
    return half;
  }
  return 1;
};

const candidatesOverlap = (a: MergeQueueCandidate, b: MergeQueueCandidate, isIgnoredPath?: (path: string) => boolean): boolean => {
  for (const pa of a.touchedPaths) {
    if ((isIgnoredPath !== undefined) && isIgnoredPath(pa)) {
      continue;
    }
    for (const pb of b.touchedPaths) {
      if ((isIgnoredPath !== undefined) && isIgnoredPath(pb)) {
        continue;
      }
      if (pathsOverlap(pa, pb)) {
        return true;
      }
    }
  }
  return false;
};

/** Greedily selects up to windowSize pairwise path-disjoint merge candidates while rejecting zombie items below minEpoch and optionally ignoring regenerable/semantically-mergeable paths. */
export const selectDisjointBatch = (candidates: readonly MergeQueueCandidate[], windowSize: number, minEpoch = 1, isIgnoredPath?: (path: string) => boolean): DisjointBatchSelection => {
  const limit = Math.max(1, Math.floor(windowSize));
  const batch: MergeQueueCandidate[] = [];
  const deferred: MergeQueueCandidate[] = [];
  const rejectedStale: RejectedMergeItem[] = [];
  for (const item of candidates) {
    if (item.epoch < minEpoch) {
      {
        rejectedStale.push({ item, "reason": `stale-epoch:${item.epoch}<${minEpoch}` });
        continue;
      }
    }
    if (batch.length >= limit) {
      {
        deferred.push(item);
        continue;
      }
    }
    let conflict = false;
    for (const chosen of batch) {
      if (candidatesOverlap(chosen, item, isIgnoredPath)) {
        {
          conflict = true;
          break;
        }
      }
    }
    if (conflict) {
      deferred.push(item);
    } else {
      batch.push(item);
    }
  }
  return { batch, deferred, rejectedStale };
};

/** Splits a batch of length >= 2 into two non-empty halves for binary culprit isolation. */
export const bisectBatch = <T>(items: readonly T[]): readonly [readonly T[], readonly T[]] => {
  const mid = bisectMidpoint(items.length);
  return [items.slice(0, mid), items.slice(mid)] as readonly [readonly T[], readonly T[]];
};

const recordStatus = async (options: MergeCycleOptions, item: MergeQueueCandidate, status: "bisected" | "merged" | "queued" | "rejected" | "testing"): Promise<void> => {
  if (options.recordStatusOverride !== undefined) {
    {
      await options.recordStatusOverride(item, status);
      return;
    }
  }
  if (options.session !== undefined) {
    await enqueueMergeItem(options.session, { "baseSha": item.baseSha, "branch": item.branch, "epoch": item.epoch, "headSha": item.headSha, "id": item.id, status });
  }
};

/** Executes one fenced speculative merge-queue cycle (or drains all deferred sub-batches when drainAll is true) with disjoint batching, AIMD windowing, binary bisection, and optional compute-slot admission. */
export const runSpeculativeMergeCycle = async (candidates: readonly MergeQueueCandidate[], validator: (batch: readonly MergeQueueCandidate[]) => Promise<MergeBatchValidationResult>, options: MergeCycleOptions = {  }): Promise<MergeCycleResult> => {
  const maxWindow = Math.max(1, (options.maxWindow ?? DEFAULT_MAX_MERGE_WINDOW));
  const minEpoch = options.minEpoch ?? 1;
  const drainAll = options.drainAll === true;
  let remaining: readonly MergeQueueCandidate[] = candidates;
  let currentWindow: number = options.currentWindow ?? 1;
  const merged: MergeQueueCandidate[] = [];
  const rejected: RejectedMergeItem[] = [];
  let validationsRun: number = 0;
  let bisectionSteps: number = 0;
  let totalBatchSize: number = 0;
  let nextWindow: number = 1;
  let iterations: number = 0;
  while ((iterations === 0) || (drainAll && (remaining.length > 0))) {
    {
      iterations += 1;
      const effectiveWindow = remaining.length <= 1 ? 1 : Math.max(1, Math.min(maxWindow, currentWindow));
      const selected = selectDisjointBatch(remaining, effectiveWindow, minEpoch, options.isIgnoredPath);
      for (const stale of selected.rejectedStale) {
        {
          rejected.push(stale);
          await recordStatus(options, stale.item, "rejected");
          if (options.onItemRejected !== undefined) {
            await options.onItemRejected(stale.item, stale.reason);
          }
        }
      }
      remaining = selected.deferred;
      if (selected.batch.length === 0) {
        {
          nextWindow = 1;
          break;
        }
      }
      totalBatchSize += selected.batch.length;
      let topBatchPassed = true;
      const runSubBatch = async (subBatch: readonly MergeQueueCandidate[], isTop: boolean) => {
  for (const item of subBatch) {
    await recordStatus(options, item, "testing");
  }
  validationsRun += 1;
  const verdict = await validator(subBatch);
  let commitError: string | undefined = undefined;
  if (verdict.ok) {
    {
      if (options.onBatchMerged !== undefined) {
        try {
          await options.onBatchMerged(subBatch);
        } catch (mergeErr) {
          commitError = mergeErr instanceof Error ? mergeErr.message : String(mergeErr);
        }
      }
      if (commitError === undefined) {
        {
          for (const item of subBatch) {
            merged.push(item);
            await recordStatus(options, item, "merged");
          }
          return;
        }
      }
    }
  }
  if (isTop) {
    topBatchPassed = false;
  }
  if (classifyMergeCommitFailure(subBatch.length) === "reject_single") {
    {
      const culprit = subBatch[0];
      if (culprit !== undefined) {
        {
          const reason = commitError ?? (verdict.error ?? "validation-failed");
          rejected.push({ "item": culprit, reason });
          await recordStatus(options, culprit, "rejected");
          if (options.onItemRejected !== undefined) {
            await options.onItemRejected(culprit, reason);
          }
        }
      }
      return;
    }
  }
  bisectionSteps += 1;
  for (const item of subBatch) {
    await recordStatus(options, item, "bisected");
  }
  const halves = bisectBatch(subBatch);
  await runSubBatch(halves[0], false);
  return await runSubBatch(halves[1], false);
};
      if (options.slotDir === undefined) {
        await runSubBatch(selected.batch, true);
      } else {
        await withComputeSlot(options.slotDir, (async () => await runSubBatch(selected.batch, true)), (options.maxSlots === undefined ? { "label": "merge-queue" } : { "label": "merge-queue", "maxSlots": options.maxSlots }));
      }
      nextWindow = nextAimdWindow(effectiveWindow, topBatchPassed, maxWindow, (selected.deferred.length + selected.batch.length));
      currentWindow = nextWindow;
    }
  }
  return { "batchSize": totalBatchSize, bisectionSteps, "deferred": remaining, merged, nextWindow, rejected, validationsRun };
};
