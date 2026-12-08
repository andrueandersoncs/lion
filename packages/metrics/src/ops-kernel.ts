// Generated from specs/metrics/ops-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified loopback security, port clamping, action allowlisting, task/frontier semantic tones, and inbox URL validation kernel for Lion Mission Control (bun run ops).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] formatOpsProofsBadge displays Warming… when totalCount <= 0 and passing/total once verified (proved: true, proof/valid?: true)
 * - [prove] pushOpsToast caps stack size to 4, deduplicates identical message+tone, and dismissOpsToast removes target or all (proved: true, proof/valid?: true)
 * - [prove] clampOpsPort always yields a port inside [1024, 65535] (proved: true, proof/valid?: true)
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
 * - [prove] shouldAutoDrainWorkersAtMaxParallelism permits straggler-free headroom refill while never exceeding cap or firing when disabled, empty, saturated, or inside cooldown (proved: true, proof/valid?: true)
 * - [prove] computeAutoDrainSlotsForMaxParallelism always stays in [0, 16], never exceeds claimableCount, and preserves alive + pending + slots <= max(alive + pending, cap) (proved: true, proof/valid?: true)
 * - [prove] isLockedOpsDraftField locks workerConcurrency, workerRunner, workerTimeoutSec, and researchRunner while allowing workerModel (proved: true, proof/valid?: true)
 * - [prove] classifyRejectedMergeItem never returns retry_resolve for deleted, 0-ahead, superseded, unmanaged, or non-rejected rows (proved: true, proof/valid?: true)
 * - [prove] canAcquireConductorLease never steals an active unexpired lease held by another live PID unless forceTake is true (proved: true, proof/valid?: true)
 * - [prove] shouldRunConductorAutonomy never runs autonomy on passive mirrors or non-conductors (proved: true, proof/valid?: true)
 * - [prove] shouldAutoFastForwardCheckout never fast-forwards dirty trees, non-main branches, unchanged heads, or while children are active (proved: true, proof/valid?: true)
 * - [prove] shouldRunScheduledSelfEval never triggers when disabled, overlapping, unchanged since last eval, or before interval elapses (proved: true, proof/valid?: true)
 * - [prove] detectEvalRegression never flags flat or improved scores and never fires without a positive baseline (proved: true, proof/valid?: true)
 * - [prove] classifyWorkTaskLane maps urgent fixes to 0, roadmap tasks to 1, and followup tasks to 2 (proved: true, proof/valid?: true)
 * - [prove] shouldAcceptFollowupEnqueue rejects chains at/above maxDepth or near-duplicates at/above maxOverlapPct (proved: true, proof/valid?: true)
 * - [prove] shouldAutoCompactSharedDb never compacts during active writes, inside cooldown, or below both thresholds (proved: true, proof/valid?: true)
 * - [prove] shouldBroadcastTabUpdate never broadcasts with zero clients or when neither tab fingerprint nor UI state changed (proved: true, proof/valid?: true)
 * - [prove] shouldAutoHarvestResearchInbox never harvests when inbox is non-empty, frontier is full, scout is active, or spend hits cap (proved: true, proof/valid?: true)
 * - [prove] shouldEnqueueCeilingSplitTask never enqueues below threshold or when an open split task already exists (proved: true, proof/valid?: true)
 * - [prove] classifyQaSurfaceFromPath routes UI, CLI, and user-facing paths to manual surfaces while keeping core, policy, docs, research, and tests internal (proved: true, proof/valid?: true)
 * - [prove] taskRequiresManualQa and postMergeTaskStatus gate awaiting_qa strictly on UI/CLI/user-facing tasks unless overridden (proved: true, proof/valid?: true)
 * - [prove] alignmentMisalignmentWeight, computeAlignmentScorePct, and computeAutonomyRatePct are honest when unmeasured, bounded in [0,100], and monotonic (proved: true, proof/valid?: true)
 * - [prove] workTaskLaneLabel, workTaskLaneTone, and opsQueueDisplayGroup partition lanes cleanly and place active and claimable tasks ahead of blocked, quarantined, and done rows (proved: true, proof/valid?: true)
 * - [prove] computeRollingBaselineBps returns 0 for non-positive inputs and exact half-up rounded averages for positive windows (proved: true, proof/valid?: true)
 * - [prove] detectProcEvalRegression suppresses stagnant and isolated single-failure false alarms across all integers (proved: true, proof/valid?: true)
 * - [prove] detectProcEvalRegression always detects multi-failure bursts and sustained rolling-window drops beyond tolerance (proved: true, proof/valid?: true)
 * - [prove] shouldEvictManagedProc never evicts within capacity or without a valid finished process index, and always evicts otherwise (proved: true, proof/valid?: true)
 * - [prove] buildQaVerificationTarget produces actionable targets for UI/CLI/user-facing surfaces and clamps ports (proved: true, proof/valid?: true)
 * - [prove] shouldProposePrincipleFromMismatch triggers exclusively for wrong_intent and mental_model_gap (proved: true, proof/valid?: true)
 * - [prove] detectAlignmentEvalRegression never fires on unmeasured scores, below minVerdicts, or when both scores meet threshold (proved: true, proof/valid?: true)
 * - [prove] canPruneTempWorktree never prunes active leases, dirty working trees, non-tmp paths, fresh directories, or unmerged worker branches ahead of main (proved: true, proof/valid?: true)
 * - [prove] shouldSpawnOpsJazEval fails closed when an eval is in flight, suite is invalid, or model is not Gemini 4 Neon (proved: true, proof/valid?: true)
 * - [prove] normalizeOpsJazEvalSuite always returns trace-memory or meta-optimize (proved: true, proof/valid?: true)
 * - [prove] buildOpsJazEvalArgs always pins --provider agy and --stage-proposals (proved: true, proof/valid?: true)
 * - [prove] isLeaseWallClockExpired expires iff expiresAtMs >= 1e12 and wallNowMs >= expiresAtMs (proved: true, proof/valid?: true)
 * - [prove] isValidGitCommitSha and isSafeOpsDocRelPath accept safe QA diff SHAs and docs asset paths while rejecting flags, traversal, and scripts (proved: true, proof/valid?: true)
 * - [prove] shouldPauseConductorSpawnsForHotReload pauses spawns iff codeChanged, autoUpgradeEnabled, and exitOnHotReload all hold (exhaustive 8-state proof) (proved: true, proof/valid?: true)
 * - [prove] shouldTripAutoDrainCircuitBreaker and nextAutoDrainFastFailureStreak halt crash loops at maxFastFailures and reset on clean or sustained exits (proved: true, proof/valid?: true)
 * - [prove] computeAutoDrainRetryCooldownMs stays inside [baseCooldownMs, maxCooldownMs] and grows monotonically across fast crashes (proved: true, proof/valid?: true)
 * - [prove] classifyQaSurfaceFromPath keeps CLI internal plumbing, kernels, and package manifests internal while supporting bare visual scope prefixes (proved: true, proof/valid?: true)
 * - [prove] mergeQaSurfaces forms a commutative, idempotent, bounded join-semilattice over internal < user-facing < cli < ui (proved: true, proof/valid?: true)
 * - [prove] selectQaDiffMode prefers explicit paths, uses three_dot_diff when base != head, and never falls back to head_show when baseEqualsHead (proved: true, proof/valid?: true)
 * - [prove] selectQaPreviewPathSource strictly prefers explicit or inline write scopes over mentioned paths and prose (proved: true, proof/valid?: true)
 * - [prove] isActiveMergeItemStatus accepts queued, testing, and bisected while rejecting merged and rejected (proved: true, proof/valid?: true)
 * - [prove] classifyWorkerBranchStatus never classifies branches with an active lease or active queued/testing/bisected merge item as orphan (proved: true, proof/valid?: true)
 * - [prove] defaultMergeItemDiagnosticReason labels bisected items as deferred pending sibling conflict resolution and guards active merge branches from orphan (proved: true, proof/valid?: true)
 */

export type OpsRejectedMergeDisposition = "not_rejected" | "retry_resolve" | "already_landed" | "superseded_merged" | "closed_gone" | "manual_only";

export type OpsTone = "ok" | "warn" | "error" | "accent" | "muted";

export type OpsQaMismatchKind = "none" | "wrong_intent" | "mental_model_gap" | "defect_regression" | "overengineered_scope";

export type OpsQaSurface = "ui" | "cli" | "user-facing" | "internal";

export type OpsTaskLane = "urgent" | "roadmap" | "followup";

export type OpsToastItem = { readonly createdAtMs: number; readonly id: string; readonly message: string; readonly tone: "error" | "ok" | "warn" };

export type OpsWorkerBranchStatus = "active-lease" | "queued-merge" | "orphan";

export const MAX_OPS_TOAST_STACK: number = 4;

export const ALLOWED_OPS_ACTIONS: readonly string[] = ["add-inbox-lead", "advance-clock", "approve-proposal", "archive-run", "approve-brief", "approve-child", "auto-resolve-branch", "autofill-inbox-url", "board-ack", "board-eval", "board-eval-preset", "board-post", "board-resolve", "capture-qa-video", "clear-toast", "deny-child", "discard-research-branch", "dismiss-merge-item", "enqueue-research-merge", "enqueue-task", "goal-feedback", "hill-climb-goal", "optimize-iteration-bottleneck", "expedite-task", "unexpedite-task", "reset-auto-drain-breaker", "post-board", "promote-candidate", "promote-run", "prune-branch", "prune-closed-merge-items", "queue-branch", "queue-scout-lead", "refresh", "refresh-roadmap", "reject-proposal", "release-task", "remove-inbox-lead", "requeue-merge-item", "retry-run", "run-inbox-research", "run-merge-queue", "set-page", "set-page-size", "upsert-goal", "run-research-cycle", "run-research-digest", "run-scout-harvest", "select-live-worker", "select-process", "select-research-run", "select-run", "set-auto-drain", "set-auto-land", "set-auto-push", "set-auto-upgrade", "set-autonomy", "set-tab", "start-worker", "stop-process", "update-draft", "verify-models", "run-self-eval", "take-conductor", "compact-db", "approve-qa", "fail-qa", "record-intent-signal", "add-user-principle", "toggle-user-principle", "adopt-user-principle", "dismiss-user-principle", "select-qa-item", "run-jaz-eval", "demote-guardrail"];

export const HOT_RELOAD_EXIT_CODE: number = 75;

export const DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES: number = 3;

export const DEFAULT_AUTO_DRAIN_FAST_FAIL_MS: number = 15_000;

export const MAX_AUTO_WORKER_CONCURRENCY: number = 16;

export const WORKER_STARTUP_GRACE_MS: number = 45_000;

export const LOCKED_OPS_DRAFT_FIELDS: readonly string[] = ["workerConcurrency", "workerRunner", "workerTimeoutSec", "researchRunner"];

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
  if (status === "awaiting_qa") {
    return "warn";
  }
  if (isBlocked) {
    return "warn";
  }
  if ((status === "claimed") || (status === "open") || (status === "merging")) {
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

/** Fail-closed guard for autonomous scheduled research cycles: returns true iff intervalMin > 0, no overlapping research/scout process is running, optional positive daily/weekly caps have remaining headroom (<= 0 means uncapped/subscription mode), and elapsedMs >= intervalMin * 60000. */
export const shouldTriggerScheduledResearch = (intervalMin: number, runningCount: number, spentTodayCents: number, dailyCapCents: number, spentWeekCents: number, weeklyCapCents: number, elapsedMs: number): boolean =>
  (intervalMin > 0) && (runningCount <= 0) && ((dailyCapCents <= 0) || (spentTodayCents < dailyCapCents)) && ((weeklyCapCents <= 0) || (spentWeekCents < weeklyCapCents)) && (elapsedMs >= (intervalMin * 60_000));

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

/** Classifies a work/task ID into UI display badge categories: 0 = urgent repair (fix-eval-regression-*, fix-ceiling-*, reconcile-*), 1 = roadmap feature work (res-* and general tasks), 2 = maintenance followup (followup-*). Used for Mission Control badges only; queue execution order is strictly oldest-first FIFO. */
export const classifyWorkTaskLane = (taskId: string): number => {
  if ((taskId).startsWith("fix-eval-regression-") || (taskId).startsWith("fix-ceiling-") || (taskId).startsWith("reconcile-")) {
    return 0;
  }
  if ((taskId).startsWith("followup-")) {
    return 2;
  }
  return 1;
};

/** Fail-closed guard for FOLLOWUP: task enqueueing: rejects recursive chains at/above maxDepth and near-duplicate open tasks at/above maxOverlapPct. */
export const shouldAcceptFollowupEnqueue = (chainDepth: number, maxDepth: number, overlapPct: number, maxOverlapPct: number): boolean =>
  (maxDepth > 0) && (chainDepth >= 0) && (chainDepth < maxDepth) && (maxOverlapPct > 0) && (overlapPct >= 0) && (overlapPct < maxOverlapPct);

/** Decides whether the active Mission Control Conductor should trigger lock-coordinated SQLite compaction + VACUUM: requires zero running writes, cooldown elapsed, and either file size or lion_objects row count at/above threshold. */
export const shouldAutoCompactSharedDb = (dbBytes: number, thresholdBytes: number, objectCount: number, objectThreshold: number, runningWrites: number, elapsedMs: number, cooldownMs: number): boolean =>
  (runningWrites <= 0) && (elapsedMs >= cooldownMs) && (((thresholdBytes > 0) && (dbBytes >= thresholdBytes)) || ((objectThreshold > 0) && (objectCount >= objectThreshold)));

/** Guards per-tab Mission Control SSE broadcasts so zero-client or unchanged-tab ticks never re-evaluate app.lion.json. */
export const shouldBroadcastTabUpdate = (tabFingerprintChanged: boolean, uiDirty: boolean, clientCount: number): boolean =>
  (clientCount > 0) && (tabFingerprintChanged || uiDirty);

/** Decides whether scheduled autonomous research should auto-harvest uncovered MAP-Elites frontier leads when the inbox is empty (non-positive dailyCapCents/weeklyCapCents means uncapped subscription mode). */
export const shouldAutoHarvestResearchInbox = (queuedInboxCount: number, uncoveredFrontierCount: number, runningScoutCount: number, spentTodayCents: number, dailyCapCents: number, spentWeekCents: number, weeklyCapCents: number): boolean =>
  (queuedInboxCount <= 0) && (uncoveredFrontierCount > 0) && (runningScoutCount <= 0) && ((dailyCapCents <= 0) || (spentTodayCents < dailyCapCents)) && ((weeklyCapCents <= 0) || (spentWeekCents < weeklyCapCents));

/** Decides whether self-eval should proactively enqueue a deduplicated fix-ceiling-* modular split task when a tooling/test file reaches or exceeds thresholdBps (default 9800 = 98.0%). */
export const shouldEnqueueCeilingSplitTask = (usedPctBps: number, thresholdBps: number, existingOpenSplit: boolean): boolean =>
  (thresholdBps > 0) && (usedPctBps >= thresholdBps) && !(existingOpenSplit);

/** Deterministically classifies a changed repository file path or scope prefix into a QA surface (ui, cli, user-facing, or internal). Unit/property tests, formal/TLA+ proof specs, verified logic kernels, manifests, and non-visual backend/MCP/codec plumbing are always internal so non-visual edits never interrupt human operators. */
export const classifyQaSurfaceFromPath = (filePath: string): OpsQaSurface => {
  const p = normalizeQaPath(filePath);
  if (isNonVisualArtifactPath(p) || isFormalProofPath(p) || isInternalCliPlumbingPath(p) || isInternalCliOpsPath(p)) {
    return "internal";
  }
  if (isVisualUiSurfacePath(p)) {
    return "ui";
  }
  if (matchesPackageOrSpecPrefix(p, "cli") || matchesPackageOrSpecPrefix(p, "rex")) {
    return "cli";
  }
  if (matchesPackageOrSpecPrefix(p, "site-runtime")) {
    return "user-facing";
  }
  return "internal";
};

/** Fail-closed selective live QA gate: returns true iff the task touches a UI, CLI, or user-facing surface (or carries [qa:manual]), and does not carry an explicit [qa:auto] override. */
export const taskRequiresManualQa = (surface: OpsQaSurface, title: string): boolean => {
  const lower = (title).toLowerCase();
  if ((lower).includes("[qa:auto]")) {
    return false;
  }
  if ((lower).includes("[qa:manual]")) {
    return true;
  }
  return surface !== "internal";
};

/** Maps whether a landed branch requires live manual QA into its authoritative post-merge work/task status: awaiting_qa for UI/CLI/user-facing tasks, done for internal tasks. */
export const postMergeTaskStatus = (requiresManualQa: boolean): "awaiting_qa" | "done" =>
  requiresManualQa ? "awaiting_qa" : "done";

/** Deterministic severity weight for structured QA/intent misalignment categories: wrong_intent and mental_model_gap carry 2x weight over routine defects or scope creep; none carries 0. */
export const alignmentMisalignmentWeight = (mismatchKind: string): number => {
  if ((mismatchKind === "wrong_intent") || (mismatchKind === "mental_model_gap")) {
    return 2;
  }
  if ((mismatchKind === "defect_regression") || (mismatchKind === "overengineered_scope")) {
    return 1;
  }
  return 0;
};

/** Honest bounded integer intent-alignment percentage in [0, 100]: returns -1 (unmeasured) when alignedWeight + misalignedWeight <= 0, never faking 100% on zero human observations. */
export const computeAlignmentScorePct = (alignedWeight: number, misalignedWeight: number): number => {
  const a = alignedWeight < 0 ? 0 : alignedWeight;
  const m = misalignedWeight < 0 ? 0 : misalignedWeight;
  const total = a + m;
  if (total <= 0) {
    return -1;
  }
  const raw = Math.floor(((a * 100) / total));
  if (raw < 0) {
    return 0;
  }
  if (raw > 100) {
    return 100;
  }
  return raw;
};

/** Honest bounded integer autonomy rate in [0, 100] representing the share of landed tasks that completed with zero human intervention; returns -1 when totalLandedCount <= 0. */
export const computeAutonomyRatePct = (autoDoneCount: number, totalLandedCount: number): number => {
  if (totalLandedCount <= 0) {
    return -1;
  }
  const clamped = autoDoneCount < 0 ? 0 : (autoDoneCount > totalLandedCount ? totalLandedCount : autoDoneCount);
  return Math.floor(((clamped * 100) / totalLandedCount));
};

/** Maps a numeric scheduling lane (0 = urgent, 1 = roadmap, 2 = followup) to its canonical Mission Control lane badge label. */
export const workTaskLaneLabel = (lane: number): OpsTaskLane => {
  if (lane <= 0) {
    return "urgent";
  }
  if (lane === 1) {
    return "roadmap";
  }
  return "followup";
};

/** Maps a numeric scheduling lane (0 = urgent, 1 = roadmap, 2 = followup) to its deterministic @lionlang/ui semantic badge tone. */
export const workTaskLaneTone = (lane: number): OpsTone => {
  if (lane <= 0) {
    return "error";
  }
  if (lane === 1) {
    return "accent";
  }
  return "muted";
};

/** Maps a work/task status, claimable flag, and expired-lease flag into Mission Control #queue row group order: 0 = active in-flight (awaiting_qa, merging, live claimed), 1 = claimable (live fair-share scheduling order), 2 = blocked open, 3 = quarantined, 4 = done/other. */
export const opsQueueDisplayGroup = (status: string, isClaimable: boolean, hasExpiredLease: boolean): number => {
  if ((status === "awaiting_qa") || (status === "merging") || ((status === "claimed") && !(isClaimable) && !(hasExpiredLease))) {
    return 0;
  }
  if (isClaimable) {
    return 1;
  }
  if (status === "open") {
    return 2;
  }
  if (status === "quarantined") {
    return 3;
  }
  return 4;
};

/** Computes a deterministic integer half-up rounded rolling-window mean in basis points (0..10000); returns 0 when sumBps <= 0 or count <= 0. */
export const computeRollingBaselineBps = (sumBps: number, count: number): number =>
  (count <= 0) || (sumBps <= 0) ? 0 : Math.floor(((sumBps + Math.floor((count / 2))) / count));

/** Noise-resistant proc-eval regression detector: requires a basis-point drop below rollingBaselineBps beyond toleranceBps, positive thresholds, at least one new failure (preventing stagnant repeat alarms), AND either a multi-failure burst (newFailures >= minNewFailures) or a sustained rolling-window drop (consecutiveDrops >= minConsecutiveDrops). */
export const detectProcEvalRegression = (rollingBaselineBps: number, currPassBps: number, toleranceBps: number, newFailures: number, minNewFailures: number, consecutiveDrops: number, minConsecutiveDrops: number): boolean =>
  detectEvalRegression(rollingBaselineBps, currPassBps, toleranceBps) && (minNewFailures > 0) && (minConsecutiveDrops > 0) && (newFailures > 0) && ((newFailures >= minNewFailures) || (consecutiveDrops >= minConsecutiveDrops));

/** Fail-closed eviction guard for Mission Control's managed subprocess ring buffer: returns true iff maxEntries > 0, totalCount > maxEntries, and oldestFinishedIdx points to a valid non-running entry inside [0, totalCount - 1] so still-running workers are never dropped. */
export const shouldEvictManagedProc = (totalCount: number, maxEntries: number, oldestFinishedIdx: number): boolean =>
  (maxEntries > 0) && (totalCount > maxEntries) && (oldestFinishedIdx >= 0) && (oldestFinishedIdx < totalCount);

/** Returns a deterministic, actionable live verification target (URL or CLI command) for a landed UI, CLI, or user-facing task based on its surface, touched summary, and Mission Control port. */
export const buildQaVerificationTarget = (surface: OpsQaSurface, touchedSummary: string, opsPort: number): string => {
  const port = clampOpsPort(opsPort);
  const pStr = String(port);
  if ((touchedSummary).includes("packages/metrics/ops") || (touchedSummary).includes("specs/metrics/ops-") || (touchedSummary).includes("packages/metrics/src/ops-")) {
    return `${"Open http://127.0.0.1:"}${pStr}${"/ (Mission Control live UI)"}`;
  }
  if ((touchedSummary).includes("packages/repl") || (touchedSummary).includes("specs/repl") || (touchedSummary).includes("packages/ui") || (touchedSummary).includes("specs/ui")) {
    return "Run: bun run --cwd packages/repl dev (or open docs/playground.html)";
  }
  if ((touchedSummary).includes("packages/site-runtime") || (touchedSummary).includes("specs/site-runtime") || (surface === "user-facing")) {
    return "Run: bun run docs && open docs/docs.html (or docs/index.html)";
  }
  if ((touchedSummary).includes("packages/rex") || (touchedSummary).includes("specs/rex")) {
    return "Run: bun run --cwd packages/rex test (and verify rex CLI live)";
  }
  if ((surface === "cli") || (touchedSummary).includes("packages/cli") || (touchedSummary).includes("specs/cli")) {
    return "Run: bun run --cwd packages/cli cli --help and test changed subcommand";
  }
  if (surface === "ui") {
    return `${"Open http://127.0.0.1:"}${pStr}${"/ (or REPL UI) and verify changed view live"}`;
  }
  return "Internal change — auto-completes on merge (no manual QA needed)";
};

/** Returns true iff a human misalignment category reflects an intent or mental-model mismatch (wrong_intent or mental_model_gap) that should synthesize a draft User Principle proposal for 1-click adoption. */
export const shouldProposePrincipleFromMismatch = (mismatchKind: string): boolean =>
  (mismatchKind === "wrong_intent") || (mismatchKind === "mental_model_gap");

/** Honest self-eval alignment regression guard: never fires below minVerdicts or when scores are unmeasured (-1); returns true iff verdictCount >= minVerdicts and either Intent Alignment % or First-Pass Live QA % drops below thresholdPct. */
export const detectAlignmentEvalRegression = (alignmentScorePct: number, firstPassQaPct: number, verdictCount: number, qaReviewCount: number, minVerdicts: number, thresholdPct: number): boolean =>
  (minVerdicts > 0) && (thresholdPct > 0) && (verdictCount >= minVerdicts) && (((alignmentScorePct >= 0) && (alignmentScorePct < thresholdPct)) || ((qaReviewCount >= minVerdicts) && (firstPassQaPct >= 0) && (firstPassQaPct < thresholdPct)));

/** Fail-closed hygiene predicate for pruning orphaned Lion temporary worktrees strictly under tmpRoot matching lion-mq-*\/lion-worker-wt-*\/lion-res-wt-* prefixes: never prunes non-tmp paths, active leased or live-PID worktrees, dirty working trees with uncommitted edits, fresh directories below minAgeMs, or unmerged worker branches ahead of main. */
export const canPruneTempWorktree = (wtPath: string, tmpRoot: string, isDetached: boolean, hasActiveLease: boolean, aheadOfMain: number, mergedIntoMain: boolean, ageMs: number, minAgeMs: number, dirExists: boolean, isDirty: boolean): boolean =>
  ((tmpRoot).length > 0) && (wtPath).startsWith(tmpRoot) && ((wtPath).includes("/lion-mq-wt-") || (wtPath).includes("/lion-mq-cas-") || (wtPath).includes("/lion-mq-resolve-") || (wtPath).includes("/lion-worker-wt-") || (wtPath).includes("/lion-res-wt-")) && !(hasActiveLease) && (!(dirExists) || (!(isDirty) && (minAgeMs > 0) && (ageMs >= minAgeMs) && (isDetached || (mergedIntoMain && (aheadOfMain <= 0)))));

/** Normalizes a Mission Control jaz-eval suite selector into the closed set {"meta-optimize", "trace-memory"}. */
export const normalizeOpsJazEvalSuite = (raw: string): "meta-optimize" | "trace-memory" =>
  raw === "meta-optimize" ? "meta-optimize" : "trace-memory";

/** Returns true iff zero jaz-eval staging runs are currently active, the suite is valid, and the selected model is a Gemini 4 Neon model. */
export const shouldSpawnOpsJazEval = (inFlightCount: number, isValidSuite: boolean, isNeonModel: boolean): boolean =>
  (inFlightCount <= 0) && isValidSuite && isNeonModel;

/** Pure kernel builder for Mission Control `bun run jaz-eval --provider agy --stage-proposals` CLI arguments with optional isolated SQLite store path. */
export const buildOpsJazEvalArgs = (suite: "meta-optimize" | "trace-memory", model: string, storePath = ""): readonly string[] => {
  const baseArgs = ["run", "packages/metrics/jaz-eval.ts", "--suite", suite, "--provider", "agy", "--model", model, "--rounds", "1", "--stage-proposals"];
  const trimmedStore = (storePath).trim();
  if ((trimmedStore).length > 0) {
    return [...(baseArgs), "--store", trimmedStore];
  }
  return baseArgs;
};

/** Fail-closed wall-clock lease expiration predicate: returns true iff expiresAtMs is a real Unix epoch millisecond deadline (>= 1_000_000_000_000) at or before wallNowMs, breaking the work/clock Catch-22 deadlock while preserving synthetic small-timestamp unit test clocks. */
export const isLeaseWallClockExpired = (expiresAtMs: number, wallNowMs: number): boolean =>
  (expiresAtMs >= 1_000_000_000_000) && (wallNowMs >= expiresAtMs);

/** Fail-closed Git commit SHA validator for Mission Control /api/ops/qa-diff: accepts only 7..40 hexadecimal characters with no flags, spaces, or path separators. */
export const isValidGitCommitSha = (raw: string): boolean => {
  const s = ((raw).trim()).toLowerCase();
  const len = (s).length;
  return (len >= 7) && (len <= 40) && ((s).split("")).every(((ch) => ("0123456789abcdef").includes(ch)));
};

/** Fail-closed relative path guard for Mission Control /api/ops/doc/<relPath>: blocks traversal, backslashes, URL schemes, query/hash fragments, whitespace, and non-asset extensions. */
export const isSafeOpsDocRelPath = (raw: string): boolean => {
  const s = (raw).trim();
  const len = (s).length;
  return (len > 0) && (len <= 180) && !((s).startsWith("/")) && !((s).startsWith(".")) && !((s).includes("..")) && !((s).includes("\\")) && !((s).includes("://")) && !((s).includes("?")) && !((s).includes("#")) && !((s).includes(" ")) && ((s).endsWith(".html") || (s).endsWith(".css") || (s).endsWith(".js") || (s).endsWith(".svg"));
};

/** Drain-gate predicate eliminating active-Conductor hot-reload starvation: returns true iff a host code or main-ref upgrade is pending under supervised hot-reload (codeChanged && autoUpgradeEnabled && exitOnHotReload), pausing new child spawns so runningProcs monotonically reaches 0 and triggers reload. */
export const shouldPauseConductorSpawnsForHotReload = (codeChanged: boolean, autoUpgradeEnabled: boolean, exitOnHotReload: boolean): boolean =>
  codeChanged && autoUpgradeEnabled && exitOnHotReload;

/** Returns true iff a managed worker process exited non-zero within fastFailThresholdMs, identifying startup/import crash loops (such as stale dist/ SyntaxError) rather than long-running task executions. */
export const isAutoDrainFastCrash = (exitCode: number, elapsedMs: number, fastFailThresholdMs: number): boolean =>
  (exitCode !== 0) && (fastFailThresholdMs > 0) && (elapsedMs >= 0) && (elapsedMs < fastFailThresholdMs);

/** Advances the consecutive auto-drain fast-crash counter: resets to 0 on any clean exit or sustained worker run (>= fastFailThresholdMs), and increments non-negative streaks by 1 on fast crashes. */
export const nextAutoDrainFastFailureStreak = (prevFailures: number, exitCode: number, elapsedMs: number, fastFailThresholdMs: number): number => {
  if (!(isAutoDrainFastCrash(exitCode, elapsedMs, fastFailThresholdMs))) {
    return 0;
  }
  if (prevFailures < 0) {
    return 1;
  }
  return prevFailures + 1;
};

/** Fail-closed auto-drain crash-loop circuit breaker: returns true iff maxFastFailures > 0 and consecutiveFastFailures >= maxFastFailures, halting unbounded worker spawn storms. */
export const shouldTripAutoDrainCircuitBreaker = (consecutiveFastFailures: number, maxFastFailures: number): boolean =>
  (maxFastFailures > 0) && (consecutiveFastFailures >= maxFastFailures);

/** Computes bounded deterministic backoff cooldown (1x -> 2x -> 4x capped at maxCooldownMs) before the auto-drain circuit breaker trips. */
export const computeAutoDrainRetryCooldownMs = (baseCooldownMs: number, consecutiveFastFailures: number, maxCooldownMs: number): number => {
  if (baseCooldownMs <= 0) {
    return 0;
  }
  if (consecutiveFastFailures <= 0) {
    return baseCooldownMs;
  }
  if (consecutiveFastFailures === 1) {
    if (maxCooldownMs < baseCooldownMs) {
      return baseCooldownMs;
    }
    if ((baseCooldownMs + baseCooldownMs) > maxCooldownMs) {
      return maxCooldownMs;
    }
    return baseCooldownMs + baseCooldownMs;
  }
  if (maxCooldownMs < baseCooldownMs) {
    return baseCooldownMs;
  }
  if (((baseCooldownMs + baseCooldownMs) + (baseCooldownMs + baseCooldownMs)) > maxCooldownMs) {
    return maxCooldownMs;
  }
  return (baseCooldownMs + baseCooldownMs) + (baseCooldownMs + baseCooldownMs);
};

/** Normalizes a repository path or scope prefix by trimming whitespace, stripping leading ./, and stripping trailing / so directory scopes classify identically to file paths. */
const normalizeQaPath = (filePath: string): string => {
  const raw = (filePath).trim();
  const p0 = (raw).startsWith("./") ? (raw).slice(2) : raw;
  if (((p0).length > 0) && (p0).endsWith("/")) {
    return (p0).slice(0, ((p0).length - 1));
  }
  return p0;
};

/** Returns true for empty paths, unit/property tests, verified pure logic kernels, and package/tsconfig manifests that are never visual UI/CLI changes. */
const isNonVisualArtifactPath = (p: string): boolean =>
  (p === "") || (p).endsWith(".test.ts") || (p).endsWith(".spec.ts") || (p).includes("/tests/") || (p).endsWith("-kernel.ts") || (p).endsWith("-kernel.lion.json") || (p).endsWith("/package.json") || (p).endsWith("/tsconfig.json");

/** Returns true for formal-spec and TLA+ proof artifacts that never require visual live QA. */
const isFormalProofPath = (p: string): boolean =>
  (p).endsWith("formal-spec.lion.json") || (p).endsWith("tla-model.lion.json") || (p).endsWith(".formal.lion.json") || (p).endsWith(".tla.lion.json") || (p).endsWith("-formal.lion.json") || (p).endsWith("-tla.lion.json");

/** Returns true for non-visual backend MCP, object-store, codec, coordination, and vector-index plumbing housed inside packages/cli or specs/cli. */
const isInternalCliPlumbingPath = (p: string): boolean =>
  (p).includes("/mcp-") || (p).endsWith("mcp-tools.json") || (p).endsWith("ingest-rules.json") || (p).endsWith("conductor.json") || (p).includes("-object-store.") || (p).includes("-codec.") || (p).includes("/agent-coord-") || (p).includes("/vector-ann") || (p).includes("/memory-vector-index");

/** Returns true for internal library ops, ingest pipelines, and hook runners under packages/cli or specs/cli that have no direct visual CLI UX change. */
const isInternalCliOpsPath = (p: string): boolean =>
  (p).includes("/arch-ops.") || (p).includes("/arch-diff.") || (p).includes("/ast-tools.") || (p).includes("/ast-transform-ops.") || (p).includes("/db-diff-ops.") || (p).includes("-ingest.") || (p).includes("/csv-sniffer.") || (p).includes("/hook-install.") || (p).includes("/hook-runner.");

/** Returns true iff normalized path p equals or lies beneath packages/<pkgName> or specs/<pkgName>. */
const matchesPackageOrSpecPrefix = (p: string, pkgName: string): boolean => {
  const pkgRoot = `${"packages/"}${pkgName}`;
  const specRoot = `${"specs/"}${pkgName}`;
  return (p === pkgRoot) || (p).startsWith(`${pkgRoot}${"/"}`) || (p === specRoot) || (p).startsWith(`${specRoot}${"/"}`);
};

/** Returns true iff normalized path p belongs to a visual UI package (ui, repl) or Mission Control visual UI files (app.lion.json, ops-ui). */
const isVisualUiSurfacePath = (p: string): boolean =>
  (matchesPackageOrSpecPrefix(p, "ui") || matchesPackageOrSpecPrefix(p, "repl") || (p === "packages/metrics/ops/app.lion.json") || (p === "specs/metrics/ops-ui.lion.json") || (p === "packages/metrics/src/ops-ui.ts")) || (p).startsWith("packages/metrics/ops/tabs/");

const QA_SURFACE_PRIORITY_TABLE: Readonly<Record<string, number>> = {
  "cli": 2,
  "ui": 3,
  "user-facing": 1,
};

/** Maps a QA surface onto its canonical lattice priority: ui (3) > cli (2) > user-facing (1) > internal (0). */
const qaSurfacePriority = (surface: OpsQaSurface): number =>
  QA_SURFACE_PRIORITY_TABLE[surface] ?? 0;

/** Lattice join over OpsQaSurface (internal < user-facing < cli < ui), guaranteeing commutative, idempotent, order-independent surface aggregation across pre-land preview and post-land settlement. */
export const mergeQaSurfaces = (a: OpsQaSurface, b: OpsQaSurface): OpsQaSurface =>
  qaSurfacePriority(a) >= qaSurfacePriority(b) ? a : b;

/** Selects the contamination-free post-land file diff strategy: prefers explicit branch touchedPaths, then 3-dot merge-base diff (baseSha...headSha) when base != head, never falling back to head_show when base === head. */
export const selectQaDiffMode = (hasExplicitPaths: boolean, hasBaseSha: boolean, hasHeadSha: boolean, baseEqualsHead: boolean): "explicit_paths" | "three_dot_diff" | "head_show" | "empty" => {
  if (hasExplicitPaths) {
    return "explicit_paths";
  }
  if (hasBaseSha && hasHeadSha && baseEqualsHead) {
    return "empty";
  }
  if (hasBaseSha && hasHeadSha) {
    return "three_dot_diff";
  }
  if (hasHeadSha) {
    return "head_show";
  }
  return "empty";
};

/** Selects the authoritative pre-land QA preview path source: strictly prefers declared explicit or inline [scope:write:...] paths so internal-scoped tasks never fall back to prose heuristics, using mentioned repo paths only when no scope is declared. */
export const selectQaPreviewPathSource = (explicitScopeCount: number, inlineWriteScopeCount: number, mentionedPathCount: number): "scope_paths" | "mentioned_paths" | "none" => {
  if ((explicitScopeCount > 0) || (inlineWriteScopeCount > 0)) {
    return "scope_paths";
  }
  if (mentionedPathCount > 0) {
    return "mentioned_paths";
  }
  return "none";
};

/** Returns true iff a work/merge_item status represents an active landing state (queued, testing, or bisected) whose branch must never be classified as an orphan. */
export const isActiveMergeItemStatus = (status: string): boolean =>
  (status === "queued") || (status === "testing") || (status === "bisected");

/** Fail-closed Mission Control worker branch status classifier: prefers active-lease, then queued-merge for any branch with an active queued/testing/bisected merge item, and classifies as orphan only when neither holds. */
export const classifyWorkerBranchStatus = (hasActiveLease: boolean, hasActiveMergeItem: boolean): OpsWorkerBranchStatus => {
  if (hasActiveLease) {
    return "active-lease";
  }
  if (hasActiveMergeItem) {
    return "queued-merge";
  }
  return "orphan";
};

const DEFAULT_MERGE_ITEM_DIAGNOSTIC_REASON_TABLE: Readonly<Record<string, string>> = {
  "bisected": "Bisected — deferred pending sibling conflict resolution",
  "merged": "Landed on main",
  "queued": "Waiting for merge-queue",
  "testing": "Validating speculative batch",
};

/** Deterministic default diagnostic reason for non-rejected merge-queue items in Mission Control, clearly labeling bisected items as deferred pending sibling conflict resolution. */
export const defaultMergeItemDiagnosticReason = (status: string): string =>
  DEFAULT_MERGE_ITEM_DIAGNOSTIC_REASON_TABLE[status] ?? "";

/** Returns true iff startup formal proof verification has not yet populated any proof check results (totalCount <= 0). */
export const isOpsProofsWarming = (totalCount: number): boolean =>
  totalCount <= 0;

/** Formats the Mission Control Proofs tab badge: returns Warming… during startup verification (totalCount <= 0) instead of a misleading 0/0, otherwise passingCount/totalCount. */
export const formatOpsProofsBadge = (passingCount: number, totalCount: number): string =>
  isOpsProofsWarming(totalCount) ? "Warming…" : `${String(passingCount)}${"/"}${String(totalCount)}`;

/** Prepends a toast onto the Mission Control notification stack, deduplicating identical (message, tone) entries and capping stack height to [1, maxCount] (default 4) so notifications stack without overlapping or unbounded growth. */
export const pushOpsToast = (existing: readonly OpsToastItem[], next: OpsToastItem, maxCount: number = 4): readonly OpsToastItem[] => {
  const cap = maxCount < 1 ? 1 : Math.floor(maxCount);
  const nextMsg = (next).message;
  const nextTone = (next).tone;
  const deduped = (existing).filter(((item) => !((((item).message === nextMsg) && ((item).tone === nextTone)))));
  const merged = [next, ...(deduped)];
  if ((merged).length > cap) {
    return (merged).slice(0, cap);
  }
  return merged;
};

/** Dismisses a single toast by id from the Mission Control toast stack, or clears all toasts when toastId is absent or empty. */
export const dismissOpsToast = (existing: readonly OpsToastItem[], toastId: string = ""): readonly OpsToastItem[] =>
  (toastId).length === 0 ? [] : (existing).filter(((item) => (item).id !== toastId));

/** Removes toasts whose createdAtMs timestamp has exceeded ttlMs while preserving fresh and untimed notifications. */
export const pruneExpiredOpsToasts = (existing: readonly OpsToastItem[], nowMs: number, ttlMs: number = 10000): readonly OpsToastItem[] =>
  (existing).filter(((item) => {
  const ts = Object.hasOwn(item, "createdAtMs") ? (item).createdAtMs : 0;
  return (ts <= 0) || ((nowMs - ts) < ttlMs);
}));

/** Returns true iff a Mission Control draft field is locked to invariant defaults (max parallelism, Lion Agent runner, no timeout) and cannot be downgraded via update-draft. */
export const isLockedOpsDraftField = (field: string): boolean =>
  (LOCKED_OPS_DRAFT_FIELDS).includes(field);

/** Combines live heartbeating workers with freshly spawned startup-grace reserved slots so Mission Control refills spare parallelism immediately without oversubscribing before heartbeats land. */
const computeEffectiveActiveWorkerSlots = (aliveLiveWorkers: number, pendingStartupSlots: number): number =>
  (aliveLiveWorkers < 0 ? 0 : aliveLiveWorkers) + (pendingStartupSlots < 0 ? 0 : pendingStartupSlots);

/** Fail-closed straggler-free headroom refill guard for maximum-parallelism worker dispatch: spawns additional slots whenever enabled, claimableCount > 0, runningWorkerProcs < capped maxParallelism, effective occupied slots (alive + pendingStartup) < capped maxParallelism, and cooldown elapsed. */
export const shouldAutoDrainWorkersAtMaxParallelism = (enabled: boolean, claimableCount: number, runningWorkerProcs: number, aliveLiveWorkers: number, pendingStartupSlots: number, maxParallelism: number, elapsedMs: number, cooldownMs: number): boolean => {
  const cap = clampAutoWorkerCount(maxParallelism);
  const occupied = computeEffectiveActiveWorkerSlots(aliveLiveWorkers, pendingStartupSlots);
  return enabled && (claimableCount > 0) && (cap >= 1) && (runningWorkerProcs >= 0) && (runningWorkerProcs < cap) && (occupied < cap) && (cooldownMs >= 0) && (elapsedMs >= cooldownMs);
};

/** Computes the exact number of additional parallel worker slots in [0, 16] to spawn for claimable tasks above effective occupied slots (alive + pendingStartup). */
export const computeAutoDrainSlotsForMaxParallelism = (claimableCount: number, aliveLiveWorkers: number, pendingStartupSlots: number, maxParallelism: number): number =>
  computeAutoDrainSlots(claimableCount, computeEffectiveActiveWorkerSlots(aliveLiveWorkers, pendingStartupSlots), maxParallelism);
