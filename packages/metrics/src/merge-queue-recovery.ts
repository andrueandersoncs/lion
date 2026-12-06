// Generated from specs/metrics/merge-queue-recovery.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Crash-safe PID-fenced merge-queue lock, stale testing-row recovery, phantom branch pruning, merged-branch deduplication with reconcile auto-close, and optional origin auto-push for bun run merge-queue.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gitExec, isLocalPidAlive } from "./hot-reload.ts";
import { openSharedQueueSession, type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { completeMergedWorkTask, dismissMergeItem, enqueueMergeItem, extractTaskIdFromMergeItem, pruneOrphanMergeRejections, queryRows, reopenOrQuarantineWorkTask } from "./work-queue.ts";
import { assertBranchIsolatedSafety, isResearchBranchCoveredByTarget, shouldPruneMergedResearchBranch } from "./research-runner-kernel.ts";
import { shouldPruneOrphanWorkerBranch } from "./worker-procedure-kernel.ts";

export interface MergeQueueBranchState {
  readonly ahead: number;
  readonly exists: boolean;
  readonly mergedIntoTarget: boolean;
}

export interface MergeQueueLockHandle {
  readonly acquired: boolean;
  readonly lockPath: string;
}

export interface MergeQueueRecoveryReport {
  readonly closedReconciles: readonly string[];
  readonly prunedBranches?: readonly string[] | undefined;
  readonly prunedPhantoms: readonly string[];
  readonly prunedRejections?: readonly string[] | undefined;
  readonly recoveredTesting: readonly string[];
  readonly supersededMerged: readonly string[];
}

export interface AutoPushResult {
  readonly error?: string | undefined;
  readonly pushed: boolean;
}

/** Normalizes a worker, research/auto, or reconcile branch name into a canonical slug so repeated attempts and post-merge dedup share one identity. */
export const normalizeBranchSlug = (branch: string): string => {
  const step0 = branch.startsWith("worker/") ? branch.slice(7) : (branch.startsWith("research/auto/") ? branch.slice(14) : branch);
  const step1 = step0.replace(/-e\d+$/, "");
  const step2 = (step1.replace(/^reconcile-/, "")).replace(/-r\d+$/, "");
  const clean = (((step2.toLowerCase()).replace(/[^a-z0-9-]+/g, "-")).replace(/^-+|-+$/g, "")).slice(0, 56);
  return clean.length > 0 ? clean : "branch";
};

/** Returns true iff branch is a strictly isolated research/auto/<date>-<slug> branch whose report.md landed on targetBranch after merge-base and every newly added research/ file on branch already exists on targetBranch (never falsely dropping follow-up runs on the same slug). */
export const isResearchRunCoveredOnTarget = (repoRoot: string, targetBranch: string, branch: string): boolean => {
  const isSafe = assertBranchIsolatedSafety(branch, true);
  if (!(isSafe)) {
    return false;
  }
  const rawSlug = branch.slice(14);
  const slug = rawSlug.replace(/^\d{8}-/, "");
  if (slug.length === 0) {
    return false;
  }
  const reportRel = `research/runs/${slug}/report.md`;
  const catRes = gitExec(repoRoot, ["cat-file", "-e", `${targetBranch}:${reportRel}`]);
  if (!(catRes.ok)) {
    return false;
  }
  const mbRes = gitExec(repoRoot, ["merge-base", targetBranch, branch]);
  const mbSha = mbRes.ok ? mbRes.stdout.trim() : "";
  const reportAtMergeBase = (mbSha.length === 0) || (gitExec(repoRoot, ["cat-file", "-e", `${mbSha}:${reportRel}`])).ok;
  if (reportAtMergeBase) {
    return false;
  }
  const addRes = gitExec(repoRoot, ["diff", "--name-only", "--diff-filter=A", `${targetBranch}...${branch}`, "--", "research/"]);
  let allAddedOnTarget: boolean = addRes.ok;
  if (allAddedOnTarget) {
    for (const rawPath of addRes.stdout.split("\n")) {
      {
        const p = rawPath.trim();
        if (p.length === 0) {
          continue;
        }
        const chk = gitExec(repoRoot, ["cat-file", "-e", `${targetBranch}:${p}`]);
        if (!(chk.ok)) {
          {
            allAddedOnTarget = false;
            break;
          }
        }
      }
    }
  }
  return isResearchBranchCoveredByTarget(isSafe, catRes.ok, reportAtMergeBase, allAddedOnTarget);
};

/** Acquires a PID-fenced lockfile beside the shared queue store, automatically reclaiming locks left behind by dead processes. */
export const acquireMergeQueueLock = (lockDir: string): MergeQueueLockHandle => {
  const lockPath = join(lockDir, "lion-merge-queue.lock");
  try {
    mkdirSync(lockDir, { "recursive": true });
  } catch (mkErr) {
    undefined;
  }
  if (existsSync(lockPath)) {
    try {
      {
        const rawPid = (readFileSync(lockPath, "utf8")).trim();
        const existingPid = Number.parseInt(rawPid, 10);
        if ((existingPid !== process.pid) && isLocalPidAlive(existingPid)) {
          return { "acquired": false, lockPath };
        }
        unlinkSync(lockPath);
      }
    } catch (readLockErr) {
      try {
        unlinkSync(lockPath);
      } catch (rmErr) {
        undefined;
      }
    }
  }
  try {
    {
      writeFileSync(lockPath, String(process.pid), { "encoding": "utf8", "flag": "wx" });
      return { "acquired": true, lockPath };
    }
  } catch (wxErr) {
    return { "acquired": false, lockPath };
  }
};

/** Releases the PID-fenced merge-queue lockfile only when it is still owned by the current process. */
export const releaseMergeQueueLock = (lockPath: string): void => {
  try {
    if (existsSync(lockPath)) {
      {
        const rawPid = (readFileSync(lockPath, "utf8")).trim();
        if (rawPid === String(process.pid)) {
          unlinkSync(lockPath);
        }
      }
    }
  } catch (relErr) {
    undefined;
  }
};

/** Checks whether a local git branch exists, how many commits it is ahead of targetBranch, and whether it is already merged into targetBranch. */
export const inspectBranchState = (repoRoot: string, targetBranch: string, branch: string): MergeQueueBranchState => {
  const ver = gitExec(repoRoot, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  if (!(ver.ok)) {
    return { "ahead": 0, "exists": false, "mergedIntoTarget": false };
  }
  const cnt = gitExec(repoRoot, ["rev-list", "--count", `${targetBranch}..${branch}`]);
  const parsedAhead = Number.parseInt(cnt.stdout, 10);
  const ahead = cnt.ok && Number.isFinite(parsedAhead) ? parsedAhead : 0;
  const anc = gitExec(repoRoot, ["merge-base", "--is-ancestor", branch, targetBranch]);
  return { ahead, "exists": true, "mergedIntoTarget": (anc.ok || (ahead === 0)) };
};

/** Crash-safe pre-cycle recovery: requeues testing rows abandoned by dead mergers (when lockHeld), prunes phantom non-existent branches, supersedes rows already merged into targetBranch, and closes stale reconcile tasks. */
export const recoverStaleMergeQueueItems = async (repoRoot: string, targetBranch: string, storePath: string | undefined, lockHeld: boolean): Promise<MergeQueueRecoveryReport> => {
  const recoveredTesting = [] as string[];
  const prunedPhantoms = [] as string[];
  const supersededMerged = [] as string[];
  const closedReconciles = [] as string[];
  const prunedRejections = [] as string[];
  const readH = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
  let itemRows: readonly Record<string, unknown>[] = [] as readonly Record<string, unknown>[];
  let taskRows: readonly Record<string, unknown>[] = [] as readonly Record<string, unknown>[];
  let rejRows: readonly Record<string, unknown>[] = [] as readonly Record<string, unknown>[];
  try {
    {
      itemRows = await queryRows(readH.session, ["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", "?status"]]);
      taskRows = await queryRows(readH.session, ["query", ["work/task", "?id", "?_t", "?_m", "?status", "?_ts"]]);
      if (readH.session.database.relations.has("work/merge_rejection")) {
        rejRows = await queryRows(readH.session, ["query", ["work/merge_rejection", "?branch", "?_iid", "?_ep", "?_rsn", "?_cf", "?_ts"]]);
      }
      readH.close();
    }
  } catch (scanErr) {
    {
      readH.close();
      throw scanErr;
    }
  }
  const stateCache = new Map<string, MergeQueueBranchState>();
  const getState = (br: string) => {
  const cached = stateCache.get(br);
  if (cached !== undefined) {
    return cached;
  }
  const st = inspectBranchState(repoRoot, targetBranch, br);
  stateCache.set(br, st);
  return st;
};
  const mergedBranches = new Set<string>();
  const mergedSlugs = new Set<string>();
  const taskStatusById = new Map<string, string>();
  for (const tRow of taskRows) {
    {
      const tid = String((tRow["id"] ?? ""));
      const tst = String((tRow["status"] ?? ""));
      taskStatusById.set(tid, tst);
      if (tst === "done") {
        mergedSlugs.add(normalizeBranchSlug(tid));
      }
    }
  }
  for (const row of itemRows) {
    {
      const br = String((row["branch"] ?? ""));
      const st = String((row["status"] ?? ""));
      const bState = getState(br);
      if ((st === "merged") || (bState.exists && bState.mergedIntoTarget)) {
        {
          mergedBranches.add(br);
          mergedSlugs.add(normalizeBranchSlug(br));
        }
      }
    }
  }
  const itemUpdates = [] as { readonly baseSha: string; readonly branch: string; readonly epoch: number; readonly headSha: string; readonly id: string; readonly status: "merged" | "queued" | "rejected" }[];
  const itemsToDismiss = [] as string[];
  const tasksToComplete = new Set<string>();
  const phantomTasksToReopen = [] as { readonly epoch: number; readonly taskId: string }[];
  for (const row of itemRows) {
    {
      const id = String((row["id"] ?? ""));
      const br = String((row["branch"] ?? ""));
      const baseSha = String((row["base_sha"] ?? ""));
      const headSha = String((row["head_sha"] ?? ""));
      const epoch = Number((row["epoch"] ?? 1));
      const st = String((row["status"] ?? ""));
      if (st === "merged") {
        continue;
      }
      const bState = getState(br);
      const slug = normalizeBranchSlug(br);
      const coveredResearch = isResearchRunCoveredOnTarget(repoRoot, targetBranch, br);
      const alreadyMerged = mergedBranches.has(br) || (bState.exists && bState.mergedIntoTarget) || ((st === "rejected") && mergedSlugs.has(slug)) || coveredResearch;
      if (alreadyMerged) {
        {
          itemUpdates.push({ baseSha, "branch": br, epoch, headSha, id, "status": "merged" });
          supersededMerged.push(id);
          if (st === "testing") {
            recoveredTesting.push(`${id}:merged`);
          }
          const tid = extractTaskIdFromMergeItem(id, br);
          if ((tid !== undefined) && (taskStatusById.get(tid) !== "done") && (taskStatusById.get(tid) !== undefined)) {
            tasksToComplete.add(tid);
          }
          continue;
        }
      }
      if (!(bState.exists) && (st === "rejected")) {
        {
          const rejTid = extractTaskIdFromMergeItem(id, br);
          const rejTaskSt = rejTid !== undefined ? taskStatusById.get(rejTid) : undefined;
          if ((rejTaskSt === undefined) || (rejTaskSt === "done")) {
            {
              itemsToDismiss.push(id);
              prunedPhantoms.push(id);
            }
          }
          continue;
        }
      }
      if (!(bState.exists) && ((st === "queued") || (st === "testing"))) {
        {
          itemUpdates.push({ baseSha, "branch": br, epoch, headSha, id, "status": "rejected" });
          prunedPhantoms.push(id);
          if (st === "testing") {
            recoveredTesting.push(`${id}:rejected`);
          }
          const tid = extractTaskIdFromMergeItem(id, br);
          if ((tid !== undefined) && (taskStatusById.get(tid) === "merging")) {
            phantomTasksToReopen.push({ epoch, "taskId": tid });
          }
          continue;
        }
      }
      if (lockHeld && (st === "testing") && bState.exists && !(bState.mergedIntoTarget)) {
        {
          itemUpdates.push({ baseSha, "branch": br, epoch, headSha, id, "status": "queued" });
          recoveredTesting.push(`${id}:requeued`);
        }
      }
    }
  }
  for (const tRow of taskRows) {
    {
      const tid = String((tRow["id"] ?? ""));
      const tst = String((tRow["status"] ?? ""));
      if (tst === "done") {
        continue;
      }
      if (tid.startsWith("reconcile-")) {
        {
          const rSlug = normalizeBranchSlug(tid);
          if (mergedSlugs.has(rSlug)) {
            {
              tasksToComplete.add(tid);
              closedReconciles.push(tid);
            }
          }
        }
      }
    }
  }
  const liveRejectedBranches = new Set<string>();
  for (const row of itemRows) {
    if (String((row["status"] ?? "")) === "rejected") {
      liveRejectedBranches.add(String((row["branch"] ?? "")));
    }
  }
  let hasOrphanRejections: boolean = false;
  for (const rj of rejRows) {
    if (!(liveRejectedBranches.has(String((rj["branch"] ?? ""))))) {
      hasOrphanRejections = true;
    }
  }
  if ((itemUpdates.length > 0) || (itemsToDismiss.length > 0) || (tasksToComplete.size > 0) || (phantomTasksToReopen.length > 0) || hasOrphanRejections) {
    await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => {
  for (const upd of itemUpdates) {
    await enqueueMergeItem(h.session, upd);
  }
  for (const did of itemsToDismiss) {
    await dismissMergeItem(h.session, did);
  }
  for (const tid of tasksToComplete) {
    await completeMergedWorkTask(h.session, tid);
  }
  for (const pt of phantomTasksToReopen) {
    await reopenOrQuarantineWorkTask(h.session, { "agentId": "merge-queue-recovery", "epoch": pt.epoch, "reason": "phantom-branch-pruned", "taskId": pt.taskId });
  }
  const prRes = await pruneOrphanMergeRejections(h.session);
  for (const pbr of prRes.pruned) {
    prunedRejections.push(pbr);
  }
}));
  }
  for (const doneTid of tasksToComplete) {
    taskStatusById.set(doneTid, "done");
  }
  const prunedBranches = lockHeld ? [...(pruneSupersededWorkerBranches(repoRoot, targetBranch, taskStatusById)), ...(pruneMergedResearchBranches(repoRoot, targetBranch))] : ([] as readonly string[]);
  return { closedReconciles, prunedBranches, prunedPhantoms, prunedRejections, recoveredTesting, supersededMerged };
};

/** Extracts trailing -e<epoch> integer suffix from a worker branch name, or 0 when absent. */
const extractBranchEpoch = (branch: string): number => {
  const m = branch.match(/-e(\d+)$/);
  if ((m === null) || (m[1] === undefined)) {
    return 0;
  }
  const parsed = Number.parseInt(m[1], 10);
  return Number.isFinite(parsed) && (parsed > 0) ? parsed : 0;
};

/** Safely deletes local worker/* branches that are not checked out in any active worktree and are already merged into targetBranch, belong to a done task, or are superseded by a higher-epoch branch. */
export const pruneSupersededWorkerBranches = (repoRoot: string, targetBranch: string, taskStatusById: ReadonlyMap<string, string>): readonly string[] => {
  const pruned = [] as string[];
  const listRes = gitExec(repoRoot, ["for-each-ref", "--format=%(refname:short)", "refs/heads/worker/"]);
  if (!(listRes.ok) || (listRes.stdout.length === 0)) {
    return pruned;
  }
  const branches = ((listRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.startsWith("worker/")));
  if (branches.length === 0) {
    return pruned;
  }
  const activeWtBranches = new Set<string>();
  const wtRes = gitExec(repoRoot, ["worktree", "list", "--porcelain"]);
  if (wtRes.ok) {
    for (const rawLine of wtRes.stdout.split("\n")) {
      {
        const line = rawLine.trim();
        if (line.startsWith("branch refs/heads/")) {
          activeWtBranches.add(line.slice(18));
        }
      }
    }
  }
  const maxEpochBySlug = new Map<string, number>();
  for (const br of branches) {
    {
      const slug = normalizeBranchSlug(br);
      const ep = extractBranchEpoch(br);
      const prev = maxEpochBySlug.get(slug) ?? 0;
      if (ep > prev) {
        maxEpochBySlug.set(slug, ep);
      }
    }
  }
  const doneSlugs = new Set<string>();
  for (const entry of taskStatusById.entries()) {
    {
      const tid = entry[0];
      const st = entry[1];
      if (st === "done") {
        doneSlugs.add(normalizeBranchSlug(tid));
      }
    }
  }
  for (const br of branches) {
    {
      const hasActiveWorktree = activeWtBranches.has(br);
      const bState = inspectBranchState(repoRoot, targetBranch, br);
      const slug = normalizeBranchSlug(br);
      const ep = extractBranchEpoch(br);
      const maxEp = maxEpochBySlug.get(slug) ?? ep;
      const isSupersededEpoch = (ep > 0) && (maxEp > ep);
      const isTaskDone = doneSlugs.has(slug);
      if (shouldPruneOrphanWorkerBranch(br.startsWith("worker/"), hasActiveWorktree, bState.mergedIntoTarget, isTaskDone, isSupersededEpoch)) {
        {
          const delRes = gitExec(repoRoot, ["branch", "-D", br]);
          if (delRes.ok) {
            pruned.push(br);
          }
        }
      }
    }
  }
  return pruned;
};

/** Safely deletes local research/auto/* branches that are not checked out in any active worktree and are verified merged into targetBranch (ancestor) or strictly covered on targetBranch. */
export const pruneMergedResearchBranches = (repoRoot: string, targetBranch: string): readonly string[] => {
  const pruned = [] as string[];
  const listRes = gitExec(repoRoot, ["for-each-ref", "--format=%(refname:short)", "refs/heads/research/auto/"]);
  if (!(listRes.ok) || (listRes.stdout.length === 0)) {
    return pruned;
  }
  const branches = ((listRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => assertBranchIsolatedSafety(l, true)));
  if (branches.length === 0) {
    return pruned;
  }
  const activeWtBranches = new Set<string>();
  const wtRes = gitExec(repoRoot, ["worktree", "list", "--porcelain"]);
  if (wtRes.ok) {
    for (const rawLine of wtRes.stdout.split("\n")) {
      {
        const line = rawLine.trim();
        if (line.startsWith("branch refs/heads/")) {
          activeWtBranches.add(line.slice(18));
        }
      }
    }
  }
  for (const br of branches) {
    {
      const hasActiveWorktree = activeWtBranches.has(br);
      const bState = inspectBranchState(repoRoot, targetBranch, br);
      const isCovered = bState.mergedIntoTarget ? false : isResearchRunCoveredOnTarget(repoRoot, targetBranch, br);
      if (shouldPruneMergedResearchBranch(assertBranchIsolatedSafety(br, true), hasActiveWorktree, bState.mergedIntoTarget, isCovered)) {
        {
          const delRes = gitExec(repoRoot, ["branch", "-D", br]);
          if (delRes.ok) {
            pruned.push(br);
          }
        }
      }
    }
  }
  return pruned;
};

/** Post-merge deduplication: supersedes older rejected merge items for newly merged branches (or reconciled slugs), auto-closes open reconcile-<slug>-r* tasks, and safely prunes superseded/merged local worker/* branches. */
export const reconcileMergedBranchesInDb = async (repoRoot: string, storePath: string | undefined, mergedBranches: readonly string[], targetBranch = "main"): Promise<{ readonly closedReconciles: readonly string[]; readonly prunedBranches: readonly string[]; readonly supersededItems: readonly string[] }> => {
  const closedReconciles = [] as string[];
  const supersededItems = [] as string[];
  if (mergedBranches.length === 0) {
    return { closedReconciles, "prunedBranches": ([] as string[]), supersededItems };
  }
  const exactSet = new Set<string>(mergedBranches);
  const slugSet = new Set<string>();
  const reconciledSlugs = new Set<string>();
  const taskStatusById = new Map<string, string>();
  for (const br of mergedBranches) {
    {
      const sl = normalizeBranchSlug(br);
      slugSet.add(sl);
      if (br.includes("reconcile-")) {
        reconciledSlugs.add(sl);
      }
    }
  }
  await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => {
  const mRows = await queryRows(h.session, ["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", "?status"]]);
  for (const row of mRows) {
    {
      const st = String((row["status"] ?? ""));
      if (st === "merged") {
        continue;
      }
      const id = String((row["id"] ?? ""));
      const br = String((row["branch"] ?? ""));
      const sl = normalizeBranchSlug(br);
      if (exactSet.has(br) || ((st === "rejected") && slugSet.has(sl))) {
        {
          await enqueueMergeItem(h.session, { "baseSha": String((row["base_sha"] ?? "")), "branch": br, "epoch": Number((row["epoch"] ?? 1)), "headSha": String((row["head_sha"] ?? "")), id, "status": "merged" });
          supersededItems.push(id);
        }
      }
    }
  }
  const tRows = await queryRows(h.session, ["query", ["work/task", "?id", "?_t", "?_m", "?status", "?_ts"]]);
  for (const tRow of tRows) {
    {
      const tid = String((tRow["id"] ?? ""));
      const tst = String((tRow["status"] ?? ""));
      taskStatusById.set(tid, tst);
      if (tst === "done") {
        continue;
      }
      if (tid.startsWith("reconcile-") && slugSet.has(normalizeBranchSlug(tid))) {
        {
          await completeMergedWorkTask(h.session, tid);
          taskStatusById.set(tid, "done");
          closedReconciles.push(tid);
        }
      }
      if (reconciledSlugs.has(normalizeBranchSlug(tid))) {
        {
          await completeMergedWorkTask(h.session, tid);
          taskStatusById.set(tid, "done");
        }
      }
    }
  }
  return await pruneOrphanMergeRejections(h.session);
}));
  const prunedBranches = [...(pruneSupersededWorkerBranches(repoRoot, targetBranch, taskStatusById)), ...(pruneMergedResearchBranches(repoRoot, targetBranch))];
  return { closedReconciles, prunedBranches, supersededItems };
};

/** Best-effort non-fatal git push origin <targetBranch> when --auto-push is enabled and an origin remote exists. */
export const tryAutoPushTargetBranch = (repoRoot: string, targetBranch: string): AutoPushResult => {
  const rem = gitExec(repoRoot, ["remote", "get-url", "origin"]);
  if (!(rem.ok)) {
    return { "error": "no-origin-remote", "pushed": false };
  }
  const pushRes = gitExec(repoRoot, ["push", "origin", targetBranch]);
  if (pushRes.ok) {
    return { "pushed": true };
  }
  return { "error": (pushRes.stderr.length > 0 ? pushRes.stderr : "git-push-failed"), "pushed": false };
};

/** Resolves the directory holding lion-merge-queue.lock beside the shared SQLite queue store. */
export const resolveMergeLockDir = (repoRoot: string, storePath: string | undefined): string => {
  if (storePath !== undefined) {
    return dirname(storePath);
  }
  return join(repoRoot, ".cache/project-db");
};

/** Loads existing non-merged work/merge_item rows indexed by branch so explicit --branches merge runs reuse existing item IDs instead of minting duplicate branch:<name> rows. */
export const loadExistingMergeItemsByBranch = async (repoRoot: string, storePath: string | undefined): Promise<Map<string, { readonly epoch: number; readonly id: string; readonly status: string }>> => {
  const existingMergeByBranch = new Map<string, { readonly epoch: number; readonly id: string; readonly status: string }>();
  const exHandle = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
  try {
    {
      const allMergeRows = await queryRows(exHandle.session, ["query", ["work/merge_item", "?id", "?branch", "?_b", "?_h", "?epoch", "?status"]]);
      exHandle.close();
      for (const mRow of allMergeRows) {
        {
          const mBr = String((mRow["branch"] ?? ""));
          const mId = String((mRow["id"] ?? ""));
          const mSt = String((mRow["status"] ?? ""));
          const mEp = Number((mRow["epoch"] ?? 1));
          if ((mBr.length === 0) || (mId.length === 0) || (mSt === "merged")) {
            continue;
          }
          const prev = existingMergeByBranch.get(mBr);
          if ((prev === undefined) || (mSt === "queued") || ((mSt === "testing") && (prev.status !== "queued")) || ((mSt === "rejected") && mId.startsWith("mq-") && !(prev.id.startsWith("mq-")))) {
            existingMergeByBranch.set(mBr, { "epoch": mEp, "id": mId, "status": mSt });
          }
        }
      }
    }
  } catch (exErr) {
    {
      exHandle.close();
      throw exErr;
    }
  }
  return existingMergeByBranch;
};

/** Finds the worktree directory (primary or sibling) that currently has refs/heads/<targetBranch> checked out, if any. */
export const findCheckedOutBranchWorktree = (repoRoot: string, targetBranch: string): string | undefined => {
  const res = gitExec(repoRoot, ["worktree", "list", "--porcelain"]);
  if (!(res.ok)) {
    return undefined;
  }
  const wantRef = `branch refs/heads/${targetBranch}`;
  let currentWt: string | undefined = undefined;
  for (const line of res.stdout.split("\n")) {
    {
      const trimmed = line.trim();
      if (trimmed.startsWith("worktree ")) {
        currentWt = trimmed.slice(9);
      } else if ((trimmed === wantRef) && (currentWt !== undefined)) {
        return currentWt;
      }
    }
  }
  return undefined;
};

/** Atomically advances refs/heads/<targetBranch> from expectedOldSha to newSha using git update-ref compare-and-swap, verifying cleanliness and synchronizing whichever worktree has targetBranch checked out. */
export const advanceTargetRefCas = (repoRoot: string, targetBranch: string, newSha: string, expectedOldSha: string): void => {
  const ref = `refs/heads/${targetBranch}`;
  const checkedOutWt = findCheckedOutBranchWorktree(repoRoot, targetBranch);
  if (checkedOutWt !== undefined) {
    {
      const dirty = gitExec(checkedOutWt, ["status", "--porcelain", "--untracked-files=no"]);
      if (dirty.ok && (dirty.stdout.length > 0)) {
        throw new Error(`Refusing CAS update-ref for ${ref}: checked-out worktree ${checkedOutWt} has uncommitted changes.`);
      }
    }
  }
  const upd = gitExec(repoRoot, ["update-ref", ref, newSha, expectedOldSha]);
  if (!(upd.ok)) {
    throw new Error(`Atomic CAS git update-ref failed for ${ref}: ${upd.stderr}`);
  }
  if (checkedOutWt !== undefined) {
    gitExec(checkedOutWt, ["reset", "--hard", newSha]);
  }
  return;
};

/** Resolves a git ref to its full commit SHA using cleanGitEnv. */
export const resolveGitSha = (repoRoot: string, ref: string): string => {
  const res = gitExec(repoRoot, ["rev-parse", ref]);
  if (!(res.ok)) {
    throw new Error(`git rev-parse ${ref} failed: ${res.stderr}`);
  }
  return res.stdout;
};

/** Normalizes a rejected worker, research/auto, or reconcile branch name into a canonical slug so repeated reconciliation attempts share the same bounded attempt counter. */
export const buildReconcileSlug = (branch: string): string =>
  normalizeBranchSlug(branch);
