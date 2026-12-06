// Generated from specs/metrics/worker-followups.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Bounded automatic FOLLOWUP task extraction and deduplicated SQLite work/task enqueueing for completed autonomous worker runs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { LionRuntimeSession } from "../../cli/src/mcp.ts";
import type { GitMergeCycleReport } from "./merge-queue-cli.ts";
import { enqueueWorkTask, queryRows } from "./work-queue.ts";
import { clampMaxFollowups } from "./worker-procedure-kernel.ts";
import { shouldAcceptFollowupEnqueue } from "./ops-kernel.ts";

export interface FollowupTaskDraft {
  readonly id: string;
  readonly magnitude: "XS" | "S" | "M" | "L";
  readonly title: string;
}

/** Parses bounded FOLLOWUP: <slug> | <XS|S|M|L> | <title> lines from worker final output, deduplicating, excluding the parent task, and capping via verified clampMaxFollowups. */
export const extractFollowupTasks = (finalText: string, parentTaskId: string, maxFollowups = 3): readonly FollowupTaskDraft[] => {
  const cap = clampMaxFollowups(maxFollowups);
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

/** Infers the recursion depth of a parent task so FOLLOWUP: chains stay bounded (0 = roadmap/root task, 1 = depth-1 followup, 2 = depth-2 [d2] followup). */
export const inferFollowupChainDepth = (parentTaskId: string, parentTitle = ""): number => {
  if (parentTitle.includes("[d2]") || parentTaskId.startsWith("followup-d2-")) {
    return 2;
  }
  if (parentTaskId.startsWith("followup-")) {
    return 1;
  }
  return 0;
};

/** Computes integer Jaccard token-overlap percentage (0..100) between two task descriptions after lowercasing and dropping trivial stopwords so near-duplicate FOLLOWUP tasks are deduplicated. */
export const computeTaskTokenOverlapPct = (textA: string, textB: string): number => {
  const stop = new Set(["the", "and", "for", "with", "from", "into", "that", "this", "followup", "task"]);
  const toks = (s: string) => {
  const set = new Set() as Set<string>;
  for (const raw of (s.toLowerCase()).split(/[^a-z0-9]+/)) {
    if ((raw.length >= 3) && !(stop.has(raw))) {
      set.add(raw);
    }
  }
  return set;
};
  const setA = toks(textA);
  const setB = toks(textB);
  if ((setA.size === 0) || (setB.size === 0)) {
    return 0;
  }
  let inter: number = 0;
  for (const t of setA) {
    if (setB.has(t)) {
      inter += 1;
    }
  }
  const uni = (setA.size + setB.size) - inter;
  return uni <= 0 ? 0 : Math.floor(((inter * 100) / uni));
};

/** Parses bounded FOLLOWUP lines from a completed worker output and enqueues unseen, depth-bounded, non-duplicate follow-up tasks into the shared SQLite work/task queue. */
export const enqueueDiscoveredFollowups = async (session: LionRuntimeSession, finalText: string, parentTaskId: string, maxFollowups = 3, maxChainDepth = 2, maxOverlapPct = 65): Promise<readonly string[]> => {
  const parsed = extractFollowupTasks(finalText, parentTaskId, maxFollowups);
  if (parsed.length === 0) {
    return [];
  }
  const enqueued = [] as string[];
  const existingRows = await queryRows(session, ["query", ["work/task", "?id", "?title", "?_m", "?st", "?_ts"]]);
  const existingIds = new Set() as Set<string>;
  const activeTexts = [] as string[];
  let parentTitle: string = "";
  for (const row of existingRows) {
    {
      const rid = String((row.id ?? ""));
      const rt = String((row.title ?? ""));
      const rst = String((row.st ?? ""));
      existingIds.add(rid);
      if (rid === parentTaskId) {
        parentTitle = rt;
      }
      if ((rst === "open") || (rst === "claimed") || (rst === "merging")) {
        activeTexts.push(`${rid} ${rt}`);
      }
    }
  }
  const parentDepth = inferFollowupChainDepth(parentTaskId, parentTitle);
  for (const fu of parsed) {
    if (!(existingIds.has(fu.id))) {
      const candText = `${fu.id} ${fu.title}`;
      let maxOv: number = 0;
      for (const exTxt of activeTexts) {
        {
          const ov = computeTaskTokenOverlapPct(candText, exTxt);
          if (ov > maxOv) {
            maxOv = ov;
          }
        }
      }
      if (shouldAcceptFollowupEnqueue(parentDepth, maxChainDepth, maxOv, maxOverlapPct)) {
        const storedTitle = (parentDepth === 1) && !(fu.title.includes("[d2]")) ? `[d2] ${fu.title}` : fu.title;
        await enqueueWorkTask(session, { "createdAtMs": Date.now(), "id": fu.id, "magnitude": fu.magnitude, "title": storedTitle });
        existingIds.add(fu.id);
        activeTexts.push(candText);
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
