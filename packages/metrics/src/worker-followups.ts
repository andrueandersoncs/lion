// Generated from specs/metrics/worker-followups.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Bounded automatic FOLLOWUP task extraction and deduplicated SQLite work/task enqueueing for completed autonomous worker runs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { LionRuntimeSession } from "../../cli/src/mcp.ts";
import type { GitMergeCycleReport } from "./merge-queue-cli.ts";
import { enqueueWorkTask, queryRows } from "./work-queue.ts";
import { clampMaxFollowups } from "./worker-procedure-kernel.ts";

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

/** Parses bounded FOLLOWUP lines from a completed worker output and enqueues any unseen follow-up tasks into the shared SQLite work/task queue. */
export const enqueueDiscoveredFollowups = async (session: LionRuntimeSession, finalText: string, parentTaskId: string, maxFollowups = 3): Promise<readonly string[]> => {
  const parsed = extractFollowupTasks(finalText, parentTaskId, maxFollowups);
  if (parsed.length === 0) {
    return [];
  }
  const enqueued = [] as string[];
  const existingRows = await queryRows(session, ["query", ["work/task", "?id", "?_t", "?_m", "?_st", "?_ts"]]);
  const existingIds = new Set<string>();
  for (const row of existingRows) {
    existingIds.add(String((row["id"] ?? "")));
  }
  for (const fu of parsed) {
    if (!(existingIds.has(fu.id))) {
      {
        await enqueueWorkTask(session, { "createdAtMs": Date.now(), "id": fu.id, "magnitude": fu.magnitude, "title": fu.title });
        existingIds.add(fu.id);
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

/** Appends one timestamped progress line to .cache/worker-runs/<task>-e<epoch>.log so Mission Control can stream live logs for external workers. */
export const appendWorkerLogLine = (logPath: string, line: string): void => {
  try {
    {
      const clean = line.trim();
      if (clean.length === 0) {
        return;
      }
      mkdirSync(dirname(logPath), { "recursive": true });
      const ts = ((new Date()).toISOString()).slice(11, 19);
      appendFileSync(logPath, `[${ts}] ${clean.slice(0, 280)}\n`, "utf8");
    }
  } catch (logErr) {
    undefined;
  }
};

/** Extracts compact human-readable progress lines from raw agy/claude stream-json or stderr chunks for live external log tailing. */
export const formatAgentStreamLogLines = (stream: "stderr" | "stdout", chunk: string): readonly string[] => {
  const out = [] as string[];
  for (const raw of chunk.split("\n")) {
    {
      const line = raw.trim();
      if (line.length === 0) {
        continue;
      }
      if (line.startsWith("{")) {
        try {
          {
            const obj = JSON.parse(line) as Record<string, unknown>;
            const typ = String((obj["type"] ?? ""));
            if ((typ === "tool_use") || (typ === "tool_call")) {
              out.push(`tool: ${String((obj["name"] ?? obj["tool"]))}`);
            }
            if (typ === "result") {
              out.push(`result: ${String((obj["subtype"] ?? "done"))}`);
            }
            if (typ === "error") {
              out.push(`error: ${String((obj["message"] ?? obj["error"]))}`);
            }
          }
        } catch (jsonErr) {
          if (stream === "stderr") {
            out.push(line);
          }
        }
      } else if (stream === "stderr") {
        out.push(line);
      }
    }
  }
  return out;
};
