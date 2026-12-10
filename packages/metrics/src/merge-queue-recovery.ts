/**
 * Crash-safe PID-fenced merge-queue lock, stale testing-row recovery, phantom branch pruning, merged-branch deduplication with reconcile auto-close, and optional origin auto-push for bun run merge-queue.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitExec, isLocalPidAlive } from "./hot-reload.ts";
import { canPruneTempWorktree, isActiveMergeItemStatus } from "./ops-kernel.ts";
import {
  openSharedQueueSession,
  type SharedQueueSessionHandle,
  withSharedQueueRetry,
} from "./queue-cli.ts";
import {
  assertBranchIsolatedSafety,
  isResearchBranchCoveredByTarget,
  shouldPruneMergedResearchBranch,
} from "./research-runner-kernel.ts";
import {
  canonicalWorkTaskSlug,
  completeMergedWorkTask,
  dismissMergeItem,
  enqueueMergeItem,
  extractTaskIdFromMergeItem,
  isReconcileOrAutoMergeItem,
  pruneOrphanMergeRejections,
  queryRows,
  reopenWorkTaskForContinuousRetry,
} from "./work-queue.ts";
import { shouldCloseParentTaskOnMerge } from "./work-queue-kernel.ts";
import { shouldPruneOrphanWorkerBranch } from "./worker-procedure-kernel.ts";
import { isWorktreeDirty, readWorktreeOwnerPid } from "./worktree-lifecycle.ts";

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
  readonly prunedWorktrees?: readonly string[] | undefined;
  readonly recoveredTesting: readonly string[];
  readonly supersededMerged: readonly string[];
}

export interface AutoPushResult {
  readonly error?: string | undefined;
  readonly pushed: boolean;
}

export const DEFAULT_TEMP_WORKTREE_MIN_AGE_MS: number = 900_000;

/** Normalizes a worker, research/auto, reconcile, or mq-auto branch name into a canonical slug so repeated attempts and post-merge dedup share one identity. */
export const normalizeBranchSlug = (branch: string): string =>
  canonicalWorkTaskSlug(branch);

/** Returns true iff branch is a strictly isolated research/auto/<date>-<slug> branch whose report.md landed on targetBranch after merge-base and every newly added research/ file on branch already exists on targetBranch (never falsely dropping follow-up runs on the same slug). */
export const isResearchRunCoveredOnTarget = (
  repoRoot: string,
  targetBranch: string,
  branch: string
): boolean => {
  const isSafe = assertBranchIsolatedSafety(branch, true);
  if (!isSafe) {
    return false;
  }
  const rawSlug = branch.slice(14);
  const slug = rawSlug.replace(/^\d{8}-/, "");
  if (slug.length === 0) {
    return false;
  }
  const reportRel = `research/runs/${slug}/report.md`;
  const catRes = gitExec(repoRoot, [
    "cat-file",
    "-e",
    `${targetBranch}:${reportRel}`,
  ]);
  if (!catRes.ok) {
    return false;
  }
  const mbRes = gitExec(repoRoot, ["merge-base", targetBranch, branch]);
  const mbSha = mbRes.ok ? mbRes.stdout.trim() : "";
  const reportAtMergeBase =
    mbSha.length === 0 ||
    gitExec(repoRoot, ["cat-file", "-e", `${mbSha}:${reportRel}`]).ok;
  if (reportAtMergeBase) {
    return false;
  }
  const addRes = gitExec(repoRoot, [
    "diff",
    "--name-only",
    "--diff-filter=A",
    `${targetBranch}...${branch}`,
    "--",
    "research/",
  ]);
  let allAddedOnTarget: boolean = addRes.ok;
  if (allAddedOnTarget) {
    for (const rawPath of addRes.stdout.split("\n")) {
      const p = rawPath.trim();
      if (p.length === 0) {
        continue;
      }
      const chk = gitExec(repoRoot, ["cat-file", "-e", `${targetBranch}:${p}`]);
      if (!chk.ok) {
        allAddedOnTarget = false;
        break;
      }
    }
  }
  return isResearchBranchCoveredByTarget(
    isSafe,
    catRes.ok,
    reportAtMergeBase,
    allAddedOnTarget
  );
};

/** Acquires a PID-fenced lockfile beside the shared queue store, automatically reclaiming locks left behind by dead processes. */
export const acquireMergeQueueLock = (
  lockDir: string
): MergeQueueLockHandle => {
  const lockPath = join(lockDir, "lion-merge-queue.lock");
  try {
    mkdirSync(lockDir, { recursive: true });
  } catch (mkErr) {
    undefined;
  }
  if (existsSync(lockPath)) {
    try {
      const rawPid = readFileSync(lockPath, "utf8").trim();
      const existingPid = Number.parseInt(rawPid, 10);
      if (existingPid !== process.pid && isLocalPidAlive(existingPid)) {
        return { acquired: false, lockPath };
      }
      unlinkSync(lockPath);
    } catch (readLockErr) {
      try {
        unlinkSync(lockPath);
      } catch (rmErr) {
        undefined;
      }
    }
  }
  try {
    writeFileSync(lockPath, String(process.pid), {
      encoding: "utf8",
      flag: "wx",
    });
    return { acquired: true, lockPath };
  } catch (wxErr) {
    return { acquired: false, lockPath };
  }
};

/** Releases the PID-fenced merge-queue lockfile only when it is still owned by the current process. */
export const releaseMergeQueueLock = (lockPath: string): void => {
  try {
    if (existsSync(lockPath)) {
      const rawPid = readFileSync(lockPath, "utf8").trim();
      if (rawPid === String(process.pid)) {
        unlinkSync(lockPath);
      }
    }
  } catch (relErr) {
    undefined;
  }
};

/** Checks whether a local git branch exists, how many commits it is ahead of targetBranch, and whether it is already merged into targetBranch. */
export const inspectBranchState = (
  repoRoot: string,
  targetBranch: string,
  branch: string
): MergeQueueBranchState => {
  const ver = gitExec(repoRoot, [
    "rev-parse",
    "--verify",
    "--quiet",
    `refs/heads/${branch}`,
  ]);
  if (!ver.ok) {
    return { ahead: 0, exists: false, mergedIntoTarget: false };
  }
  const cnt = gitExec(repoRoot, [
    "rev-list",
    "--count",
    `${targetBranch}..${branch}`,
  ]);
  const parsedAhead = Number.parseInt(cnt.stdout, 10);
  const ahead = cnt.ok && Number.isFinite(parsedAhead) ? parsedAhead : 0;
  const anc = gitExec(repoRoot, [
    "merge-base",
    "--is-ancestor",
    branch,
    targetBranch,
  ]);
  return { ahead, exists: true, mergedIntoTarget: anc.ok || ahead === 0 };
};

/** Crash-safe pre-cycle recovery: requeues testing rows abandoned by dead mergers (when lockHeld), prunes phantom non-existent branches, supersedes rows already merged into targetBranch, and closes stale reconcile tasks. */
export const recoverStaleMergeQueueItems = async (
  repoRoot: string,
  targetBranch: string,
  storePath: string | undefined,
  lockHeld: boolean
): Promise<MergeQueueRecoveryReport> => {
  const recoveredTesting = [] as string[];
  const prunedPhantoms = [] as string[];
  const supersededMerged = [] as string[];
  const closedReconciles = [] as string[];
  const prunedRejections = [] as string[];
  const readH = await openSharedQueueSession(repoRoot, storePath, {
    readOnly: true,
  });
  let itemRows: readonly Record<string, unknown>[] = [] as readonly Record<
    string,
    unknown
  >[];
  let taskRows: readonly Record<string, unknown>[] = [] as readonly Record<
    string,
    unknown
  >[];
  let rejRows: readonly Record<string, unknown>[] = [] as readonly Record<
    string,
    unknown
  >[];
  let provRows: readonly Record<string, unknown>[] = [] as readonly Record<
    string,
    unknown
  >[];
  let qaReviewRows: readonly Record<string, unknown>[] = [] as readonly Record<
    string,
    unknown
  >[];
  try {
    itemRows = await queryRows(readH.session, [
      "query",
      [
        "work/merge_item",
        "?id",
        "?branch",
        "?base_sha",
        "?head_sha",
        "?epoch",
        "?status",
      ],
    ]);
    taskRows = await queryRows(readH.session, [
      "query",
      ["work/task", "?id", "?_t", "?_m", "?status", "?created"],
    ]);
    if (readH.session.database.relations.has("work/merge_rejection")) {
      rejRows = await queryRows(readH.session, [
        "query",
        [
          "work/merge_rejection",
          "?branch",
          "?_iid",
          "?_ep",
          "?_rsn",
          "?_cf",
          "?_ts",
        ],
      ]);
    }
    if (readH.session.database.relations.has("work/task_provenance")) {
      provRows = await queryRows(readH.session, [
        "query",
        [
          "work/task_provenance",
          "?tid",
          "?_ok",
          "?oref",
          "?_by",
          "?_rat",
          "?_gid",
          "?_ts",
        ],
      ]);
    }
    if (readH.session.database.relations.has("work/qa_review")) {
      qaReviewRows = await queryRows(readH.session, [
        "query",
        ["work/qa_review", "?tid", "?ep", "?verdict", "?_mk", "?_n", "?_ts"],
      ]);
    }
    readH.close();
  } catch (scanErr) {
    readH.close();
    throw scanErr;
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
    const tid = String(tRow["id"] ?? "");
    const tst = String(tRow["status"] ?? "");
    taskStatusById.set(tid, tst);
    if (tst === "done") {
      mergedSlugs.add(normalizeBranchSlug(tid));
    }
  }
  const maxActiveEpochBySlug = new Map<string, number>();
  for (const row of itemRows) {
    const br = String(row["branch"] ?? "");
    const st = String(row["status"] ?? "");
    const bState = getState(br);
    if (st === "merged" || (bState.exists && bState.mergedIntoTarget)) {
      mergedBranches.add(br);
      mergedSlugs.add(normalizeBranchSlug(br));
    }
    if (
      isActiveMergeItemStatus(st) &&
      br.startsWith("worker/") &&
      bState.exists &&
      !bState.mergedIntoTarget &&
      bState.ahead > 0
    ) {
      const ep = extractBranchEpoch(br);
      const sl = normalizeBranchSlug(br);
      if (ep > (maxActiveEpochBySlug.get(sl) ?? 0)) {
        maxActiveEpochBySlug.set(sl, ep);
      }
    }
  }
  const supersededRegressionTaskIds = new Set<string>();
  for (const regPrefix of [
    "fix-alignment-regression-",
    "fix-eval-regression-",
  ]) {
    let winnerTid = "";
    let winnerRank = -1;
    let winnerCreated = -1;
    for (const tRow of taskRows) {
      const tid = String(tRow["id"] ?? "");
      const tst = String(tRow["status"] ?? "");
      if (tst === "done" || !tid.startsWith(regPrefix)) {
        continue;
      }
      const rank = tst === "claimed" ? 3 : tst === "merging" ? 2 : 1;
      const created = Number(tRow["created"] ?? 0);
      if (
        rank > winnerRank ||
        (rank === winnerRank && created > winnerCreated) ||
        (rank === winnerRank &&
          created === winnerCreated &&
          tid.localeCompare(winnerTid) > 0)
      ) {
        winnerTid = tid;
        winnerRank = rank;
        winnerCreated = created;
      }
    }
    if (winnerTid.length > 0) {
      for (const tRow of taskRows) {
        const tid = String(tRow["id"] ?? "");
        const tst = String(tRow["status"] ?? "");
        if (
          tid.startsWith(regPrefix) &&
          tid !== winnerTid &&
          tst !== "done" &&
          tst !== "claimed"
        ) {
          supersededRegressionTaskIds.add(tid);
        }
      }
    }
  }
  const itemUpdates = [] as {
    readonly baseSha: string;
    readonly branch: string;
    readonly epoch: number;
    readonly headSha: string;
    readonly id: string;
    readonly status: "merged" | "queued" | "rejected";
  }[];
  const itemsToDismiss = [] as string[];
  const tasksToComplete = new Set<string>();
  const phantomTasksToReopen = [] as {
    readonly epoch: number;
    readonly taskId: string;
  }[];
  for (const row of itemRows) {
    const id = String(row["id"] ?? "");
    const br = String(row["branch"] ?? "");
    const baseSha = String(row["base_sha"] ?? "");
    const headSha = String(row["head_sha"] ?? "");
    const epoch = Number(row["epoch"] ?? 1);
    const st = String(row["status"] ?? "");
    if (st === "merged") {
      const doneTid = extractTaskIdFromMergeItem(id, br);
      if (
        doneTid !== undefined &&
        taskStatusById.get(doneTid) !== undefined &&
        taskStatusById.get(doneTid) !== "done" &&
        !hasFailedQaAtOrAfterEpoch(qaReviewRows, doneTid, epoch)
      ) {
        tasksToComplete.add(doneTid);
      }
      continue;
    }
    const bState = getState(br);
    const slug = normalizeBranchSlug(br);
    const coveredResearch = isResearchRunCoveredOnTarget(
      repoRoot,
      targetBranch,
      br
    );
    const alreadyMerged =
      mergedBranches.has(br) ||
      (bState.exists && bState.mergedIntoTarget) ||
      (st === "rejected" && mergedSlugs.has(slug)) ||
      coveredResearch;
    if (alreadyMerged) {
      itemUpdates.push({
        baseSha,
        branch: br,
        epoch,
        headSha,
        id,
        status: "merged",
      });
      supersededMerged.push(id);
      if (st === "testing") {
        recoveredTesting.push(`${id}:merged`);
      }
      const tid = extractTaskIdFromMergeItem(id, br);
      if (
        tid !== undefined &&
        taskStatusById.get(tid) !== "done" &&
        taskStatusById.get(tid) !== undefined
      ) {
        tasksToComplete.add(tid);
      }
      continue;
    }
    if (isActiveMergeItemStatus(st) && br.startsWith("worker/")) {
      const activeTid = extractTaskIdFromMergeItem(id, br);
      const brEp = extractBranchEpoch(br);
      const maxActiveEp = maxActiveEpochBySlug.get(slug) ?? 0;
      const autoWipSubj =
        id.startsWith("mq-auto-") && bState.exists
          ? gitExec(repoRoot, ["log", "-1", "--format=%s", br]).stdout.trim()
          : "";
      const isSupersededActive =
        autoWipSubj.startsWith("wip(worker):") ||
        (activeTid !== undefined &&
          (supersededRegressionTaskIds.has(activeTid) ||
            ((activeTid.startsWith("fix-alignment-regression-") ||
              activeTid.startsWith("fix-eval-regression-")) &&
              taskStatusById.get(activeTid) === "done"))) ||
        (id.startsWith("mq-auto-") && mergedSlugs.has(slug)) ||
        (brEp > 0 && maxActiveEp > brEp);
      if (isSupersededActive) {
        itemsToDismiss.push(id);
        supersededMerged.push(id);
        continue;
      }
    }
    if (!bState.exists && st === "rejected") {
      const rejTid = extractTaskIdFromMergeItem(id, br);
      const rejTaskSt =
        rejTid === undefined ? undefined : taskStatusById.get(rejTid);
      if (rejTaskSt === undefined || rejTaskSt === "done") {
        itemsToDismiss.push(id);
        prunedPhantoms.push(id);
      }
      continue;
    }
    if (!bState.exists && (st === "queued" || st === "testing")) {
      itemUpdates.push({
        baseSha,
        branch: br,
        epoch,
        headSha,
        id,
        status: "rejected",
      });
      prunedPhantoms.push(id);
      if (st === "testing") {
        recoveredTesting.push(`${id}:rejected`);
      }
      const tid = extractTaskIdFromMergeItem(id, br);
      if (tid !== undefined && taskStatusById.get(tid) === "merging") {
        phantomTasksToReopen.push({ epoch, taskId: tid });
      }
      continue;
    }
    if (
      lockHeld &&
      st === "testing" &&
      bState.exists &&
      !bState.mergedIntoTarget
    ) {
      itemUpdates.push({
        baseSha,
        branch: br,
        epoch,
        headSha,
        id,
        status: "queued",
      });
      recoveredTesting.push(`${id}:requeued`);
    }
  }
  for (const tRow of taskRows) {
    const tid = String(tRow["id"] ?? "");
    const tst = String(tRow["status"] ?? "");
    if (tst === "done") {
      continue;
    }
    if (tid.startsWith("reconcile-")) {
      const rSlug = normalizeBranchSlug(tid);
      if (mergedSlugs.has(rSlug)) {
        tasksToComplete.add(tid);
        closedReconciles.push(tid);
      }
    }
    if (supersededRegressionTaskIds.has(tid)) {
      tasksToComplete.add(tid);
      closedReconciles.push(tid);
    }
    if (tst === "quarantined") {
      if (mergedSlugs.has(normalizeBranchSlug(tid))) {
        tasksToComplete.add(tid);
      } else {
        phantomTasksToReopen.push({ epoch: 1, taskId: tid });
      }
    }
  }
  for (const pTid of findParentTasksClosedByReconcileOrAuto(
    itemRows,
    taskRows,
    provRows,
    qaReviewRows,
    mergedBranches
  )) {
    tasksToComplete.add(pTid);
  }
  const liveRejectedBranches = new Set<string>();
  for (const row of itemRows) {
    if (String(row["status"] ?? "") === "rejected") {
      liveRejectedBranches.add(String(row["branch"] ?? ""));
    }
  }
  let hasOrphanRejections = false;
  for (const rj of rejRows) {
    if (!liveRejectedBranches.has(String(rj["branch"] ?? ""))) {
      hasOrphanRejections = true;
    }
  }
  if (
    itemUpdates.length > 0 ||
    itemsToDismiss.length > 0 ||
    tasksToComplete.size > 0 ||
    phantomTasksToReopen.length > 0 ||
    hasOrphanRejections
  ) {
    await withSharedQueueRetry(
      repoRoot,
      storePath,
      async (h: SharedQueueSessionHandle) => {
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
          await reopenWorkTaskForContinuousRetry(h.session, {
            agentId: "merge-queue-recovery",
            epoch: pt.epoch,
            reason: "phantom-branch-pruned",
            taskId: pt.taskId,
          });
        }
        const prRes = await pruneOrphanMergeRejections(h.session);
        for (const pbr of prRes.pruned) {
          prunedRejections.push(pbr);
        }
      }
    );
  }
  for (const doneTid of tasksToComplete) {
    taskStatusById.set(doneTid, "done");
  }
  const updatedStatusById = new Map<string, string>();
  for (const upd of itemUpdates) {
    updatedStatusById.set(upd.id, upd.status);
  }
  const dismissedIds = new Set<string>(itemsToDismiss);
  const activeMergeBranches = new Set<string>();
  for (const row of itemRows) {
    const id = String(row["id"] ?? "");
    if (dismissedIds.has(id)) {
      continue;
    }
    const effSt = updatedStatusById.get(id) ?? String(row["status"] ?? "");
    const br = String(row["branch"] ?? "");
    if (br.length > 0 && isActiveMergeItemStatus(effSt)) {
      activeMergeBranches.add(br);
    }
  }
  const activeWorkerBranches = new Set<string>();
  for (const activeBr of activeMergeBranches) {
    activeWorkerBranches.add(activeBr);
  }
  for (const tr of taskRows) {
    const tst = String(tr["status"] ?? "");
    if (tst === "claimed" || tst === "merging") {
      activeWorkerBranches.add(normalizeBranchSlug(String(tr["id"] ?? "")));
    }
  }
  const wtHygiene = lockHeld
    ? pruneStaleTempWorktrees(
        repoRoot,
        targetBranch,
        activeWorkerBranches,
        false
      )
    : {
        prunedBranches: [] as readonly string[],
        prunedPaths: [] as readonly string[],
      };
  const prunedBranches = lockHeld
    ? [
        ...pruneSupersededWorkerBranches(
          repoRoot,
          targetBranch,
          taskStatusById,
          activeMergeBranches
        ),
        ...pruneMergedResearchBranches(repoRoot, targetBranch),
      ]
    : ([] as readonly string[]);
  return {
    closedReconciles,
    prunedBranches,
    prunedPhantoms,
    prunedRejections,
    recoveredTesting,
    supersededMerged,
    prunedWorktrees: wtHygiene.prunedPaths,
  };
};

/** Extracts trailing -e<epoch> integer suffix from a worker branch name, or 0 when absent. */
export const extractBranchEpoch = (branch: string): number => {
  const m = branch.match(/-e(\d+)$/);
  if (m === null || m[1] === undefined) {
    return 0;
  }
  const parsed = Number.parseInt(m[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

/** Fail-closed worker branch prune guard: never deletes non-worker branches, branches checked out in an active worktree, or any branch with an active queued/testing/bisected work/merge_item even when an earlier epoch or reconcile task for the same slug is done. */
export const canPruneWorkerBranch = (
  isWorkerBranch: boolean,
  hasActiveWorktree: boolean,
  hasActiveMergeItem: boolean,
  isMergedIntoTarget: boolean,
  isTaskDone: boolean,
  isSupersededEpoch: boolean
): boolean =>
  isWorkerBranch &&
  !hasActiveWorktree &&
  !hasActiveMergeItem &&
  (isMergedIntoTarget || isTaskDone || isSupersededEpoch);

/** Safely deletes local worker/* branches that are not checked out in any active worktree, have no active queued/testing/bisected work/merge_item, and are already merged into targetBranch, belong to a done task, or are superseded by a higher-epoch branch. */
export const pruneSupersededWorkerBranches = (
  repoRoot: string,
  targetBranch: string,
  taskStatusById: ReadonlyMap<string, string>,
  activeMergeBranches: ReadonlySet<string> = new Set<string>()
): readonly string[] => {
  const pruned = [] as string[];
  const listRes = gitExec(repoRoot, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/heads/worker/",
  ]);
  if (!listRes.ok || listRes.stdout.length === 0) {
    return pruned;
  }
  const branches = listRes.stdout
    .split("\n")
    .map((l: string) => l.trim())
    .filter((l: string) => l.startsWith("worker/"));
  if (branches.length === 0) {
    return pruned;
  }
  const activeWtBranches = new Set<string>();
  const wtRes = gitExec(repoRoot, ["worktree", "list", "--porcelain"]);
  if (wtRes.ok) {
    for (const rawLine of wtRes.stdout.split("\n")) {
      const line = rawLine.trim();
      if (line.startsWith("branch refs/heads/")) {
        activeWtBranches.add(line.slice(18));
      }
    }
  }
  const maxEpochBySlug = new Map<string, number>();
  for (const br of branches) {
    const slug = normalizeBranchSlug(br);
    const ep = extractBranchEpoch(br);
    const prev = maxEpochBySlug.get(slug) ?? 0;
    if (ep > prev) {
      maxEpochBySlug.set(slug, ep);
    }
  }
  const doneSlugs = new Set<string>();
  for (const entry of taskStatusById.entries()) {
    const tid = entry[0];
    const st = entry[1];
    if (st === "done") {
      doneSlugs.add(normalizeBranchSlug(tid));
    }
  }
  for (const br of branches) {
    const hasActiveWorktree = activeWtBranches.has(br);
    const hasActiveMergeItem = activeMergeBranches.has(br);
    const bState = inspectBranchState(repoRoot, targetBranch, br);
    const slug = normalizeBranchSlug(br);
    const ep = extractBranchEpoch(br);
    const maxEp = maxEpochBySlug.get(slug) ?? ep;
    const isSupersededEpoch = ep > 0 && maxEp > ep;
    const isTaskDone = doneSlugs.has(slug);
    const isWorkerBranch = br.startsWith("worker/");
    if (
      canPruneWorkerBranch(
        isWorkerBranch,
        hasActiveWorktree,
        hasActiveMergeItem,
        bState.mergedIntoTarget,
        isTaskDone,
        isSupersededEpoch
      ) &&
      shouldPruneOrphanWorkerBranch(
        isWorkerBranch,
        hasActiveWorktree,
        bState.mergedIntoTarget,
        isTaskDone,
        isSupersededEpoch
      )
    ) {
      const delRes = gitExec(repoRoot, ["branch", "-D", br]);
      if (delRes.ok) {
        pruned.push(br);
      }
    }
  }
  return pruned;
};

/** Safely deletes local research/auto/* branches that are not checked out in any active worktree and are verified merged into targetBranch (ancestor) or strictly covered on targetBranch. */
export const pruneMergedResearchBranches = (
  repoRoot: string,
  targetBranch: string
): readonly string[] => {
  const pruned = [] as string[];
  const listRes = gitExec(repoRoot, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/heads/research/auto/",
  ]);
  if (!listRes.ok || listRes.stdout.length === 0) {
    return pruned;
  }
  const branches = listRes.stdout
    .split("\n")
    .map((l: string) => l.trim())
    .filter((l: string) => assertBranchIsolatedSafety(l, true));
  if (branches.length === 0) {
    return pruned;
  }
  const activeWtBranches = new Set<string>();
  const wtRes = gitExec(repoRoot, ["worktree", "list", "--porcelain"]);
  if (wtRes.ok) {
    for (const rawLine of wtRes.stdout.split("\n")) {
      const line = rawLine.trim();
      if (line.startsWith("branch refs/heads/")) {
        activeWtBranches.add(line.slice(18));
      }
    }
  }
  for (const br of branches) {
    const hasActiveWorktree = activeWtBranches.has(br);
    const bState = inspectBranchState(repoRoot, targetBranch, br);
    const isCovered = bState.mergedIntoTarget
      ? false
      : isResearchRunCoveredOnTarget(repoRoot, targetBranch, br);
    if (
      shouldPruneMergedResearchBranch(
        assertBranchIsolatedSafety(br, true),
        hasActiveWorktree,
        bState.mergedIntoTarget,
        isCovered
      )
    ) {
      const delRes = gitExec(repoRoot, ["branch", "-D", br]);
      if (delRes.ok) {
        pruned.push(br);
      }
    }
  }
  return pruned;
};

/** Post-merge deduplication: supersedes older rejected merge items for newly merged branches (or reconciled/mq-auto slugs), auto-closes open reconcile-<slug>-r* and parent work/task rows, and safely prunes superseded/merged local worker/* branches. */
export const reconcileMergedBranchesInDb = async (
  repoRoot: string,
  storePath: string | undefined,
  mergedBranches: readonly string[],
  targetBranch = "main"
): Promise<{
  readonly closedReconciles: readonly string[];
  readonly prunedBranches: readonly string[];
  readonly supersededItems: readonly string[];
}> => {
  const closedReconciles = [] as string[];
  const supersededItems = [] as string[];
  if (mergedBranches.length === 0) {
    return {
      closedReconciles,
      prunedBranches: [] as string[],
      supersededItems,
    };
  }
  const exactSet = new Set<string>(mergedBranches);
  const slugSet = new Set<string>();
  const taskStatusById = new Map<string, string>();
  const activeMergeBranches = new Set<string>();
  for (const br of mergedBranches) {
    slugSet.add(normalizeBranchSlug(br));
  }
  await withSharedQueueRetry(
    repoRoot,
    storePath,
    async (h: SharedQueueSessionHandle) => {
      activeMergeBranches.clear();
      const mRows = await queryRows(h.session, [
        "query",
        [
          "work/merge_item",
          "?id",
          "?branch",
          "?base_sha",
          "?head_sha",
          "?epoch",
          "?status",
        ],
      ]);
      const tRows = await queryRows(h.session, [
        "query",
        ["work/task", "?id", "?_t", "?_m", "?status", "?_ts"],
      ]);
      let provRows: readonly Record<string, unknown>[] = [] as readonly Record<
        string,
        unknown
      >[];
      if (h.session.database.relations.has("work/task_provenance")) {
        provRows = await queryRows(h.session, [
          "query",
          [
            "work/task_provenance",
            "?tid",
            "?_ok",
            "?oref",
            "?_by",
            "?_rat",
            "?_gid",
            "?_ts",
          ],
        ]);
      }
      const landedRows = [] as Record<string, unknown>[];
      for (const row of mRows) {
        const st = String(row["status"] ?? "");
        const id = String(row["id"] ?? "");
        const br = String(row["branch"] ?? "");
        if (exactSet.has(br)) {
          landedRows.push(row);
        }
        if (st === "merged") {
          continue;
        }
        const sl = normalizeBranchSlug(br);
        if (exactSet.has(br) || (st === "rejected" && slugSet.has(sl))) {
          await enqueueMergeItem(h.session, {
            baseSha: String(row["base_sha"] ?? ""),
            branch: br,
            epoch: Number(row["epoch"] ?? 1),
            headSha: String(row["head_sha"] ?? ""),
            id,
            status: "merged",
          });
          supersededItems.push(id);
        } else if (br.length > 0 && isActiveMergeItemStatus(st)) {
          activeMergeBranches.add(br);
        }
      }
      for (const br of mergedBranches) {
        landedRows.push({ branch: br, epoch: 1, id: "", status: "merged" });
      }
      const parentCloseSet = new Set<string>(
        findParentTasksClosedByReconcileOrAuto(
          landedRows,
          tRows,
          provRows,
          [] as readonly Record<string, unknown>[],
          exactSet
        )
      );
      for (const tRow of tRows) {
        const tid = String(tRow["id"] ?? "");
        const tst = String(tRow["status"] ?? "");
        taskStatusById.set(tid, tst);
        if (tst === "done") {
          continue;
        }
        if (
          tid.startsWith("reconcile-") &&
          slugSet.has(normalizeBranchSlug(tid))
        ) {
          await completeMergedWorkTask(h.session, tid);
          taskStatusById.set(tid, "done");
          closedReconciles.push(tid);
        }
        if (parentCloseSet.has(tid) && taskStatusById.get(tid) !== "done") {
          await completeMergedWorkTask(h.session, tid);
          taskStatusById.set(tid, "done");
        }
      }
      return await pruneOrphanMergeRejections(h.session);
    }
  );
  const prunedBranches = [
    ...pruneSupersededWorkerBranches(
      repoRoot,
      targetBranch,
      taskStatusById,
      activeMergeBranches
    ),
    ...pruneMergedResearchBranches(repoRoot, targetBranch),
  ];
  return { closedReconciles, prunedBranches, supersededItems };
};

/** Best-effort non-fatal git push origin <targetBranch> when --auto-push is enabled and an origin remote exists. */
export const tryAutoPushTargetBranch = (
  repoRoot: string,
  targetBranch: string
): AutoPushResult => {
  const rem = gitExec(repoRoot, ["remote", "get-url", "origin"]);
  if (!rem.ok) {
    return { error: "no-origin-remote", pushed: false };
  }
  const pushRes = gitExec(repoRoot, ["push", "origin", targetBranch]);
  if (pushRes.ok) {
    return { pushed: true };
  }
  return {
    error: pushRes.stderr.length > 0 ? pushRes.stderr : "git-push-failed",
    pushed: false,
  };
};

/** Loads existing non-merged work/merge_item rows indexed by branch so explicit --branches merge runs reuse existing item IDs instead of minting duplicate branch:<name> rows. */
export const loadExistingMergeItemsByBranch = async (
  repoRoot: string,
  storePath: string | undefined
): Promise<
  Map<
    string,
    { readonly epoch: number; readonly id: string; readonly status: string }
  >
> => {
  const existingMergeByBranch = new Map<
    string,
    { readonly epoch: number; readonly id: string; readonly status: string }
  >();
  const exHandle = await openSharedQueueSession(repoRoot, storePath, {
    readOnly: true,
  });
  try {
    const allMergeRows = await queryRows(exHandle.session, [
      "query",
      ["work/merge_item", "?id", "?branch", "?_b", "?_h", "?epoch", "?status"],
    ]);
    exHandle.close();
    for (const mRow of allMergeRows) {
      const mBr = String(mRow["branch"] ?? "");
      const mId = String(mRow["id"] ?? "");
      const mSt = String(mRow["status"] ?? "");
      const mEp = Number(mRow["epoch"] ?? 1);
      if (mBr.length === 0 || mId.length === 0 || mSt === "merged") {
        continue;
      }
      const prev = existingMergeByBranch.get(mBr);
      if (
        prev === undefined ||
        mSt === "queued" ||
        (mSt === "testing" && prev.status !== "queued") ||
        (mSt === "rejected" &&
          mId.startsWith("mq-") &&
          !prev.id.startsWith("mq-"))
      ) {
        existingMergeByBranch.set(mBr, { epoch: mEp, id: mId, status: mSt });
      }
    }
  } catch (exErr) {
    exHandle.close();
    throw exErr;
  }
  return existingMergeByBranch;
};

/** Finds the worktree directory (primary or sibling) that currently has refs/heads/<targetBranch> checked out, if any. */
export const findCheckedOutBranchWorktree = (
  repoRoot: string,
  targetBranch: string
): string | undefined => {
  const res = gitExec(repoRoot, ["worktree", "list", "--porcelain"]);
  if (!res.ok) {
    return undefined;
  }
  const wantRef = `branch refs/heads/${targetBranch}`;
  let currentWt: string | undefined;
  for (const line of res.stdout.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("worktree ")) {
      currentWt = trimmed.slice(9);
    } else if (trimmed === wantRef && currentWt !== undefined) {
      return currentWt;
    }
  }
  return undefined;
};

/** Atomically advances refs/heads/<targetBranch> from expectedOldSha to newSha using git update-ref compare-and-swap, verifying cleanliness and synchronizing whichever worktree has targetBranch checked out. */
export const advanceTargetRefCas = (
  repoRoot: string,
  targetBranch: string,
  newSha: string,
  expectedOldSha: string
): void => {
  const ref = `refs/heads/${targetBranch}`;
  const checkedOutWt = findCheckedOutBranchWorktree(repoRoot, targetBranch);
  if (checkedOutWt !== undefined) {
    const dirty = gitExec(checkedOutWt, [
      "status",
      "--porcelain",
      "--untracked-files=no",
    ]);
    if (dirty.ok && dirty.stdout.length > 0) {
      throw new Error(
        `Refusing CAS update-ref for ${ref}: checked-out worktree ${checkedOutWt} has uncommitted changes.`
      );
    }
  }
  const upd = gitExec(repoRoot, ["update-ref", ref, newSha, expectedOldSha]);
  if (!upd.ok) {
    throw new Error(
      `Atomic CAS git update-ref failed for ${ref}: ${upd.stderr}`
    );
  }
  if (checkedOutWt !== undefined) {
    gitExec(checkedOutWt, ["reset", "--hard", newSha]);
  }
  return;
};

/** Fail-closed hygiene sweep that removes orphaned Lion temporary worktrees strictly under os.tmpdir() matching lion-mq-*\/lion-worker-wt-*\/lion-res-wt-* prefixes using canPruneTempWorktree, plus deletes any associated merged 0-ahead worker/* branches. */
export const pruneStaleTempWorktrees = (
  repoRoot: string,
  targetBranch = "main",
  activeBranches: ReadonlySet<string> = new Set<string>(),
  mergeLockActive = false,
  minAgeMs: number = DEFAULT_TEMP_WORKTREE_MIN_AGE_MS,
  nowMs: number = Date.now(),
  tmpRootOverride: string | undefined = undefined,
  maxPrune = 0
): {
  readonly prunedBranches: readonly string[];
  readonly prunedPaths: readonly string[];
} => {
  const prunedPaths = [] as string[];
  const prunedBranches = [] as string[];
  let tmpRoot = "";
  if (tmpRootOverride === undefined) {
    try {
      tmpRoot = realpathSync(tmpdir());
    } catch (_tErr) {
      tmpRoot = tmpdir();
    }
  } else {
    tmpRoot = tmpRootOverride;
  }
  const wtRes = gitExec(repoRoot, ["worktree", "list", "--porcelain"]);
  if (!wtRes.ok) {
    return { prunedBranches, prunedPaths };
  }
  const entries = [] as { branch: string; detached: boolean; path: string }[];
  let cur: { branch: string; detached: boolean; path: string } | undefined;
  for (const rawLine of wtRes.stdout.split("\n")) {
    const line = rawLine.trim();
    if (line.startsWith("worktree ")) {
      cur = { branch: "", detached: false, path: line.slice(9) };
      entries.push(cur);
    } else if (cur !== undefined && line.startsWith("branch refs/heads/")) {
      cur.branch = line.slice(18);
    } else if (cur !== undefined && line === "detached") {
      cur.detached = true;
    }
  }
  for (const ent of entries) {
    if (maxPrune > 0 && prunedPaths.length >= maxPrune) {
      break;
    }
    const dirExists = existsSync(ent.path);
    let ageMs: number = minAgeMs;
    if (dirExists) {
      try {
        const st = statSync(ent.path);
        const delta = nowMs - st.mtimeMs;
        ageMs = delta > 0 ? delta : 0;
      } catch (_sErr) {
        ageMs = 0;
      }
    }
    const ownerPid = dirExists ? readWorktreeOwnerPid(ent.path) : undefined;
    const ownerAlive = ownerPid !== undefined && isLocalPidAlive(ownerPid);
    const hasActiveLease =
      ownerAlive ||
      (ent.detached
        ? mergeLockActive
        : ent.branch.length > 0 &&
          (activeBranches.has(ent.branch) ||
            activeBranches.has(normalizeBranchSlug(ent.branch))));
    if (
      !canPruneTempWorktree(
        ent.path,
        tmpRoot,
        true,
        hasActiveLease,
        0,
        true,
        ageMs,
        minAgeMs,
        dirExists,
        false
      )
    ) {
      continue;
    }
    const dirty = dirExists && !hasActiveLease && isWorktreeDirty(ent.path);
    let ahead = 0;
    let merged = false;
    if (!ent.detached && ent.branch.length > 0) {
      const bSt = inspectBranchState(repoRoot, targetBranch, ent.branch);
      ahead = bSt.ahead;
      merged = bSt.mergedIntoTarget;
    }
    if (
      !canPruneTempWorktree(
        ent.path,
        tmpRoot,
        ent.detached,
        hasActiveLease,
        ahead,
        merged,
        ageMs,
        minAgeMs,
        dirExists,
        dirty
      )
    ) {
      continue;
    }
    const rmRes = gitExec(repoRoot, [
      "worktree",
      "remove",
      "--force",
      ent.path,
    ]);
    if (!rmRes.ok) {
      try {
        if (existsSync(ent.path)) {
          rmSync(ent.path, { force: true, recursive: true });
        }
      } catch (_rmErr) {
        undefined;
      }
    }
    prunedPaths.push(ent.path);
    if (
      !ent.detached &&
      ent.branch.startsWith("worker/") &&
      merged &&
      ahead <= 0
    ) {
      const delBr = gitExec(repoRoot, ["branch", "-D", ent.branch]);
      if (delBr.ok) {
        prunedBranches.push(ent.branch);
      }
    }
  }
  if (prunedPaths.length > 0) {
    gitExec(repoRoot, ["worktree", "prune"]);
  }
  return { prunedBranches, prunedPaths };
};

/** Identifies original work/task IDs that should be marked done because a reconcile-* or mq-auto-* branch/item for that task has already landed onto targetBranch. */
const findParentTasksClosedByReconcileOrAuto = (
  itemRows: readonly Record<string, unknown>[],
  taskRows: readonly Record<string, unknown>[],
  provRows: readonly Record<string, unknown>[],
  qaReviewRows: readonly Record<string, unknown>[],
  mergedBranches: ReadonlySet<string>
): readonly string[] => {
  const originByTask = new Map<string, string[]>();
  for (const pRow of provRows) {
    const pTid = String(pRow["tid"] ?? "");
    const oref = String(pRow["oref"] ?? "");
    if (pTid.length > 0 && oref.length > 0) {
      const origins = originByTask.get(pTid) ?? ([] as string[]);
      origins.push(oref);
      const exOrig = extractTaskIdFromMergeItem("", oref);
      if (exOrig !== undefined) {
        origins.push(exOrig);
      }
      originByTask.set(pTid, origins);
    }
  }
  const maxFailedQaEpochByTask = new Map<string, number>();
  for (const qr of qaReviewRows) {
    if (String(qr["verdict"] ?? "") !== "misaligned") {
      continue;
    }
    const qTid = String(qr["tid"] ?? "");
    const qEp = Number(qr["ep"] ?? 0);
    if (qEp > (maxFailedQaEpochByTask.get(qTid) ?? 0)) {
      maxFailedQaEpochByTask.set(qTid, qEp);
    }
  }
  const recSlugs = new Set<string>();
  const recOriginIds = new Set<string>();
  const autoSlugs = new Set<string>();
  const maxAutoEpochBySlug = new Map<string, number>();
  for (const row of itemRows) {
    const id = String(row["id"] ?? "");
    const br = String(row["branch"] ?? "");
    const st = String(row["status"] ?? "");
    const ep = Number(row["epoch"] ?? 1);
    if (st !== "merged" && !mergedBranches.has(br)) {
      continue;
    }
    if (!isReconcileOrAutoMergeItem(id, br)) {
      continue;
    }
    const sl = normalizeBranchSlug(br.length > 0 ? br : id);
    const isRec =
      id.startsWith("reconcile-") ||
      id.startsWith("mq-reconcile-") ||
      id.startsWith("mq-auto-reconcile-") ||
      id.startsWith("branch:reconcile-") ||
      id.startsWith("branch:worker/reconcile-") ||
      br.startsWith("reconcile-") ||
      br.startsWith("worker/reconcile-") ||
      br.startsWith("mq-auto-reconcile-") ||
      br.startsWith("worker/mq-auto-reconcile-");
    if (isRec) {
      recSlugs.add(sl);
      const rTid = extractTaskIdFromMergeItem(id, br);
      if (rTid !== undefined) {
        for (const origId of originByTask.get(rTid) ?? ([] as string[])) {
          recOriginIds.add(origId);
        }
      }
    } else {
      autoSlugs.add(sl);
      if (ep > (maxAutoEpochBySlug.get(sl) ?? 0)) {
        maxAutoEpochBySlug.set(sl, ep);
      }
    }
  }
  const out = [] as string[];
  for (const tRow of taskRows) {
    const tid = String(tRow["id"] ?? "");
    const tst = String(tRow["status"] ?? "");
    if (tid.length === 0) {
      continue;
    }
    const tSlug = normalizeBranchSlug(tid);
    const isRecMatch = recOriginIds.has(tid) || recSlugs.has(tSlug);
    const isAutoMatch = autoSlugs.has(tSlug);
    const failedQaEp = maxFailedQaEpochByTask.get(tid) ?? 0;
    const autoEp = maxAutoEpochBySlug.get(tSlug) ?? 1;
    const hasFailedQa = !isRecMatch && failedQaEp > 0 && failedQaEp >= autoEp;
    if (
      shouldCloseParentTaskOnMerge(
        isRecMatch || isAutoMatch,
        true,
        tst === "done",
        hasFailedQa
      )
    ) {
      out.push(tid);
    }
  }
  return out;
};

/** Returns true iff a task has a misaligned work/qa_review verdict at or after the given merge epoch. */
const hasFailedQaAtOrAfterEpoch = (
  qaReviewRows: readonly Record<string, unknown>[],
  taskId: string,
  epoch: number
): boolean => {
  for (const qr of qaReviewRows) {
    if (
      String(qr["tid"] ?? "") === taskId &&
      String(qr["verdict"] ?? "") === "misaligned" &&
      Number(qr["ep"] ?? 0) >= epoch
    ) {
      return true;
    }
  }
  return false;
};
