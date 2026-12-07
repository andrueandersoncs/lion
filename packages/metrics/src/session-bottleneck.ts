// Generated from specs/metrics/session-bottleneck.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified post-session slowest-aspect selector and zero-click optimization enqueuer (AGENTS.md Goal #14): ensures after every completed session (interactive Stop hook, worker, merge-queue, research, or Conductor drain), its strict slowest measured aspect is automatically queued in work/task with full provenance, active-task deduplication, monotonic -r<N> post-done re-triggering, and anti-self-recursion termination.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldQueueSessionSlowestAspect blocks sub-floor, active-duplicate, pre-done stale, and self-recursing sessions (proved: true, proof/valid?: true)
 * - [prove] shouldQueueSessionSlowestAspect ALWAYS queues every novel non-trivial completed session (even below static SLA ceilings) (proved: true, proof/valid?: true)
 * - [prove] shouldPreferGranularPhase never allows aggregate total row to shadow granular session phases (proved: true, proof/valid?: true)
 * - [prove] shouldAdvanceSlowestCandidate strictly selects any candidate with higher duration (proved: true, proof/valid?: true)
 * - [prove] shouldAdvanceSlowestCandidate never replaces a slower phase with a faster phase (proved: true, proof/valid?: true)
 */

import { type CoordSessionCompletionInput, type CoordSessionCompletionRecord, type CoordSessionPhaseSample, type LionRuntimeSession, markCoordSessionCompletionEnqueued, readCoordSessionCompletions, recordCoordSessionCompletion } from "@lionlang/cli/runtime";
import { normalizeBranchSlug } from "./merge-queue-recovery.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { enqueueWorkTask, queryRows } from "./work-queue.ts";

export interface SessionBottleneckDrainReport {
  readonly deduplicated: number;
  readonly enqueuedTaskIds: readonly string[];
  readonly processed: number;
  readonly skippedFast: number;
  readonly skippedSelf: number;
}

export interface SessionFinalizeReport {
  readonly completion: CoordSessionCompletionRecord | undefined;
  readonly drain: SessionBottleneckDrainReport;
}

export const MIN_SESSION_BOTTLENECK_MS: number = 1000;

export const MAX_SESSION_BOTTLENECKS_PER_DRAIN: number = 3;

const REV_SUFFIX_DIGITS_RE = /^[0-9]+$/;

export const ENUMERATED_SESSION_COMPLETION_BOUNDARIES: readonly string[] = ["conductor_drain", "interactive_hook", "merge_queue_session", "research_session", "worker_session"];

/** Returns true iff a completed session's slowest aspect should automatically enqueue an optimization task: meets non-triviality floor, has no active task for that aspect, completed after any prior done optimization, and is not self-recursing on the same aspect. */
export const shouldQueueSessionSlowestAspect = (slowestDurationMs: number, minMs: number, hasActiveTask: boolean, hasFreshCompletionAfterDone: boolean, isSelfOptimizingSameAspect: boolean): boolean =>
  (minMs > 0) && (slowestDurationMs >= minMs) && !(hasActiveTask) && hasFreshCompletionAfterDone && !(isSelfOptimizingSameAspect);

/** Returns true iff a candidate phase should be eligible for slowest-aspect selection (excludes aggregate total rows whenever any granular phase was measured). */
export const shouldPreferGranularPhase = (candIsTotal: boolean, hasGranularPhase: boolean): boolean =>
  !((candIsTotal && hasGranularPhase));

/** Strict deterministic argmax comparison with lexicographical tie-breaking so the slowest aspect is uniquely determined regardless of sample insertion order. */
export const shouldAdvanceSlowestCandidate = (candMs: number, bestMs: number, candTieBeforeBest: boolean): boolean =>
  (candMs > bestMs) || ((candMs === bestMs) && candTieBeforeBest);

/** Selects the strict slowest measured phase of a session (excluding aggregate total rows whenever granular phases exist, with deterministic tie-breaking). */
export const selectSlowestSessionPhase = (samples: readonly CoordSessionPhaseSample[]): CoordSessionPhaseSample | undefined => {
  const pos = samples.filter(((s) => Number.isFinite(s.durationMs) && (s.durationMs > 0)));
  if (pos.length === 0) {
    return undefined;
  }
  const hasGranular = pos.some(((s) => s.phase !== "total"));
  let best: CoordSessionPhaseSample | undefined = undefined;
  for (const cand of pos) {
    {
      if (!(shouldPreferGranularPhase((cand.phase === "total"), hasGranular))) {
        continue;
      }
      if (best === undefined) {
        best = cand;
      } else {
        const candKey = `${cand.loopKind}:${cand.phase}`;
        const bestKey = `${best.loopKind}:${best.phase}`;
        if (shouldAdvanceSlowestCandidate(cand.durationMs, best.durationMs, (candKey.localeCompare(bestKey) < 0))) {
          best = cand;
        }
      }
    }
  }
  return best;
};

/** Builds the canonical deterministic speed-<loop>-<phase>[-r<N>] task ID for a session's slowest aspect. */
export const buildSessionBottleneckTaskId = (loopKind: string, phase: string, doneCount = 0): string => {
  const slug = (normalizeBranchSlug(`${loopKind}-${phase}`)).slice(0, 36);
  const base = `speed-${slug.length > 0 ? slug : "session"}`;
  if (doneCount <= 0) {
    return base;
  }
  return `${base}-r${doneCount + 1}`;
};

/** Returns true iff the completing session was already executing an optimization task for the exact same slowest aspect (prevents infinite self-requeue recursion). */
export const isSelfOptimizingAspectTask = (sessionTaskId: string, baseId: string): boolean => {
  const trimmed = sessionTaskId.trim();
  if (trimmed.length === 0) {
    return false;
  }
  return (trimmed === baseId) || trimmed.startsWith(`${baseId}-r`);
};

/** Drains pending lion_session_completions into work/task + work/task_provenance (traced to iteration-speed-fast) with active-task deduplication, monotonic -r<N> post-done re-triggering, and anti-self-recursion termination. */
export const drainPendingSessionBottlenecksOnSession = async (session: LionRuntimeSession, storePath: string): Promise<SessionBottleneckDrainReport> => {
  const pending = readCoordSessionCompletions(storePath, 50, true);
  const enqueuedTaskIds = [] as string[];
  let deduplicated: number = 0;
  let skippedFast: number = 0;
  let skippedSelf: number = 0;
  if (pending.length === 0) {
    return { "deduplicated": 0, enqueuedTaskIds, "processed": 0, "skippedFast": 0, "skippedSelf": 0 };
  }
  const allTasks = await queryRows(session, ["query", ["work/task", "?id", "?_t", "?_m", "?status", "?at"]]);
  const activeByBase = new Map<string, string>();
  const doneCountByBase = new Map<string, number>();
  const latestDoneByBase = new Map<string, number>();
  for (const row of allTasks) {
    {
      const rid = String((row["id"] ?? ""));
      if (!(rid.startsWith("speed-"))) {
        continue;
      }
      const rIdx = rid.lastIndexOf("-r");
      const base = (rIdx > 6) && REV_SUFFIX_DIGITS_RE.test(rid.slice((rIdx + 2))) ? rid.slice(0, rIdx) : rid;
      const st = String((row["status"] ?? ""));
      const atMs = Number((row["at"] ?? 0));
      if (st === "done") {
        doneCountByBase.set(base, ((doneCountByBase.get(base) ?? 0) + 1));
        if (atMs > (latestDoneByBase.get(base) ?? 0)) {
          latestDoneByBase.set(base, atMs);
        }
      } else {
        activeByBase.set(base, rid);
      }
    }
  }
  let processed: number = 0;
  for (const comp of pending) {
    {
      const baseId = buildSessionBottleneckTaskId(comp.slowestLoop, comp.slowestPhase, 0);
      const isSelf = isSelfOptimizingAspectTask(comp.taskId, baseId);
      const activeId = activeByBase.get(baseId);
      const hasActive = activeId !== undefined;
      const doneCount = doneCountByBase.get(baseId) ?? 0;
      const latestDone = latestDoneByBase.get(baseId) ?? 0;
      const hasFresh = (doneCount === 0) || (comp.completedAtMs > latestDone);
      if (comp.slowestDurationMs < MIN_SESSION_BOTTLENECK_MS) {
        markCoordSessionCompletionEnqueued(storePath, comp.completionId, "skipped:fast");
        skippedFast += 1;
        processed += 1;
        continue;
      }
      if (isSelf) {
        markCoordSessionCompletionEnqueued(storePath, comp.completionId, "skipped:self");
        skippedSelf += 1;
        processed += 1;
        continue;
      }
      if (hasActive) {
        markCoordSessionCompletionEnqueued(storePath, comp.completionId, `dedup:${activeId ?? baseId}`);
        deduplicated += 1;
        processed += 1;
        continue;
      }
      if (!(hasFresh)) {
        markCoordSessionCompletionEnqueued(storePath, comp.completionId, "dedup:pre-done-stale");
        deduplicated += 1;
        processed += 1;
        continue;
      }
      if (enqueuedTaskIds.length >= MAX_SESSION_BOTTLENECKS_PER_DRAIN) {
        break;
      }
      if (!(shouldQueueSessionSlowestAspect(comp.slowestDurationMs, MIN_SESSION_BOTTLENECK_MS, hasActive, hasFresh, isSelf))) {
        continue;
      }
      const nextId = buildSessionBottleneckTaskId(comp.slowestLoop, comp.slowestPhase, doneCount);
      const secTenth = Math.round((comp.slowestDurationMs / 100)) / 10;
      const aspect = `${comp.slowestLoop}:${comp.slowestPhase}`;
      const brLabel = comp.branch.length > 0 ? comp.branch : "main";
      await enqueueWorkTask(session, { "createdAtMs": Date.now(), "id": nextId, "magnitude": "M", "provenance": { "enqueuedBy": "session-bottleneck-conductor", "goalId": "iteration-speed-fast", "originKind": "metric_hill_climb", "originRef": `session:${comp.sessionKind}:${comp.sessionId}`, "rationale": `Completed ${comp.sessionKind} (${comp.sessionId} on ${brLabel}) spent ${secTenth}s in its slowest aspect ${aspect}` }, "title": `Optimize slowest session aspect ${aspect} (${secTenth}s in ${comp.sessionKind}) [qa:auto]` });
      markCoordSessionCompletionEnqueued(storePath, comp.completionId, nextId);
      activeByBase.set(baseId, nextId);
      enqueuedTaskIds.push(nextId);
      processed += 1;
    }
  }
  return { deduplicated, enqueuedTaskIds, processed, skippedFast, skippedSelf };
};

/** Fail-open one-call post-session hook on an already-open LionRuntimeSession: records the slowest aspect in lion_session_completions and drains pending bottlenecks with zero extra WAL replay. */
export const finalizeAndQueueSessionSlowestAspectOnSession = async (session: LionRuntimeSession, storePath: string, input: CoordSessionCompletionInput): Promise<SessionFinalizeReport> => {
  let completion: CoordSessionCompletionRecord | undefined = undefined;
  try {
    completion = recordCoordSessionCompletion(storePath, input);
  } catch (_recErr) {
    undefined;
  }
  try {
    const drain = await drainPendingSessionBottlenecksOnSession(session, storePath);
    return { completion, drain };
  } catch (_drainErr) {
    return { completion, "drain": { "deduplicated": 0, "enqueuedTaskIds": ([] as string[]), "processed": 0, "skippedFast": 0, "skippedSelf": 0 } };
  }
};

/** Fail-open one-call post-session hook: records the slowest aspect of the completed session in lion_session_completions and immediately drains pending session bottlenecks into work/task. */
export const finalizeAndQueueSessionSlowestAspect = async (repoRoot: string, storePath: string | undefined, input: CoordSessionCompletionInput): Promise<SessionFinalizeReport> => {
  const effectiveStorePath = storePath ?? resolveSharedProjectDbPath(repoRoot);
  let completion: CoordSessionCompletionRecord | undefined = undefined;
  try {
    completion = recordCoordSessionCompletion(effectiveStorePath, input);
  } catch (_recErr) {
    undefined;
  }
  try {
    const drain = await withSharedQueueRetry(repoRoot, effectiveStorePath, (async (h: SharedQueueSessionHandle) => await drainPendingSessionBottlenecksOnSession(h.session, effectiveStorePath)));
    return { completion, drain };
  } catch (_drainErr) {
    return { completion, "drain": { "deduplicated": 0, "enqueuedTaskIds": ([] as string[]), "processed": 0, "skippedFast": 0, "skippedSelf": 0 } };
  }
};
