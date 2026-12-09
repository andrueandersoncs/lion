// Generated from specs/metrics/post-landing-closure.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Universal depth<=1 post-landing closure, QA-capture planning, and automatic velocity-bottleneck hill-climbing for every landed branch.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldRunPostLandingClosureForLanding triggers iff not dryRun and mergedCount > 0 (proved: true, proof/valid?: true)
 * - [prove] shouldAutoEnqueueVelocityBottleneck is strictly idempotent when alreadyExists=true (proved: true, proof/valid?: true)
 * - [prove] shouldAutoEnqueueVelocityBottleneck suppresses fast, unmeasured, or minor phases (proved: true, proof/valid?: true)
 * - [prove] shouldAutoEnqueueVelocityBottleneck fires for every novel below-SLA bottleneck (proved: true, proof/valid?: true)
 * - [prove] shouldAutoRequeueVelocityBottleneck never duplicates active tasks or stale pre-fix samples (proved: true, proof/valid?: true)
 * - [prove] shouldAutoRequeueVelocityBottleneck automatically re-triggers after completion on fresh slow samples (proved: true, proof/valid?: true)
 * - [prove] isRuntimeFeatureCodePath accepts runtime specs and packages while excluding internal metrics/history/site-runtime/examples specs and tests (proved: true, proof/valid?: true)
 * - [prove] isMaintenanceParentTaskId suppresses wire_up for ceiling-split, repair, and consolidation tasks while preserving feature tasks (proved: true, proof/valid?: true)
 */

import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import type { OpsIterationSpeedSummary } from "./iteration-speed-telemetry.ts";
import { canSpawnPostLandingTask } from "./ops-autonomy-kernel.ts";
import { enqueueWorkTask, queryRows, type WorkTaskOriginKind } from "./work-queue.ts";
import { normalizeBranchSlug } from "./merge-queue-recovery.ts";

export interface PostLandingCandidateTask {
  readonly goalId: string;
  readonly id: string;
  readonly magnitude: "S" | "M";
  readonly originKind: WorkTaskOriginKind;
  readonly rationale: string;
  readonly title: string;
}

export interface PostLandingClosureInput {
  readonly changedFiles: readonly string[];
  readonly commitSha: string;
  readonly diffText?: string | undefined;
  readonly parentTaskId: string;
  readonly requiresManualQa: boolean;
}

export interface PostLandingClosureReport {
  readonly enqueuedTaskIds: readonly string[];
  readonly skippedDerived: boolean;
}

const DERIVED_TASK_PREFIXES: readonly string[] = ["followup-", "reconcile-", "cleanup-", "wire-", "qa-capture-", "qa-fix-", "speed-"];

const TODO_ADDED_RE = /^\+[^+].*\b(?:TODO|FIXME|XXX)\b/m;

export const MAX_AUTO_VELOCITY_TASKS_PER_CYCLE: number = 2;

/** Returns true iff a non-dry-run merge cycle landed at least one branch (independent of useDb or branch naming). */
export const shouldRunPostLandingClosureForLanding = (dryRun: boolean, mergedCount: number): boolean =>
  !(dryRun) && (mergedCount > 0);

/** Returns true iff a slow iteration bottleneck should auto-enqueue a deduplicated metric_hill_climb task. */
export const shouldAutoEnqueueVelocityBottleneck = (loopScorePct: number, phaseSharePct: number, phaseP50Ms: number, alreadyExists: boolean): boolean =>
  !(alreadyExists) && (loopScorePct >= 0) && (loopScorePct < 85) && (phaseSharePct >= 25) && (phaseP50Ms >= 10_000);

/** Zero-click velocity re-trigger predicate: spawns when no active task exists and fresh telemetry after any prior completed fix still violates SLA (never requires a manual button click). */
export const shouldAutoRequeueVelocityBottleneck = (loopScorePct: number, phaseSharePct: number, phaseP50Ms: number, hasActiveTask: boolean, hasFreshPostDoneSample: boolean): boolean =>
  !(hasActiveTask) && hasFreshPostDoneSample && (loopScorePct >= 0) && (loopScorePct < 85) && (phaseSharePct >= 25) && (phaseP50Ms >= 10_000);

export const isDerivedPostLandingTaskId = (taskId: string): boolean => {
  const low = (taskId.trim()).toLowerCase();
  const stripped = low.startsWith("branch-") ? low.slice(7) : low;
  return DERIVED_TASK_PREFIXES.some(((prefix) => low.startsWith(prefix) || stripped.startsWith(prefix)));
};

/** Resolves the parent task id for any landed branch, synthesizing branch-<slug> for interactive/non-worker branches so closure never silently skips them. */
export const resolvePostLandingParentTaskId = (branch: string, extractedTaskId: string | undefined = undefined): string => {
  if ((extractedTaskId !== undefined) && ((extractedTaskId.trim()).length > 0)) {
    return extractedTaskId.trim();
  }
  const slug = (normalizeBranchSlug(branch)).slice(0, 40) || "main";
  return `branch-${slug}`;
};

/** Returns true iff filePath is a non-test runtime feature spec or runtime package source file (excluding internal tooling specs under specs/metrics, specs/history, specs/site-runtime, and specs/examples). */
export const isRuntimeFeatureCodePath = (filePath: string): boolean => {
  const isInternalSpec = (filePath).startsWith("specs/metrics/") || (filePath).startsWith("specs/history/") || (filePath).startsWith("specs/site-runtime/") || (filePath).startsWith("specs/examples/");
  const isRuntimeSource = ((filePath).startsWith("specs/") && !(isInternalSpec)) || (filePath).startsWith("packages/core/src/") || (filePath).startsWith("packages/cli/src/") || (filePath).startsWith("packages/repl/src/") || (filePath).startsWith("packages/agent/src/") || (filePath).startsWith("packages/ui/src/");
  return isRuntimeSource && !((filePath).includes("/tests/")) && !((filePath).endsWith(".test.ts"));
};

/** Returns true iff parentTaskId belongs to an internal ceiling-split, consolidation, unused-kernel-export retirement, or automated repair workflow that should not trigger Mission Control / AGENTS.md wire_up churn. */
export const isMaintenanceParentTaskId = (taskId: string): boolean => {
  const low = ((taskId).trim()).toLowerCase();
  const stripped = (low).startsWith("branch-") ? (low).slice(7) : low;
  return (stripped).startsWith("fix-ceiling-") || (stripped).startsWith("fix-eval-") || (stripped).startsWith("fix-self-eval-") || (stripped).startsWith("self-eval-") || (stripped).startsWith("fix-main-") || (stripped).startsWith("fix-async-verify-") || (stripped).startsWith("async-verify-") || (stripped).startsWith("fix-alignment-") || (stripped).startsWith("consolidate-") || (stripped).startsWith("uit-unused-kernel-exports-") || (stripped).startsWith("unused-kernel-exports-");
};

export const inspectLandedDiffForClosure = (input: PostLandingClosureInput): readonly PostLandingCandidateTask[] => {
  const out: PostLandingCandidateTask[] = [] as PostLandingCandidateTask[];
  const seg = (normalizeBranchSlug(input.parentTaskId)).slice(0, 32);
  const sha = (normalizeBranchSlug(input.commitSha)).slice(0, 8) || "head";
  const hasFeatureCode = input.changedFiles.some(((f) => isRuntimeFeatureCodePath(f)));
  const isMaintenanceTask = isMaintenanceParentTaskId(input.parentTaskId);
  const touchedOps = input.changedFiles.some(((f) => f.includes("ops-") || f.includes("packages/metrics/ops/")));
  const touchedAgentsDoc = input.changedFiles.some(((f) => ((f === "AGENTS.md") || (f === "docs-model/repo/agents.json")) || (f === "docs-model/repo/guidelines.json")));
  if (((hasFeatureCode && !(isMaintenanceTask)) && !(touchedOps)) && !(touchedAgentsDoc)) {
    out.push({ "goalId": "zero-prompt-closure-100", "id": `wire-${seg}-${sha}`, "magnitude": "S", "originKind": "wire_up", "rationale": `Landed feature task ${input.parentTaskId} (${sha}) touched runtime specs without wiring Mission Control or AGENTS.md`, "title": `Wire & dogfood ${input.parentTaskId} into Mission Control and AGENTS.md [qa:auto]` });
  }
  if (input.diffText && TODO_ADDED_RE.test(input.diffText)) {
    out.push({ "goalId": "zero-prompt-closure-100", "id": `cleanup-${seg}-${sha}`, "magnitude": "S", "originKind": "cleanup", "rationale": `Landed diff for ${input.parentTaskId} (${sha}) left residual TODO/FIXME markers`, "title": `Resolve residual TODO/FIXME cleanup from ${input.parentTaskId} (${sha}) [qa:auto]` });
  }
  if (input.requiresManualQa) {
    out.push({ "goalId": "first-pass-qa-100", "id": `qa-capture-${seg}-${sha}`, "magnitude": "S", "originKind": "qa_capture", "rationale": `Landed change ${input.parentTaskId} (${sha}) touched user-facing UI/CLI surface requiring automated Playwright QA verification and video`, "title": `Verify live UI/CLI & capture QA walkthrough video for ${input.parentTaskId} (${sha}) [qa:auto]` });
  }
  return out;
};

/** Plans up to MAX_AUTO_VELOCITY_TASKS_PER_CYCLE deduplicated metric_hill_climb tasks targeting the slowest below-SLA iteration bottlenecks. */
export const planVelocityBottleneckTasks = (summary: OpsIterationSpeedSummary): readonly PostLandingCandidateTask[] => {
  const out: PostLandingCandidateTask[] = [] as PostLandingCandidateTask[];
  if (!(summary.regressionTriggered) && ((summary.speedIndexPct < 0) || (summary.speedIndexPct >= 85))) {
    return out;
  }
  const scoreByLoop = new Map<string, number>();
  for (const lp of summary.loops) {
    scoreByLoop.set(lp.loopKind, lp.scorePct);
  }
  for (const bn of summary.bottlenecks) {
    if (out.length >= MAX_AUTO_VELOCITY_TASKS_PER_CYCLE) {
      break;
    }
    const loopScore = scoreByLoop.get(bn.loopKind) ?? -1;
    if (!(shouldAutoEnqueueVelocityBottleneck(loopScore, bn.loopSharePct, bn.p50Ms, false))) {
      continue;
    }
    const slug = (normalizeBranchSlug(bn.id)).slice(0, 36);
    const sec = Math.round((bn.p50Ms / 1000));
    out.push({ "goalId": "iteration-speed-fast", "id": `speed-${slug}`, "magnitude": "M", "originKind": "metric_hill_climb", "rationale": `Live iteration telemetry measured ${bn.id} at p50 ${sec}s (${bn.loopSharePct}% share, loop score ${loopScore}%, speed index ${summary.speedIndexPct}%)`, "title": `Optimize ${bn.id} iteration latency (p50 ${sec}s, ${bn.loopSharePct}% of loop) [qa:auto]` });
  }
  return out;
};

const enqueueClosureCandidateIfNew = async (session: LionRuntimeSession, cand: PostLandingCandidateTask, derivedParent: boolean, enqueuedBy: string, originRef: string): Promise<boolean> => {
  const existing = await queryRows(session, ["query", ["work/task", ["quote", cand.id], "?_t", "?_m", "?_s", "?_c"]]);
  if (!(canSpawnPostLandingTask(derivedParent, (existing.length > 0)))) {
    return false;
  }
  await enqueueWorkTask(session, { "createdAtMs": Date.now(), "id": cand.id, "magnitude": cand.magnitude, "provenance": { enqueuedBy, "goalId": cand.goalId, "originKind": cand.originKind, originRef, "rationale": cand.rationale }, "title": cand.title });
  return true;
};

export const runPostLandingClosureOnSession = async (session: LionRuntimeSession, input: PostLandingClosureInput): Promise<PostLandingClosureReport> => {
  const derivedParent = isDerivedPostLandingTaskId(input.parentTaskId);
  if (derivedParent) {
    return { "enqueuedTaskIds": [], "skippedDerived": true };
  }
  const candidates = inspectLandedDiffForClosure(input);
  const enqueuedTaskIds: string[] = [] as string[];
  const originRef = `${input.parentTaskId}@${input.commitSha.slice(0, 8)}`;
  for (const cand of candidates) {
    if (await enqueueClosureCandidateIfNew(session, cand, derivedParent, "post-landing-conductor", originRef)) {
      enqueuedTaskIds.push(cand.id);
    }
  }
  return { enqueuedTaskIds, "skippedDerived": false };
};

/** Zero-click idempotent velocity bottleneck enqueuer: keeps <= 1 active task per bottleneck and automatically spawns -r<N> revisions when fresh post-completion telemetry still violates SLA. */
export const enqueueVelocityBottleneckTasksOnSession = async (session: LionRuntimeSession, summary: OpsIterationSpeedSummary): Promise<readonly string[]> => {
  const candidates = planVelocityBottleneckTasks(summary);
  const enqueuedTaskIds: string[] = [] as string[];
  if (candidates.length === 0) {
    return enqueuedTaskIds;
  }
  const allTasks = await queryRows(session, ["query", ["work/task", "?id", "?_t", "?_m", "?status", "?at"]]);
  const scoreByLoop = new Map<string, number>();
  for (const lp of summary.loops) {
    scoreByLoop.set(lp.loopKind, lp.scorePct);
  }
  const bnById = new Map<string, { readonly latestRecordedAtMs: number; readonly loopKind: string; readonly loopSharePct: number; readonly p50Ms: number }>();
  for (const bn of summary.bottlenecks) {
    bnById.set(`speed-${(normalizeBranchSlug(bn.id)).slice(0, 36)}`, { "latestRecordedAtMs": bn.latestRecordedAtMs, "loopKind": bn.loopKind, "loopSharePct": bn.loopSharePct, "p50Ms": bn.p50Ms });
  }
  for (const cand of candidates) {
    const baseId = cand.id;
    const revPrefix = `${baseId}-r`;
    let hasActive: boolean = false;
    let doneCount: number = 0;
    let latestDoneAtMs: number = 0;
    for (const row of allTasks) {
      const rid = String((row["id"] ?? ""));
      if ((rid !== baseId) && !(rid.startsWith(revPrefix))) {
        continue;
      }
      const st = String((row["status"] ?? ""));
      const atMs = Number((row["at"] ?? 0));
      if (st === "done") {
        doneCount += 1;
        if (atMs > latestDoneAtMs) {
          latestDoneAtMs = atMs;
        }
      } else {
        hasActive = true;
      }
    }
    const bnMeta = bnById.get(baseId);
    const loopScore = bnMeta !== undefined ? (scoreByLoop.get(bnMeta.loopKind) ?? -1) : 0;
    const sharePct = bnMeta !== undefined ? bnMeta.loopSharePct : 50;
    const p50Ms = bnMeta !== undefined ? bnMeta.p50Ms : 20_000;
    const latestRecMs = bnMeta !== undefined ? bnMeta.latestRecordedAtMs : 0;
    const hasFreshSample = (doneCount === 0) || (latestRecMs > latestDoneAtMs);
    if (!(shouldAutoRequeueVelocityBottleneck(loopScore, sharePct, p50Ms, hasActive, hasFreshSample))) {
      continue;
    }
    const nextId = doneCount === 0 ? baseId : `${baseId}-r${doneCount + 1}`;
    const revCand = { "goalId": cand.goalId, "id": nextId, "magnitude": cand.magnitude, "originKind": cand.originKind, "rationale": cand.rationale, "title": cand.title };
    if (await enqueueClosureCandidateIfNew(session, revCand, false, "merge-queue-velocity-guard", nextId)) {
      enqueuedTaskIds.push(nextId);
    }
  }
  return enqueuedTaskIds;
};
