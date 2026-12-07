// Generated from specs/metrics/post-landing-closure.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/src/post-landing-closure.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { LionRuntimeSession } from "@lionlang/cli/runtime";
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

const DERIVED_TASK_PREFIXES: readonly string[] = ["followup-", "reconcile-", "cleanup-", "wire-", "qa-capture-", "qa-fix-"];

const TODO_ADDED_RE = /^\+[^+].*\b(?:TODO|FIXME|XXX)\b/m;

export const isDerivedPostLandingTaskId = (taskId: string): boolean => {
  const low = (taskId.trim()).toLowerCase();
  return DERIVED_TASK_PREFIXES.some(((prefix) => low.startsWith(prefix)));
};

export const inspectLandedDiffForClosure = (input: PostLandingClosureInput): readonly PostLandingCandidateTask[] => {
  const out: PostLandingCandidateTask[] = [] as PostLandingCandidateTask[];
  const seg = (normalizeBranchSlug(input.parentTaskId)).slice(0, 32);
  const sha = (normalizeBranchSlug(input.commitSha)).slice(0, 8) || "head";
  const hasFeatureCode = input.changedFiles.some(((f) => ((((((f.startsWith("specs/") || f.startsWith("packages/core/src/")) || f.startsWith("packages/cli/src/")) || f.startsWith("packages/repl/src/")) || f.startsWith("packages/agent/src/")) || f.startsWith("packages/ui/src/")) && !(f.includes("/tests/"))) && !(f.endsWith(".test.ts"))));
  const touchedOps = input.changedFiles.some(((f) => f.includes("ops-") || f.includes("packages/metrics/ops/")));
  const touchedAgentsDoc = input.changedFiles.some(((f) => ((f === "AGENTS.md") || (f === "docs-model/repo/agents.json")) || (f === "docs-model/repo/guidelines.json")));
  if ((hasFeatureCode && !(touchedOps)) && !(touchedAgentsDoc)) {
    {
      out.push({ "goalId": "zero-prompt-closure-100", "id": `wire-${seg}-${sha}`, "magnitude": "S", "originKind": "wire_up", "rationale": `Landed feature task ${input.parentTaskId} (${sha}) touched runtime specs without wiring Mission Control or AGENTS.md`, "title": `Wire & dogfood ${input.parentTaskId} into Mission Control and AGENTS.md [qa:auto]` });
    }
  }
  if (input.diffText && TODO_ADDED_RE.test(input.diffText)) {
    {
      out.push({ "goalId": "zero-prompt-closure-100", "id": `cleanup-${seg}-${sha}`, "magnitude": "S", "originKind": "cleanup", "rationale": `Landed diff for ${input.parentTaskId} (${sha}) left residual TODO/FIXME markers`, "title": `Resolve residual TODO/FIXME cleanup from ${input.parentTaskId} (${sha}) [qa:auto]` });
    }
  }
  return out;
};

export const runPostLandingClosureOnSession = async (session: LionRuntimeSession, input: PostLandingClosureInput): Promise<PostLandingClosureReport> => {
  const derivedParent = isDerivedPostLandingTaskId(input.parentTaskId);
  if (derivedParent) {
    {
      return { "enqueuedTaskIds": [], "skippedDerived": true };
    }
  }
  const candidates = inspectLandedDiffForClosure(input);
  const enqueuedTaskIds: string[] = [] as string[];
  for (const cand of candidates) {
    {
      const existing = await queryRows(session, ["query", ["work/task", ["quote", cand.id], "?_t", "?_m", "?_s", "?_c"]]);
      if (canSpawnPostLandingTask(derivedParent, (existing.length > 0))) {
        {
          await enqueueWorkTask(session, { "createdAtMs": Date.now(), "id": cand.id, "magnitude": cand.magnitude, "provenance": { "enqueuedBy": "post-landing-conductor", "goalId": cand.goalId, "originKind": cand.originKind, "originRef": `${input.parentTaskId}@${input.commitSha.slice(0, 8)}`, "rationale": cand.rationale }, "title": cand.title });
          enqueuedTaskIds.push(cand.id);
        }
      }
    }
  }
  return { enqueuedTaskIds, "skippedDerived": false };
};
