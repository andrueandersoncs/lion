// Generated from specs/metrics/work-queue-merge.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Merge-item queue deduplication, enqueue, rejection diagnostics, dismissal, requeue, and orphan rejection pruning helpers for the shared SQLite Project DB.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { qStr, queryRows } from "./work-queue-hitl.ts";
import { mirrorSessionMergeDelete, mirrorSessionMergeEnqueue } from "./work-queue-sqlite.ts";

export interface WorkMergeItemInput {
  readonly baseSha: string;
  readonly branch: string;
  readonly epoch: number;
  readonly headSha: string;
  readonly id: string;
  readonly status?: "bisected" | "merged" | "queued" | "rejected" | "testing";
}

export interface WorkMergeItemRow {
  readonly baseSha: string;
  readonly branch: string;
  readonly epoch: number;
  readonly headSha: string;
  readonly id: string;
  readonly status: string;
}

export interface WorkMergeRejectionInput {
  readonly branch: string;
  readonly conflictedFiles?: readonly string[] | undefined;
  readonly epoch: number;
  readonly itemId: string;
  readonly reason: string;
  readonly updatedAtMs?: number | undefined;
}

export interface WorkMergeRequeueInput {
  readonly baseSha: string;
  readonly branch: string;
  readonly headSha: string;
  readonly id?: string | undefined;
}

const MERGE_STATUS_RANK_TABLE: Readonly<Record<string, number>> = {
  "merged": 2,
  "queued": 4,
  "rejected": 1,
  "testing": 3,
};

/** Deterministic priority rank for merge-item status deduplication (queued > testing > merged > rejected > bisected). */
const mergeStatusRank = (status: string): number =>
  MERGE_STATUS_RANK_TABLE[status] ?? 0;

/** Deduplicates work/merge_item rows by branch, keeping at most one canonical row per branch (preferring highest epoch, then queued > testing > merged > rejected > bisected). */
export const dedupeMergeItemsByBranch = (items: readonly WorkMergeItemRow[]): readonly WorkMergeItemRow[] => {
  const byBranch = new Map<string, WorkMergeItemRow>();
  for (const it of items) {
    {
      const key = it.branch.length > 0 ? it.branch : it.id;
      const prev = byBranch.get(key);
      if ((prev === undefined) || (it.epoch > prev.epoch) || ((it.epoch === prev.epoch) && (mergeStatusRank(it.status) >= mergeStatusRank(prev.status)))) {
        byBranch.set(key, it);
      }
    }
  }
  return (Array.from(byBranch.values())).sort(((a: WorkMergeItemRow, b: WorkMergeItemRow) => a.branch.localeCompare(b.branch)));
};

/** Records or updates a fenced work/merge_item in the Unified Project Database, atomically retracting superseded duplicate rows for the same branch and clearing stale work/merge_rejection diagnostics when queued or merged. */
export const enqueueMergeItem = async (session: LionRuntimeSession, item: WorkMergeItemInput): Promise<number> => {
  const nextStatus = item.status ?? "queued";
  const existing = await queryRows(session, ["query", ["work/merge_item", "?id", qStr(item.branch), "?base_sha", "?head_sha", "?epoch", "?status"]]);
  const forms = [] as unknown[];
  for (const row of existing) {
    {
      const rid = String((row["id"] ?? ""));
      if ((rid.length > 0) && (rid !== item.id)) {
        forms.push(["retract", ["work/merge_item", qStr(rid), qStr(item.branch), qStr(String((row["base_sha"] ?? ""))), qStr(String((row["head_sha"] ?? ""))), Number((row["epoch"] ?? 1)), qStr(String((row["status"] ?? "queued")))]]);
      }
    }
  }
  if (((nextStatus === "queued") || (nextStatus === "merged")) && session.database.relations.has("work/merge_rejection")) {
    {
      const rejs = await queryRows(session, ["query", ["work/merge_rejection", qStr(item.branch), "?iid", "?ep", "?rsn", "?cf", "?ts"]]);
      for (const rj of rejs) {
        forms.push(["retract", ["work/merge_rejection", qStr(item.branch), qStr(String((rj["iid"] ?? ""))), Number((rj["ep"] ?? 1)), qStr(String((rj["rsn"] ?? ""))), qStr(String((rj["cf"] ?? ""))), Number((rj["ts"] ?? 0))]]);
      }
    }
  }
  forms.push(["fact", ["work/merge_item", qStr(item.id), qStr(item.branch), qStr(item.baseSha), qStr(item.headSha), item.epoch, qStr(nextStatus)]]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)]));
  mirrorSessionMergeEnqueue(session, { "baseSha": item.baseSha, "branch": item.branch, "epoch": item.epoch, "headSha": item.headSha, "id": item.id, "status": nextStatus });
  return Number((res.revision ?? session.revision));
};

/** Persists structured merge-queue rejection diagnostics (reason and conflicted file list) keyed by branch in work/merge_rejection. */
export const recordMergeRejection = async (session: LionRuntimeSession, rej: WorkMergeRejectionInput): Promise<number> => {
  const forms = [] as unknown[];
  if (!(session.database.relations.has("work/merge_rejection"))) {
    forms.push(["relation", "work/merge_rejection", ["branch", "item_id", "epoch", "reason", "conflicted_files", "updated_at"], { "certified": true, "key": ["branch"] }]);
  }
  const cfList = ((rej.conflictedFiles ?? [])).join(", ");
  forms.push(["fact", ["work/merge_rejection", qStr(rej.branch), qStr(rej.itemId), rej.epoch, qStr(rej.reason.slice(0, 500)), qStr(cfList.slice(0, 500)), (rej.updatedAtMs ?? Date.now())]]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)]));
  return Number((res.revision ?? session.revision));
};

/** Atomically retracts work/merge_item row(s) matching an item ID or branch and clears any associated work/merge_rejection diagnostic. */
export const dismissMergeItem = async (session: LionRuntimeSession, idOrBranch: string): Promise<{ readonly dismissed: number; readonly revision: number }> => {
  const allItems = await queryRows(session, ["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", "?status"]]);
  const forms = [] as unknown[];
  const branchesToClear = new Set<string>();
  let dismissed: number = 0;
  for (const row of allItems) {
    {
      const rid = String((row["id"] ?? ""));
      const rbr = String((row["branch"] ?? ""));
      if ((rid === idOrBranch) || (rbr === idOrBranch)) {
        {
          forms.push(["retract", ["work/merge_item", qStr(rid), qStr(rbr), qStr(String((row["base_sha"] ?? ""))), qStr(String((row["head_sha"] ?? ""))), Number((row["epoch"] ?? 1)), qStr(String((row["status"] ?? "queued")))]]);
          if (rbr.length > 0) {
            branchesToClear.add(rbr);
          }
          dismissed += 1;
        }
      }
    }
  }
  branchesToClear.add(idOrBranch);
  if (session.database.relations.has("work/merge_rejection")) {
    for (const br of branchesToClear) {
      {
        const rejs = await queryRows(session, ["query", ["work/merge_rejection", qStr(br), "?iid", "?ep", "?rsn", "?cf", "?ts"]]);
        for (const rj of rejs) {
          forms.push(["retract", ["work/merge_rejection", qStr(br), qStr(String((rj["iid"] ?? ""))), Number((rj["ep"] ?? 1)), qStr(String((rj["rsn"] ?? ""))), qStr(String((rj["cf"] ?? ""))), Number((rj["ts"] ?? 0))]]);
        }
      }
    }
  }
  mirrorSessionMergeDelete(session, idOrBranch);
  if (forms.length === 0) {
    return { "dismissed": 0, "revision": session.revision };
  }
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)]));
  return { dismissed, "revision": Number((res.revision ?? session.revision)) };
};

/** Atomically requeues a branch into work/merge_item at a strictly bumped epoch, deduplicating superseded rows and clearing stale work/merge_rejection diagnostics. */
export const requeueMergeItem = async (session: LionRuntimeSession, req: WorkMergeRequeueInput): Promise<{ readonly epoch: number; readonly id: string; readonly revision: number }> => {
  const existing = await queryRows(session, ["query", ["work/merge_item", "?id", qStr(req.branch), "?_b", "?_h", "?epoch", "?_s"]]);
  let maxEp: number = 0;
  let canonicalId: string = req.id ?? "";
  for (const row of existing) {
    {
      const ep = Number((row["epoch"] ?? 0));
      if (ep > maxEp) {
        maxEp = ep;
      }
      if (canonicalId.length === 0) {
        canonicalId = String((row["id"] ?? ""));
      }
    }
  }
  const nextEp = maxEp + 1;
  const finalId = canonicalId.length > 0 ? canonicalId : `mq-${req.branch.replace(/[^a-zA-Z0-9._-]+/g, "-")}`;
  const rev = await enqueueMergeItem(session, { "baseSha": req.baseSha, "branch": req.branch, "epoch": nextEp, "headSha": req.headSha, "id": finalId, "status": "queued" });
  return { "epoch": nextEp, "id": finalId, "revision": rev };
};

/** Atomically retracts work/merge_rejection rows whose branch has no active rejected work/merge_item row so stale diagnostics never linger after merges, reconciles, or dismissals. */
export const pruneOrphanMergeRejections = async (session: LionRuntimeSession): Promise<{ readonly pruned: readonly string[]; readonly revision: number }> => {
  if (!(session.database.relations.has("work/merge_rejection"))) {
    return { "pruned": [], "revision": session.revision };
  }
  const rejs = await queryRows(session, ["query", ["work/merge_rejection", "?branch", "?iid", "?ep", "?rsn", "?cf", "?ts"]]);
  if (rejs.length === 0) {
    return { "pruned": [], "revision": session.revision };
  }
  const items = await queryRows(session, ["query", ["work/merge_item", "?_id", "?branch", "?_b", "?_h", "?_e", "?status"]]);
  const rejectedBranches = new Set<string>();
  for (const it of items) {
    if (String((it["status"] ?? "")) === "rejected") {
      rejectedBranches.add(String((it["branch"] ?? "")));
    }
  }
  const forms = [] as unknown[];
  const pruned = [] as string[];
  for (const rj of rejs) {
    {
      const br = String((rj["branch"] ?? ""));
      if (!(rejectedBranches.has(br))) {
        {
          forms.push(["retract", ["work/merge_rejection", qStr(br), qStr(String((rj["iid"] ?? ""))), Number((rj["ep"] ?? 1)), qStr(String((rj["rsn"] ?? ""))), qStr(String((rj["cf"] ?? ""))), Number((rj["ts"] ?? 0))]]);
          pruned.push(br);
        }
      }
    }
  }
  if (forms.length === 0) {
    return { "pruned": [], "revision": session.revision };
  }
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)]));
  return { pruned, "revision": Number((res.revision ?? session.revision)) };
};
