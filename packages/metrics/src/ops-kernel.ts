// Generated from specs/metrics/ops-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified loopback security, port clamping, action allowlisting, task/frontier semantic tones, and inbox URL validation kernel for Lion Mission Control (bun run ops).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampOpsPort always yields a port inside [1024, 65535] (proved: true, proof/valid?: true)
 * - [prove] isLoopbackHost accepts loopback addresses and rejects wildcard/external hosts (proved: true, proof/valid?: true)
 * - [prove] isAllowedOpsAction accepts known control actions and rejects arbitrary strings (proved: true, proof/valid?: true)
 * - [prove] taskStatusTone prioritizes done > expired claimed lease > blocked > active/open (open never shows error) (proved: true, proof/valid?: true)
 * - [prove] frontierCellTone maps 0 -> muted, 1 -> accent, and >= 2 -> ok (proved: true, proof/valid?: true)
 * - [prove] validateInboxUrl accepts clean http/https URLs and rejects file/javascript/whitespace inputs (proved: true, proof/valid?: true)
 * - [prove] shouldTriggerScheduledResearch never triggers when disabled, overlapping, or at/over budget caps (proved: true, proof/valid?: true)
 * - [prove] shouldAutoLandMergeQueue never triggers when disabled, empty, overlapping, or inside cooldown (proved: true, proof/valid?: true)
 * - [prove] shouldRunScheduledMergeSweep never triggers when disabled, overlapping, idle, or before interval elapses (proved: true, proof/valid?: true)
 * - [prove] clampAutoWorkerCount always stays within [0, 16] (proved: true, proof/valid?: true)
 * - [prove] shouldTriggerHotReload never interrupts active children or exceeds crash budget (proved: true, proof/valid?: true)
 * - [prove] shouldAdvanceWorkClock never spins repeatedly once an unchanged expired signature is clocked (proved: true, proof/valid?: true)
 * - [prove] shouldAutoDrainWorkers never triggers when disabled, empty, overlapping, saturated by external workers, or inside cooldown (proved: true, proof/valid?: true)
 * - [prove] computeAutoDrainSlots always yields slots in [0, 16], never exceeds claimableCount or target headroom, and returns 0 when saturated or empty (proved: true, proof/valid?: true)
 * - [prove] classifyRejectedMergeItem never returns retry_resolve for deleted, 0-ahead, superseded, unmanaged, or non-rejected rows (proved: true, proof/valid?: true)
 * - [prove] canAcquireConductorLease never steals an active unexpired lease held by another live PID unless forceTake is true (proved: true, proof/valid?: true)
 * - [prove] shouldRunConductorAutonomy never runs autonomy on passive mirrors or non-conductors (proved: true, proof/valid?: true)
 * - [prove] shouldAutoFastForwardCheckout never fast-forwards dirty trees, non-main branches, unchanged heads, or while children are active (proved: true, proof/valid?: true)
 * - [prove] shouldRunScheduledSelfEval never triggers when disabled, overlapping, unchanged since last eval, or before interval elapses (proved: true, proof/valid?: true)
 * - [prove] detectEvalRegression never flags flat or improved scores and never fires without a positive baseline (proved: true, proof/valid?: true)
 */

export type OpsRejectedMergeDisposition = "not_rejected" | "retry_resolve" | "already_landed" | "superseded_merged" | "closed_gone" | "manual_only";

export type OpsTone = "ok" | "warn" | "error" | "accent" | "muted";

export const ALLOWED_OPS_ACTIONS: readonly string[] = ["add-inbox-lead", "advance-clock", "approve-proposal", "archive-run", "approve-brief", "approve-child", "auto-resolve-branch", "autofill-inbox-url", "board-ack", "board-eval", "board-eval-preset", "board-post", "board-resolve", "clear-toast", "deny-child", "discard-research-branch", "dismiss-merge-item", "enqueue-research-merge", "enqueue-task", "post-board", "promote-candidate", "promote-run", "prune-branch", "prune-closed-merge-items", "queue-branch", "queue-scout-lead", "refresh", "refresh-roadmap", "reject-proposal", "release-task", "remove-inbox-lead", "requeue-merge-item", "retry-run", "run-inbox-research", "run-merge-queue", "run-research-cycle", "run-research-digest", "run-scout-harvest", "run-task", "select-live-worker", "select-process", "select-research-run", "select-run", "set-auto-drain", "set-auto-land", "set-auto-push", "set-auto-upgrade", "set-autonomy", "set-tab", "start-worker", "stop-process", "update-draft", "verify-models", "run-self-eval", "take-conductor"];

export const HOT_RELOAD_EXIT_CODE: number = 75;

/** Clamps the Mission Control HTTP port into [1024, 65535], defaulting non-positive values to 3040. */
export const clampOpsPort = (port: number): number => {
  if (port <= 0) {
    return 3040;
  }
  if (port < 1024) {
    return 1024;
  }
  if (port > 65_535) {
    return 65_535;
  }
  return port;
};

/** Fail-closed localhost binding guard: returns true iff host is 127.0.0.1, localhost, or ::1. */
export const isLoopbackHost = (host: string): boolean => {
  const norm = ((host).trim()).toLowerCase();
  return (norm === "127.0.0.1") || (norm === "localhost") || (norm === "::1");
};

/** Returns true iff actionType is in ALLOWED_OPS_ACTIONS. */
export const isAllowedOpsAction = (actionType: string): boolean =>
  (ALLOWED_OPS_ACTIONS).includes(actionType);

/** Maps a CALM work/task status, blocked flag, and expired-lease flag deterministically to an @lionlang/ui semantic tone. */
export const taskStatusTone = (status: string, isBlocked: boolean, hasExpiredLease: boolean): OpsTone => {
  if (status === "done") {
    return "ok";
  }
  if ((status === "claimed") && hasExpiredLease) {
    return "error";
  }
  if (isBlocked) {
    return "warn";
  }
  if ((status === "claimed") || (status === "open")) {
    return "accent";
  }
  return "muted";
};

/** Maps a MAP-Elites domain x level coverage count to a heatmap badge tone (0 uncovered = muted, 1 = accent, >= 2 = ok). */
export const frontierCellTone = (runCount: number): OpsTone => {
  if (runCount >= 2) {
    return "ok";
  }
  if (runCount === 1) {
    return "accent";
  }
  return "muted";
};

/** Validates a human-submitted research inbox URL: requires http:// or https:// scheme, non-empty dotted host, and zero whitespace. */
export const validateInboxUrl = (rawUrl: string): boolean => {
  const s = (rawUrl).trim();
  return ((s).startsWith("https://") || (s).startsWith("http://")) && ((s).length > 10) && (s).includes(".") && !((s).includes(" "));
};

/** Fail-closed guard for autonomous scheduled research cycles: returns true iff intervalMin > 0, no overlapping research/scout process is running, both daily and weekly charter budgets have remaining headroom, and elapsedMs >= intervalMin * 60000. */
export const shouldTriggerScheduledResearch = (intervalMin: number, runningCount: number, spentTodayCents: number, dailyCapCents: number, spentWeekCents: number, weeklyCapCents: number, elapsedMs: number): boolean =>
  (intervalMin > 0) && (runningCount <= 0) && (dailyCapCents > 0) && (weeklyCapCents > 0) && (spentTodayCents < dailyCapCents) && (spentWeekCents < weeklyCapCents) && (elapsedMs >= (intervalMin * 60_000));

/** Fail-closed guard for automatic background branch landing: returns true iff auto-land is enabled, queuedCount > 0, no merge-queue cycle is currently running, cooldownMs >= 0, and elapsedMs >= cooldownMs. */
export const shouldAutoLandMergeQueue = (enabled: boolean, queuedCount: number, runningMergeCount: number, elapsedMs: number, cooldownMs: number): boolean =>
  enabled && (queuedCount > 0) && (runningMergeCount <= 0) && (cooldownMs >= 0) && (elapsedMs >= cooldownMs);

/** Fail-closed guard for autonomous background merge-queue sweeps: returns true iff intervalMin > 0, no overlapping merge-queue subprocess is running, pendingCount > 0, and elapsedMs >= intervalMin * 60000. */
export const shouldRunScheduledMergeSweep = (intervalMin: number, runningMerges: number, pendingCount: number, elapsedMs: number): boolean =>
  (intervalMin > 0) && (runningMerges <= 0) && (pendingCount > 0) && (elapsedMs >= (intervalMin * 60_000));

/** Clamps auto-worker concurrency into [0, 16] (0 disables background worker waves). */
export const clampAutoWorkerCount = (count: number): number => {
  if (count <= 0) {
    return 0;
  }
  if (count > 16) {
    return 16;
  }
  return count;
};

/** Fail-closed guard for zero-downtime supervised self-upgrade: returns true iff hot-reload is enabled, host code changed on disk, zero active child jobs are in flight, and crashCount < maxCrashes. */
export const shouldTriggerHotReload = (enabled: boolean, codeChanged: boolean, activeChildren: number, crashCount: number, maxCrashes: number): boolean =>
  enabled && codeChanged && (activeChildren <= 0) && (crashCount >= 0) && (maxCrashes > 0) && (crashCount < maxCrashes);

/** Fail-closed no-spin guard for Mission Control work/clock ticks: advances work/clock only when an expired lease exists AND either the expired-task signature changed or clock has not yet advanced after minIntervalMs. */
export const shouldAdvanceWorkClock = (hasExpiredTask: boolean, elapsedSinceAdvanceMs: number, minIntervalMs: number, clockAlreadyAdvanced: boolean, expiredSigChanged: boolean): boolean =>
  hasExpiredTask && (minIntervalMs >= 0) && (expiredSigChanged || (!(clockAlreadyAdvanced) && (elapsedSinceAdvanceMs >= minIntervalMs)));

/** Fail-closed guard for automatic Mission Control background worker waves: returns true iff auto-drain is enabled, claimableCount > 0, no managed worker process is currently running, targetConcurrency >= 1, alive external/live workers < targetConcurrency, cooldownMs >= 0, and elapsedMs >= cooldownMs. */
export const shouldAutoDrainWorkers = (enabled: boolean, claimableCount: number, runningWorkerProcs: number, aliveLiveWorkers: number, targetConcurrency: number, elapsedMs: number, cooldownMs: number): boolean =>
  enabled && (claimableCount > 0) && (runningWorkerProcs <= 0) && (targetConcurrency >= 1) && (aliveLiveWorkers < targetConcurrency) && (cooldownMs >= 0) && (elapsedMs >= cooldownMs);

/** Computes the bounded worker wave slot count in [0, 16], never exceeding claimableCount or remaining concurrency headroom above aliveLiveWorkers. */
export const computeAutoDrainSlots = (claimableCount: number, aliveLiveWorkers: number, targetConcurrency: number): number => {
  const cappedTarget = clampAutoWorkerCount(targetConcurrency);
  const alive = aliveLiveWorkers < 0 ? 0 : aliveLiveWorkers;
  const headroom = cappedTarget - alive;
  if ((claimableCount <= 0) || (headroom <= 0)) {
    return 0;
  }
  if (claimableCount < headroom) {
    return claimableCount;
  }
  return headroom;
};

/** Fail-closed disposition classifier for Mission Control merge-queue rows: returns retry_resolve iff status is rejected, branch is a managed worker/* or research/auto/* branch, branch still exists in git with commitsAhead > 0, and no sibling merge item for the same branch has already merged. */
export const classifyRejectedMergeItem = (status: string, isManagedBranch: boolean, branchExists: boolean, commitsAhead: number, supersededByMerged: boolean): OpsRejectedMergeDisposition => {
  if (status !== "rejected") {
    return "not_rejected";
  }
  if (supersededByMerged) {
    return "superseded_merged";
  }
  if (branchExists && (commitsAhead <= 0)) {
    return "already_landed";
  }
  if (!(branchExists)) {
    return "closed_gone";
  }
  if (isManagedBranch) {
    return "retry_resolve";
  }
  return "manual_only";
};

/** Fail-closed guard for single-active-conductor Mission Control lease acquisition: permits acquisition iff forced takeover, unowned (ownerPid <= 0), self-renewal (ownerPid == selfPid), dead owner (!ownerAlive), or lease expired (nowMs >= expiresAtMs). */
export const canAcquireConductorLease = (ownerPid: number, ownerAlive: boolean, nowMs: number, expiresAtMs: number, selfPid: number, forceTake: boolean): boolean =>
  forceTake || (ownerPid <= 0) || (ownerPid === selfPid) || !(ownerAlive) || (nowMs >= expiresAtMs);

/** Returns true iff this Mission Control instance holds the active conductor lease and is not pinned to passive mirror mode. */
export const shouldRunConductorAutonomy = (isConductor: boolean, isPassiveMirror: boolean): boolean =>
  isConductor && !(isPassiveMirror);

/** Fail-closed guard for git-ref-aware self-updating: permits fast-forwarding a working tree to refs/heads/main iff enabled, on a clean main checkout, HEAD differs from refs/heads/main, and activeChildren <= 0. */
export const shouldAutoFastForwardCheckout = (enabled: boolean, isMainCheckout: boolean, isCleanTree: boolean, headDiffersFromMain: boolean, activeChildren: number): boolean =>
  enabled && isMainCheckout && isCleanTree && headDiffersFromMain && (activeChildren <= 0);

/** Fail-closed guard for change-gated self-improvement evaluation: triggers iff intervalMin > 0, no eval subprocess is running, main HEAD changed since the last eval, and elapsedMs >= intervalMin * 60000. */
export const shouldRunScheduledSelfEval = (intervalMin: number, runningEvalCount: number, headChangedSinceLastEval: boolean, elapsedMs: number): boolean =>
  (intervalMin > 0) && (runningEvalCount <= 0) && headChangedSinceLastEval && (elapsedMs >= (intervalMin * 60_000));

/** Deterministic integer basis-point (0..10000) regression detector: returns true iff a positive baseline exists, toleranceBps >= 0, and currScoreBps + toleranceBps < prevScoreBps. */
export const detectEvalRegression = (prevScoreBps: number, currScoreBps: number, toleranceBps: number): boolean =>
  (prevScoreBps > 0) && (toleranceBps >= 0) && ((currScoreBps + toleranceBps) < prevScoreBps);
