// Generated from specs/metrics/worker-followups.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Bounded automatic FOLLOWUP task extraction and deduplicated SQLite work/task enqueueing for completed autonomous worker runs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { LionRuntimeSession } from "../../cli/src/mcp.ts";
import type { GitMergeCycleReport } from "./merge-queue-cli.ts";
import { enqueueWorkTask, queryRows } from "./work-queue.ts";
import { effectiveFollowupLimit } from "./worker-procedure-kernel.ts";

export interface FollowupTaskDraft {
  readonly id: string;
  readonly magnitude: "XS" | "S" | "M" | "L";
  readonly title: string;
}

const FOLLOWUP_STOPWORDS: ReadonlySet<string> = new Set<string>(["followup", "reconcile", "across", "from", "into", "with", "that", "this", "when", "only", "before", "after", "more", "less", "also", "must", "should"]);

/** Extracts normalized content tokens (>= 4 chars, excluding boilerplate stopwords) from a follow-up id and title for deterministic near-duplicate detection. */
const extractFollowupTokens = (text: string): ReadonlySet<string> => {
  const tokens = new Set<string>();
  for (const part of (text.toLowerCase()).split(/[^a-z0-9]+/g)) {
    if ((part.length >= 4) && !(FOLLOWUP_STOPWORDS.has(part))) {
      tokens.add(part);
    }
  }
  return tokens;
};

/** Returns true when a candidate follow-up matches an existing task by exact ID, shared >= 36-char followup-* prefix, or token Jaccard overlap >= 0.6 with at least 3 shared content tokens. */
export const isNearDuplicateFollowup = (candidateId: string, candidateTitle: string, existingTasks: readonly { readonly id: string; readonly title: string }[]): boolean => {
  const candTokens = extractFollowupTokens(`${candidateId} ${candidateTitle}`);
  for (const ex of existingTasks) {
    {
      if (ex.id === candidateId) {
        return true;
      }
      if (candidateId.startsWith("followup-") && ex.id.startsWith("followup-") && (candidateId.length >= 36) && (ex.id.length >= 36) && (candidateId.slice(0, 36) === ex.id.slice(0, 36))) {
        return true;
      }
      const exTokens = extractFollowupTokens(`${ex.id} ${ex.title}`);
      let shared: number = 0;
      for (const tok of candTokens) {
        if (exTokens.has(tok)) {
          shared += 1;
        }
      }
      const unionSize = (candTokens.size + exTokens.size) - shared;
      if ((shared >= 3) && (unionSize > 0) && ((shared * 10) >= (unionSize * 6))) {
        return true;
      }
    }
  }
  return false;
};

/** Parses bounded FOLLOWUP: <slug> | <XS|S|M|L> | <title> lines from worker final output, enforcing depth <= 1 via verified effectiveFollowupLimit (returning [] for followup-* and reconcile-* parents), deduplicating, and excluding the parent task. */
export const extractFollowupTasks = (finalText: string, parentTaskId: string, maxFollowups = 3): readonly FollowupTaskDraft[] => {
  const cap = effectiveFollowupLimit(parentTaskId.startsWith("followup-"), parentTaskId.startsWith("reconcile-"), maxFollowups);
  if ((cap <= 0) || (finalText.length === 0)) {
    return [];
  }
  const out = [] as FollowupTaskDraft[];
  const parentNorm = ((parentTaskId.toLowerCase()).replace(/[^a-z0-9-]+/g, "-")).replace(/^-+|-+$/g, "");
  const seen = new Set<string>([parentTaskId, parentNorm, `followup-${parentNorm}`]);
  for (const rawLine of finalText.split("\n")) {
    {
      if (out.length >= cap) {
        break;
      }
      const stripped = (((rawLine.trim()).replace(/^(?:[-*]|\d+[.)])\s+/, "")).replace(/^`+|`+$/g, "")).trim();
      const m = (/^FOLLOWUP:\s*(.+)$/i).exec(stripped);
      if ((m === null) || (m[1] === undefined)) {
        continue;
      }
      const payload = m[1].trim();
      const parts = (payload.split("|")).map(((p: string) => p.trim()));
      let rawSlug: string = "";
      let rawMag: string = "M";
      let rawTitle: string = "";
      if (parts.length >= 3) {
        {
          rawSlug = parts[0] ?? "";
          rawMag = ((parts[1] ?? "M")).toUpperCase();
          rawTitle = ((parts.slice(2)).join(" | ")).trim();
        }
      } else if (parts.length === 2) {
        {
          rawSlug = parts[0] ?? "";
          rawTitle = parts[1] ?? "";
        }
      } else {
        {
          rawTitle = parts[0] ?? "";
          rawSlug = rawTitle.slice(0, 48);
        }
      }
      if (rawTitle.length < 4) {
        continue;
      }
      const mag = ((rawMag === "XS") || (rawMag === "S") || (rawMag === "M") || (rawMag === "L") ? rawMag : "M") as "XS" | "S" | "M" | "L";
      const cleanSlug = (((rawSlug.toLowerCase()).replace(/[^a-z0-9-]+/g, "-")).replace(/^-+|-+$/g, "")).slice(0, 48);
      if (cleanSlug.length === 0) {
        continue;
      }
      const id = cleanSlug.startsWith("followup-") || cleanSlug.startsWith("reconcile-") ? cleanSlug : `followup-${cleanSlug}`;
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      out.push({ id, "magnitude": mag, "title": rawTitle.slice(0, 240) });
    }
  }
  return out;
};

/** Parses bounded FOLLOWUP lines from a completed worker output and enqueues any unseen follow-up tasks into the shared SQLite work/task queue. */
export const enqueueDiscoveredFollowups = async (session: LionRuntimeSession, finalText: string, parentTaskId: string, maxFollowups = 3): Promise<readonly string[]> => {
  const parsed = extractFollowupTasks(finalText, parentTaskId, maxFollowups);
  if (parsed.length === 0) {
    return [];
  }
  const enqueued = [] as string[];
  const existingRows = await queryRows(session, ["query", ["work/task", "?id", "?title", "?_m", "?_st", "?_ts"]]);
  const existingTasks = [] as { readonly id: string; readonly title: string }[];
  for (const row of existingRows) {
    existingTasks.push({ "id": String((row["id"] ?? "")), "title": String((row["title"] ?? "")) });
  }
  for (const fu of parsed) {
    if (!(isNearDuplicateFollowup(fu.id, fu.title, existingTasks))) {
      {
        await enqueueWorkTask(session, { "createdAtMs": Date.now(), "id": fu.id, "magnitude": fu.magnitude, "title": fu.title });
        existingTasks.push({ "id": fu.id, "title": fu.title });
        enqueued.push(fu.id);
      }
    }
  }
  return enqueued;
};

/** Accumulates sequential single-flight speculative merge-queue cycle reports into one combined GitMergeCycleReport. */
export const mergeWorkerMergeReports = (prev: GitMergeCycleReport | undefined, next: GitMergeCycleReport): GitMergeCycleReport => {
  if (prev === undefined) {
    return next;
  }
  return { "cycle": { "batchSize": (prev.cycle.batchSize + next.cycle.batchSize), "bisectionSteps": (prev.cycle.bisectionSteps + next.cycle.bisectionSteps), "deferred": next.cycle.deferred, "merged": [...(prev.cycle.merged), ...(next.cycle.merged)], "nextWindow": next.cycle.nextWindow, "rejected": [...(prev.cycle.rejected), ...(next.cycle.rejected)], "validationsRun": (prev.cycle.validationsRun + next.cycle.validationsRun) }, "dryRun": next.dryRun, "finalTargetSha": next.finalTargetSha, "initialTargetSha": prev.initialTargetSha, "targetBranch": next.targetBranch };
};
