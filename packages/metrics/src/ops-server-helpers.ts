// Generated from specs/metrics/ops-server-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Leaf helpers extracted from ops-server for branch-isolated safety actions (prune-branch, prune-closed-merge-items, queue-branch, enqueue-research-merge, discard-research-branch).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { gitExec, resolveGitSha } from "./merge-queue-cli.ts";
import { classifyRejectedMergeItem, validateInboxUrl } from "./ops-kernel.ts";
import { type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { assertBranchIsolatedSafety } from "./research-runner-kernel.ts";
import { advanceWorkClock, enqueueMergeItem, enqueueWorkTask, queryRows, releaseWorkLease } from "./work-queue.ts";
import { clearOpsBranchCache, type OpsSnapshot, readResearchInbox } from "./ops-snapshot.ts";
import { type OpsUiState, writeInboxItems } from "./ops-ui.ts";
import { hydrateResearchLeadMetadata, parseRelatedUrlsText } from "./research-execute.ts";
import { promoteRoadmapCandidatesToQueue } from "./research-promote.ts";

/** Executes branch-isolated safety actions (prune-branch, queue-branch, enqueue-research-merge, discard-research-branch) and returns the confirmation toast message, or undefined for other action types. */
export const runOpsBranchAction = async (repoRoot: string, storePath: string | undefined, type: string, action: Record<string, unknown>): Promise<string | undefined> => {
  if (type === "prune-branch") {
    {
      const br = (String((action["branch"] ?? ""))).trim();
      if (!(br.startsWith("worker/"))) {
        throw new Error("Only worker/* branches may be pruned from Mission Control.");
      }
      const delRes = gitExec(repoRoot, ["branch", "-D", br]);
      if (!(delRes.ok)) {
        throw new Error(`Failed to prune branch ${br}: ${delRes.stderr}`);
      }
      clearOpsBranchCache();
      return `Pruned orphaned branch ${br}`;
    }
  }
  if (type === "queue-branch") {
    {
      const br = (String((action["branch"] ?? ""))).trim();
      if (!(br.startsWith("worker/"))) {
        throw new Error("Only worker/* branches may be queued for merge from Mission Control.");
      }
      const baseSha = resolveGitSha(repoRoot, "main");
      const headSha = resolveGitSha(repoRoot, br);
      if (headSha === baseSha) {
        throw new Error(`Branch ${br} has 0 commits ahead of main.`);
      }
      const miId = `mq-manual-${br.slice(7)}`;
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, "branch": br, "epoch": 1, headSha, "id": miId, "status": "queued" })));
      return `Queued ${br} into speculative merge queue`;
    }
  }
  if (type === "enqueue-research-merge") {
    {
      const br = (String((action["branchName"] ?? ""))).trim();
      if (!(assertBranchIsolatedSafety(br, true))) {
        throw new Error(`Refused non-research branch for merge enqueue: ${br}`);
      }
      const baseSha = resolveGitSha(repoRoot, "HEAD");
      const headSha = resolveGitSha(repoRoot, br);
      const mqId = `mq-res-${br.slice(14)}`;
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, "branch": br, "epoch": 1, headSha, "id": mqId, "status": "queued" })));
      return `Enqueued verified research branch ${br} into speculative merge queue for automatic landing`;
    }
  }
  if (type === "discard-research-branch") {
    {
      const br = (String((action["branchName"] ?? ""))).trim();
      if (!(assertBranchIsolatedSafety(br, false))) {
        throw new Error(`Refused to discard non-research branch: ${br}`);
      }
      const delRes = gitExec(repoRoot, ["branch", "-D", br]);
      if (!(delRes.ok)) {
        throw new Error(`Failed to delete branch ${br}: ${delRes.stderr}`);
      }
      clearOpsBranchCache();
      return `Discarded staged research branch ${br}`;
    }
  }
  if (type === "prune-closed-merge-items") {
    {
      const prunedCount = await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => {
  const baseRev = h.session.revision;
  const rows = await queryRows(h.session, ["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", "?status"]]);
  const mergedSet = new Set<string>();
  for (const r of rows) {
    if (String((r["status"] ?? "")) === "merged") {
      mergedSet.add(String((r["branch"] ?? "")));
    }
  }
  const retracts = [] as unknown[];
  for (const r of rows) {
    {
      const st = String((r["status"] ?? ""));
      if (st !== "rejected") {
        continue;
      }
      const br = String((r["branch"] ?? ""));
      const isManaged = br.startsWith("worker/") || br.startsWith("research/auto/");
      const bExists = (br.length > 0) && (gitExec(repoRoot, ["rev-parse", "--verify", `refs/heads/${br}`])).ok;
      let cAhead: number = 0;
      if (bExists) {
        {
          const cnt = gitExec(repoRoot, ["rev-list", "--count", `main..${br}`]);
          const parsed = cnt.ok ? Number.parseInt(cnt.stdout.trim(), 10) : 0;
          cAhead = Number.isFinite(parsed) && (parsed > 0) ? parsed : 0;
        }
      }
      const disp = classifyRejectedMergeItem(st, isManaged, bExists, cAhead, mergedSet.has(br));
      if ((disp === "closed_gone") || (disp === "already_landed") || (disp === "superseded_merged")) {
        retracts.push(["retract", ["work/merge_item", ["quote", String((r["id"] ?? ""))], ["quote", br], ["quote", String((r["base_sha"] ?? ""))], ["quote", String((r["head_sha"] ?? ""))], Number((r["epoch"] ?? 1)), ["quote", st]]]);
      }
    }
  }
  if (retracts.length > 0) {
    await Effect.runPromise(h.session.commit(["begin", ...(retracts)], { "expectedRevision": baseRev }));
  }
  return retracts.length;
}));
      return prunedCount === 0 ? "No closed or already-landed rejected merge items to prune." : `Pruned ${prunedCount} closed/already-landed rejected merge item(s)`;
    }
  }
  return undefined;
};

/** Applies synchronous view/selection/draft state mutations (set-tab, update-draft, select-research-run, select-run, select-live-worker, select-process) and returns the updated OpsUiState plus notice, or undefined for non-view actions. */
export const applyOpsViewAction = (uiState: OpsUiState, type: string, action: Record<string, unknown>, value: unknown): { readonly message: string; readonly uiState: OpsUiState } | undefined => {
  if (type === "set-tab") {
    {
      const nextTab = String(((action["tab"] ?? value) ?? "overview")) as OpsUiState["activeTab"];
      const keepToast = (uiState.toast !== undefined) && (uiState.toast.tone === "error") ? uiState.toast : undefined;
      return { "message": "Switched view", "uiState": { ...(uiState), "activeTab": nextTab, "toast": keepToast } };
    }
  }
  if (type === "update-draft") {
    {
      const field = String((action["field"] ?? ""));
      const nextDrafts = { ...(uiState.drafts) } as Record<string, unknown>;
      nextDrafts[field] = value;
      return { "message": "Updated draft", "uiState": { ...(uiState), "drafts": (nextDrafts as unknown) as OpsUiState["drafts"] } };
    }
  }
  if (type === "select-research-run") {
    {
      const nextRunId = (String((action["runId"] ?? ""))).trim();
      return { "message": (nextRunId.length > 0 ? "Opened autonomous research report" : "Closed research report"), "uiState": { ...(uiState), "activeTab": "researchers", "selectedResearchRunId": nextRunId.length > 0 ? nextRunId : undefined } };
    }
  }
  if (type === "select-run") {
    return { "message": "Selected run report", "uiState": { ...(uiState), "activeTab": "workers", "selectedRunId": String((action["runId"] ?? "")) } };
  }
  if (type === "select-live-worker") {
    return { "message": "Opened live worker log", "uiState": { ...(uiState), "activeTab": "workers", "selectedLiveWorkerId": String((action["workerKey"] ?? "")) } };
  }
  if (type === "select-process") {
    return { "message": "Opened process log", "uiState": { ...(uiState), "activeTab": "workers", "selectedProcessId": String((action["processId"] ?? "")) } };
  }
  return undefined;
};

/** Executes Mission Control work-queue and research-inbox data mutation actions (enqueue-task, release-task, advance-clock, promote-candidate, promote-run, add-inbox-lead, remove-inbox-lead, queue-scout-lead) and returns updated state + toast notice, or undefined for other actions. */
export const runOpsDataAction = async (repoRoot: string, storePath: string | undefined, uiState: OpsUiState, type: string, action: Record<string, unknown>): Promise<{ readonly message: string; readonly uiState: OpsUiState } | undefined> => {
  if (type === "enqueue-task") {
    {
      const d = uiState.drafts;
      const tid = d.taskId.trim();
      const ttl = d.taskTitle.trim();
      if ((tid.length === 0) || (ttl.length === 0)) {
        throw new Error("Task ID and Title are required to enqueue a task.");
      }
      const deps = ((d.taskBlockedBy.split(",")).map(((s: string) => s.trim()))).filter(((s: string) => s.length > 0));
      const mag = d.taskMagnitude as "XS" | "S" | "M" | "L" | "P-N";
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueWorkTask(h.session, { "blockedBy": deps, "createdAtMs": Date.now(), "id": tid, "magnitude": mag, "title": ttl })));
      const nextState = { ...(uiState), "drafts": { ...(d), "taskBlockedBy": "", "taskId": "", "taskTitle": "" } };
      return { "message": `Enqueued task ${tid} [${mag}]`, "uiState": nextState };
    }
  }
  if (type === "release-task") {
    {
      const tid = String((action["taskId"] ?? ""));
      const aid = String((action["agentId"] ?? ""));
      const ep = Number((action["epoch"] ?? 1));
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await releaseWorkLease(h.session, { "agentId": aid, "epoch": ep, "taskId": tid })));
      return { "message": `Released lease on ${tid} (epoch ${ep})`, uiState };
    }
  }
  if (type === "advance-clock") {
    {
      const nowMs = Date.now();
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await advanceWorkClock(h.session, nowMs)));
      return { "message": `Advanced work/clock to ${nowMs}`, uiState };
    }
  }
  if ((type === "promote-candidate") || (type === "promote-run")) {
    {
      const candId = (typeof action["candidateId"]) === "string" ? (action["candidateId"] as string) : undefined;
      const runId = (typeof action["runId"]) === "string" ? (action["runId"] as string) : undefined;
      const rep = await promoteRoadmapCandidatesToQueue({ "candidateIds": (candId !== undefined ? [candId] : []), "dryRun": false, repoRoot, runId, storePath });
      return { "message": `Promoted ${rep.enqueuedCount} candidate(s) into work queue (skipped ${rep.skippedCount})`, uiState };
    }
  }
  if (type === "add-inbox-lead") {
    {
      const d = uiState.drafts;
      const rawUrl = d.inboxUrl.trim();
      if (!(validateInboxUrl(rawUrl))) {
        throw new Error("Inbox URL must be a valid http:// or https:// URL without spaces.");
      }
      let title: string = d.inboxTitle.trim();
      let dom: string = d.inboxDomain;
      let lvl: string = d.inboxLevel;
      let finalUrl: string = rawUrl;
      if ((title.length === 0) || (title === rawUrl)) {
        {
          const meta = await hydrateResearchLeadMetadata(rawUrl, "", dom, lvl);
          title = meta.title;
          dom = meta.domain;
          lvl = meta.level;
          finalUrl = meta.url;
        }
      }
      const existing = readResearchInbox(repoRoot);
      const nextId = `inbox-${Date.now()}`;
      const relUrls = parseRelatedUrlsText((d.inboxRelatedUrls ?? ""));
      const nextItems = existing.concat([{ "addedAt": (new Date()).toISOString(), "domain": dom, "id": nextId, "level": lvl, "notes": d.inboxNotes, "relatedUrls": (relUrls.length > 0 ? relUrls : undefined), "status": "queued", title, "url": finalUrl }]);
      writeInboxItems(repoRoot, nextItems);
      const nextState = { ...(uiState), "drafts": { ...(d), "inboxNotes": "", "inboxRelatedUrls": "", "inboxTitle": "", "inboxUrl": "" } };
      return { "message": `Added inbox lead: ${title}`, "uiState": nextState };
    }
  }
  if (type === "remove-inbox-lead") {
    {
      const lid = String((action["leadId"] ?? ""));
      const kept = (readResearchInbox(repoRoot)).filter(((it: OpsSnapshot["inboxItems"][number]) => it.id !== lid));
      writeInboxItems(repoRoot, kept);
      return { "message": `Removed inbox lead ${lid}`, uiState };
    }
  }
  if (type === "queue-scout-lead") {
    {
      const rawUrl = (String((action["url"] ?? ""))).trim();
      if (!(validateInboxUrl(rawUrl))) {
        throw new Error("Scout lead URL must be a valid http:// or https:// URL.");
      }
      const title = String((action["title"] ?? rawUrl));
      const dom = String((action["domain"] ?? "pl_compilers"));
      const lvl = String((action["level"] ?? "system"));
      const existing = readResearchInbox(repoRoot);
      const nextId = `inbox-${Date.now()}`;
      const nextItems = existing.concat([{ "addedAt": (new Date()).toISOString(), "domain": dom, "id": nextId, "level": lvl, "notes": "Promoted from Harvested Scout Leads in Mission Control", title, "url": rawUrl }]);
      writeInboxItems(repoRoot, nextItems);
      return { "message": `Added scout lead to Research Inbox: ${title}`, uiState };
    }
  }
  return undefined;
};
