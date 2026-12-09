// Generated from specs/metrics/ops-autonomy-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure arithmetic and state-gate kernel for Mission Control pagination, Aligned Autonomy Index (0..100 or -1 unmeasured), task provenance gating, post-landing depth<=1 closure, and QA fix triggering.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampOpsPageSize stays strictly within [5, 100] (proved: true, proof/valid?: true)
 * - [prove] clampOpsPage stays strictly within [1, max(1, totalPages)] (proved: true, proof/valid?: true)
 * - [prove] computeOpsTotalPages is always at least 1 across all item counts and canonical page sizes (proved: true, proof/valid?: true)
 * - [prove] computeAlignedAutonomyIndexPct is honest (-1) whenever any component is unmeasured (proved: true, proof/valid?: true)
 * - [prove] computeAlignedAutonomyIndexPct is strictly bounded in [0, 100] when all components are measured (proved: true, proof/valid?: true)
 * - [prove] computeAlignedAutonomyIndexPct reaches 100 iff every measured dimension is at least 100 (proved: true, proof/valid?: true)
 * - [prove] canSpawnPostLandingTask strictly forbids depth > 1 loops and duplicate enqueues (proved: true, proof/valid?: true)
 * - [prove] shouldTriggerQaFixTask triggers iff QA failed and no fix exists (proved: true, proof/valid?: true)
 * - [prove] computeFirstPassQaPct is honest (-1) when unmeasured and strictly bounded in [0, 100] across positive review counts (proved: true, proof/valid?: true)
 * - [prove] computeFirstPassQaPct reaches 100 iff firstPassAlignedTasks >= reviewedTaskCount across positive review counts (proved: true, proof/valid?: true)
 * - [prove] shouldBackfillTaskProvenance triggers iff task has valid id and lacks complete provenance (proved: true, proof/valid?: true)
 * - [prove] isActiveAgentFrictionEvent excludes non-agent, done tasks, and retired quarantine rows while keeping active agent friction (proved: true, proof/valid?: true)
 * - [prove] parseFrictionEventTaskId and frictionEventDedupKey parse nested -e task IDs and collapse duplicate failure pairs (proved: true, proof/valid?: true)
 * - [prove] computeZeroPromptClosurePct handles empty, negative, zero-attributed, and fully-attributed queues exactly across canonical queue sizes (proved: true, proof/valid?: true)
 * - [prove] computeZeroPromptClosurePct is strictly bounded in [0, 100], honest (reaches 100 iff attributedTasks >= totalTasks), and monotonic across canonical queue sizes (proved: true, proof/valid?: true)
 * - [prove] shouldBackfillQueueTaskProvenance triggers iff totalTasks > 0 and attributedTasks < totalTasks (proved: true, proof/valid?: true)
 */

export const DEFAULT_OPS_PAGE_SIZE: number = 20;

export const MIN_OPS_PAGE_SIZE: number = 5;

export const MAX_OPS_PAGE_SIZE: number = 100;

/** Clamps a Mission Control table page size into [5, 100], defaulting non-positive inputs to 20. */
export const clampOpsPageSize = (rawSize: number): number => {
  if (rawSize <= 0) {
    return 20;
  }
  if (rawSize < 5) {
    return 5;
  }
  if (rawSize > 100) {
    return 100;
  }
  return rawSize;
};

/** Computes total pages (>= 1) for a collection of totalItems with clamped pageSize. */
export const computeOpsTotalPages = (totalItems: number, rawPageSize: number): number => {
  const size = clampOpsPageSize(rawPageSize);
  if (totalItems <= 0) {
    return 1;
  }
  return Math.floor((((totalItems - 1) + size) / size));
};

/** Clamps a 1-based page number into [1, max(1, totalPages)]. */
export const clampOpsPage = (rawPage: number, totalPages: number): number => {
  const maxPage = totalPages < 1 ? 1 : totalPages;
  if (rawPage < 1) {
    return 1;
  }
  if (rawPage > maxPage) {
    return maxPage;
  }
  return rawPage;
};

/** Computes 0-based inclusive slice start index for a paginated collection. */
export const computeOpsPageStart = (rawPage: number, rawPageSize: number, totalItems: number): number => {
  const size = clampOpsPageSize(rawPageSize);
  const totalPages = computeOpsTotalPages(totalItems, size);
  const page = clampOpsPage(rawPage, totalPages);
  return (page - 1) * size;
};

/** Computes 0-based exclusive slice end index bounded by max(0, totalItems). */
export const computeOpsPageEnd = (rawPage: number, rawPageSize: number, totalItems: number): number => {
  const safeTotal = totalItems < 0 ? 0 : totalItems;
  const size = clampOpsPageSize(rawPageSize);
  const start = computeOpsPageStart(rawPage, size, safeTotal);
  const cand = start + size;
  if (cand > safeTotal) {
    return safeTotal;
  }
  return cand;
};

/** Clamps a measured percentage score into [0, 100] and scales it by its non-negative autonomy dimension weight. */
export const weightedAutonomyTerm = (pct: number, weight: number): number =>
  (pct < 0 ? 0 : (pct > 100 ? 100 : pct)) * weight;

/** Computes Lion's honest Aligned Autonomy Index in [0, 100] (35% intent alignment, 30% first-pass QA, 20% autonomy execution rate, 15% zero-prompt post-landing closure), returning -1 whenever any dimension is unmeasured (< 0). */
export const computeAlignedAutonomyIndexPct = (intentAlignmentPct: number, firstPassQaPct: number, autonomyRatePct: number, zeroPromptClosurePct: number): number =>
  (intentAlignmentPct < 0) || (firstPassQaPct < 0) || (autonomyRatePct < 0) || (zeroPromptClosurePct < 0) ? -1 : Math.floor(((weightedAutonomyTerm(intentAlignmentPct, 35) + weightedAutonomyTerm(firstPassQaPct, 30) + weightedAutonomyTerm(autonomyRatePct, 20) + weightedAutonomyTerm(zeroPromptClosurePct, 15)) / 100));

/** Returns true iff a work/task provenance record has a valid origin kind, non-empty origin ref, non-empty enqueuedBy actor, and non-empty rationale. */
export const isCompleteTaskProvenance = (validOriginKind: boolean, hasOriginRef: boolean, hasEnqueuedBy: boolean, hasRationale: boolean): boolean =>
  validOriginKind && hasOriginRef && hasEnqueuedBy && hasRationale;

/** Loop-free post-landing closure gate: strictly permits automatic cleanup, wire-up, or QA capture tasks iff the landed parent task is NOT itself a derived post-landing task (depth <= 1) and the deterministic idempotency key does not already exist. */
export const canSpawnPostLandingTask = (isDerivedParent: boolean, alreadyExists: boolean): boolean =>
  !(isDerivedParent) && !(alreadyExists);

/** Returns true iff automated Playwright QA failed (!passed) and no fix task already exists for that task+commit. */
export const shouldTriggerQaFixTask = (passed: boolean, fixAlreadyExists: boolean): boolean =>
  !(passed) && !(fixAlreadyExists);

/** Computes honest First-Pass Live QA Acceptance percentage in [0, 100] from per-task first QA review outcomes (distinct from worker lease claim epoch), returning -1 when no tasks have been reviewed. */
export const computeFirstPassQaPct = (firstPassAlignedTasks: number, reviewedTaskCount: number): number =>
  reviewedTaskCount <= 0 ? -1 : Math.floor((((firstPassAlignedTasks < 0 ? 0 : (firstPassAlignedTasks > reviewedTaskCount ? reviewedTaskCount : firstPassAlignedTasks)) * 100) / reviewedTaskCount));

/** Zero-click provenance backfill gate: triggers iff a task has a valid taskId and lacks complete work/task_provenance. */
export const shouldBackfillTaskProvenance = (hasCompleteProvenance: boolean, hasTaskId: boolean): boolean =>
  !(hasCompleteProvenance) && hasTaskId;

/** Strips known deterministic work/friction_event ID prefixes (fr-quarantine-, fr-bounce-, fr-reopen-, fr-proc-, stale-, fr-) and returns empty string for unlinked custom IDs. */
export const stripFrictionEventPrefix = (eventId: string): string => {
  if ((eventId).startsWith("fr-quarantine-")) {
    return (eventId).slice(14);
  }
  if ((eventId).startsWith("fr-bounce-")) {
    return (eventId).slice(10);
  }
  if ((eventId).startsWith("fr-reopen-")) {
    return (eventId).slice(10);
  }
  if ((eventId).startsWith("fr-proc-")) {
    return (eventId).slice(8);
  }
  if ((eventId).startsWith("stale-")) {
    return (eventId).slice(6);
  }
  if ((eventId).startsWith("fr-")) {
    return (eventId).slice(3);
  }
  return "";
};

/** Returns true iff s is a non-empty ASCII decimal digit string. */
export const isDigitString = (s: string): boolean =>
  ((s).length > 0) && (((Array.from(s)).filter(((ch) => !(("0123456789").includes(ch))))).length === 0);

/** Extracts the owning taskId from deterministic work/friction_event IDs of the form <prefix><taskId>-e<epoch>, returning empty string for unlinked IDs. */
export const parseFrictionEventTaskId = (eventId: string): string => {
  const body = stripFrictionEventPrefix(eventId);
  if ((body).length === 0) {
    return "";
  }
  const parts = (body).split("-e");
  const n = (parts).length;
  if (n < 2) {
    return "";
  }
  const tail = ((parts).slice((n - 1))).join("");
  if (isDigitString(tail)) {
    return ((parts).slice(0, (n - 1))).join("-e");
  }
  return "";
};

/** Extracts the trailing numeric epoch string from deterministic <prefix><taskId>-e<epoch> friction event IDs, returning empty string when absent. */
export const parseFrictionEventEpochStr = (eventId: string): string => {
  const body = stripFrictionEventPrefix(eventId);
  if ((body).length === 0) {
    return "";
  }
  const parts = (body).split("-e");
  const n = (parts).length;
  if (n < 2) {
    return "";
  }
  const tail = ((parts).slice((n - 1))).join("");
  if (isDigitString(tail)) {
    return tail;
  }
  return "";
};

/** Returns true iff a friction event category belongs to a single failed task-attempt group (task-reopened, task-retrying, worker-failure, procedure-missing). */
export const isFailureAttemptFrictionCategory = (category: string): boolean =>
  (category === "task-reopened") || (category === "task-retrying") || (category === "worker-failure") || (category === "procedure-missing");

/** Honest active agent friction gate: excludes non-agent sources, resolved done tasks, and retired task-quarantined events whose task is no longer quarantined, while preserving all open, claimed, merging, awaiting_qa, quarantined, and unlinked agent friction events. */
export const isActiveAgentFrictionEvent = (source: string, category: string, taskStatus: string): boolean =>
  (source === "agent") && (taskStatus !== "done") && ((category !== "task-quarantined") || (taskStatus === "quarantined"));

/** Canonical deduplication key for active agent friction events: collapses duplicate reopen + worker-failure/procedure-missing records for the same (taskId, epoch) into one canonical key while keeping bounces, stale-observation, and distinct epochs separate. */
export const frictionEventDedupKey = (eventId: string, category: string): string => {
  const taskId = parseFrictionEventTaskId(eventId);
  const ep = parseFrictionEventEpochStr(eventId);
  if (isFailureAttemptFrictionCategory(category) && ((taskId).length > 0) && ((ep).length > 0)) {
    return `${"fail:"}${taskId}${":e"}${ep}`;
  }
  return eventId;
};

/** Computes Lion's honest Zero-Prompt Closure percentage in [0, 100] from totalTasks and distinct attributedTasks: returns 100 when totalTasks <= 0 or attributedTasks >= totalTasks, 0 when attributedTasks <= 0, and floor((attributedTasks * 100) / totalTasks) otherwise so it never rounds up to 100% while any task remains unattributed. */
export const computeZeroPromptClosurePct = (totalTasks: number, attributedTasks: number): number => {
  if (totalTasks <= 0) {
    return 100;
  }
  if (attributedTasks <= 0) {
    return 0;
  }
  if (attributedTasks >= totalTasks) {
    return 100;
  }
  return Math.floor(((attributedTasks * 100) / totalTasks));
};

/** Returns true iff at least one work/task lacks a work/task_provenance record (totalTasks > 0 and attributedTasks < totalTasks). */
export const shouldBackfillQueueTaskProvenance = (totalTasks: number, attributedTasks: number): boolean =>
  (totalTasks > 0) && (attributedTasks < totalTasks);
