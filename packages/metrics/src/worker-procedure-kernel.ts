// Generated from specs/metrics/worker-procedure-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified Lion Procedure deliverable checks, AFI bounce computation, and live blog URL extraction kernel for autonomous bun run worker runs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isFeatureMagnitude partitions M/L/P-N feature tasks from XS/S quick tasks (proved: true, proof/valid?: true)
 * - [prove] computeWorkerAfi is always non-negative for any integer bounce counts and boolean QBA flag (proved: true, proof/valid?: true)
 * - [prove] extractBlogSlugsFromPaths extracts only docs-model/blog/<slug>.json paths cleanly (proved: true, proof/valid?: true)
 * - [prove] formatBlogLiveUrl formats canonical lionlang.dev blog URLs (proved: true, proof/valid?: true)
 * - [prove] collectMissingProcedureDeliverables returns empty for XS/S non-research tasks and exact missing deliverables for M/L/research tasks (proved: true, proof/valid?: true)
 * - [prove] clampMaxFollowups always returns an integer inside [0, 3] (proved: true, proof/valid?: true)
 * - [prove] canEnqueueReconcile never allows attempt <= 0 or attempt > 2 or attempt > maxAttempts (proved: true, proof/valid?: true)
 * - [prove] inferTaskKind classifies code-redundancy and policy-gates tasks as refactor and feature tasks as feature (proved: true, proof/valid?: true)
 * - [prove] shouldQuarantineTask triggers iff epoch reaches max(1, maxAttempts) (proved: true, proof/valid?: true)
 * - [prove] collectMissingProcedureDeliverablesForKind makes blog-post optional for refactor tasks while enforcing history-note and property-tests (proved: true, proof/valid?: true)
 * - [prove] shouldAllowWorkerCompletion rejects empty diffs and failed runs across all boolean combinations (proved: true, proof/valid?: true)
 * - [prove] shouldRunSelfRepair never retries passing runs or exceeds maxRepairs <= 3 (proved: true, proof/valid?: true)
 * - [prove] shouldRunConflictResolve never triggers without handwritten conflicts or beyond maxResolves <= 2 (proved: true, proof/valid?: true)
 * - [prove] shouldRunCasConflictResolve enforces single-batch, shared <= 2 conflict bound, and <= 3 CAS retries (proved: true, proof/valid?: true)
 * - [prove] shouldPruneOrphanWorkerBranch never prunes non-worker or active-worktree branches and preserves unmerged active epochs (proved: true, proof/valid?: true)
 * - [prove] effectiveFollowupLimit returns 0 for any followup or reconcile task and stays inside [0, 3] for all primary tasks (proved: true, proof/valid?: true)
 * - [prove] taskSchedulePriorityBucket orders reconcile (0) < primary (1) < followup (2) (proved: true, proof/valid?: true)
 * - [prove] effectiveSchedulePriority stays in [0, 2], preserves reconcile/primary, keeps fresh follow-ups at 2, and promotes aged follow-ups to 1 (proved: true, proof/valid?: true)
 * - [prove] classifyCommandFailureMode attributes compound && pipeline failures by actual failing output stage and falls back cleanly on minimal output (proved: true, proof/valid?: true)
 */

/** Returns true when a queued task magnitude (M, L, or P-N) requires full Lion Procedure deliverables (reified history plan, live blog post, and property tests). */
export const isFeatureMagnitude = (magnitude: string): boolean =>
  (magnitude === "M") || (magnitude === "L") || (magnitude === "P-N");

/** Computes deterministic Agent Friction Index (AFI >= 0) from parsed extract, policy, and lint bounces plus missing query-before-edit discipline. */
export const computeWorkerAfi = (extractBounces: number, policyBounces: number, lintBounces: number, queriedBeforeFirstEdit: boolean): number => {
  const e = extractBounces > 0 ? extractBounces : 0;
  const p = policyBounces > 0 ? policyBounces : 0;
  const l = lintBounces > 0 ? lintBounces : 0;
  const qPenalty = queriedBeforeFirstEdit ? 0 : 1;
  return e + (p + (l + qPenalty));
};

/** Formats the live lionlang.dev blog URL for a published docs-model/blog/<slug>.json post. */
export const formatBlogLiveUrl = (slug: string): string =>
  `${"https://lionlang.dev/blog/"}${slug}${".html"}`;

/** Extracts sorted-order blog post slugs from repository paths matching docs-model/blog/<slug>.json. */
export const extractBlogSlugsFromPaths = (changedPaths: readonly string[]): readonly string[] =>
  ((changedPaths).filter(((p) => (p).startsWith("docs-model/blog/") && (p).endsWith(".json") && ((p).length > 21)))).map(((p) => (p).slice(16, ((p).length - 5))));

/** Returns missing Lion Procedure deliverables for M/L/P-N or research-promoted tasks (history-note, blog-post, property-tests), or empty list for XS/S maintenance tasks. */
export const collectMissingProcedureDeliverables = (magnitude: string, isResearchTask: boolean, hasHistoryNote: boolean, hasBlogPost: boolean, hasTestFile: boolean): readonly string[] =>
  !(isFeatureMagnitude(magnitude)) && !(isResearchTask) ? [] : [...((hasHistoryNote ? [] : ["history-note"])), ...([...((hasBlogPost ? [] : ["blog-post"])), ...((hasTestFile ? [] : ["property-tests"]))])];

/** Clamps the maximum number of auto-enqueued follow-up tasks per completed worker run into [0, 3] to prevent runaway queue amplification. */
export const clampMaxFollowups = (limit: number): number => {
  if (limit <= 0) {
    return 0;
  }
  if (limit > 3) {
    return 3;
  }
  return limit;
};

/** Fail-closed guard for automatic merge-queue reconciliation tasks: allows only attempts in [1, min(2, max(0, maxAttempts))] so conflicting branches never cause infinite retry storms. */
export const canEnqueueReconcile = (attempt: number, maxAttempts: number): boolean => {
  const cap = maxAttempts <= 0 ? 0 : (maxAttempts > 2 ? 2 : maxAttempts);
  return (attempt >= 1) && (attempt <= cap);
};

/** Classifies a queued task as refactor (internal deduplication, hygiene, or policy-gate consolidation) versus feature (user-facing capability). */
export const inferTaskKind = (taskId: string, taskTitle: string): string =>
  (taskTitle).includes("[code-redundancy]") || (taskId).includes("dedup") || (taskId).includes("policy-gates") || (taskId).includes("hygiene") || (taskId).includes("refactor") ? "refactor" : "feature";

/** Returns true iff a task's current attempt epoch has reached or exceeded the bounded maxAttempts threshold (>= 1). */
export const shouldQuarantineTask = (epoch: number, maxAttempts: number): boolean => {
  const cap = maxAttempts > 0 ? maxAttempts : 1;
  return epoch >= cap;
};

/** Returns missing Lion Procedure deliverables tailored by taskKind: refactor tasks require history-note and property-tests (blog-post optional), whereas feature tasks require history-note, blog-post, and property-tests. */
export const collectMissingProcedureDeliverablesForKind = (magnitude: string, isResearchTask: boolean, taskKind: string, hasHistoryNote: boolean, hasBlogPost: boolean, hasTestFile: boolean): readonly string[] =>
  !(isFeatureMagnitude(magnitude)) && !(isResearchTask) ? [] : [...((hasHistoryNote ? [] : ["history-note"])), ...([...((hasBlogPost || (taskKind === "refactor") ? [] : ["blog-post"])), ...((hasTestFile ? [] : ["property-tests"]))])];

/** Fail-closed completion predicate: an autonomous worker may only mark a task complete when execution/verification succeeded AND at least one commit was produced (empty-diff no-ops never complete). */
export const shouldAllowWorkerCompletion = (ok: boolean, hasCommits: boolean): boolean =>
  ok && hasCommits;

/** Returns true iff a worker failed validation/deliverables and still has remaining bounded self-repair budget (0 <= attempt < maxRepairs <= 3). */
export const shouldRunSelfRepair = (ok: boolean, attempt: number, maxRepairs: number): boolean =>
  !(ok) && (attempt >= 0) && (maxRepairs > 0) && (maxRepairs <= 3) && (attempt < maxRepairs);

/** Returns true iff a merge candidate hit handwritten git conflicts and still has bounded conflict-resolution budget (0 <= attempt < maxResolves <= 2). */
export const shouldRunConflictResolve = (hasHandwrittenConflict: boolean, attempt: number, maxResolves: number): boolean =>
  hasHandwrittenConflict && (attempt >= 0) && (maxResolves > 0) && (maxResolves <= 2) && (attempt < maxResolves);

/** Returns true iff a single-branch CAS-race re-validation hit a conflict within the shared bounded conflict budget (0 <= totalAttempts < maxResolves <= 2) and bounded CAS retry cap (1 <= casTry <= maxCasTries <= 3). */
export const shouldRunCasConflictResolve = (hasConflict: boolean, isSingleBatch: boolean, totalAttempts: number, maxResolves: number, casTry: number, maxCasTries: number): boolean =>
  isSingleBatch && shouldRunConflictResolve(hasConflict, totalAttempts, maxResolves) && (casTry >= 1) && (maxCasTries >= 1) && (maxCasTries <= 3) && (casTry <= maxCasTries);

/** Fail-closed orphan worker-branch prune predicate: only prunes local worker/* branches not checked out in any active worktree that are already merged into target, belong to a done task, or are superseded by a higher-epoch branch. */
export const shouldPruneOrphanWorkerBranch = (isWorkerBranch: boolean, hasActiveWorktree: boolean, isMergedIntoTarget: boolean, isTaskDone: boolean, isSupersededEpoch: boolean): boolean =>
  isWorkerBranch && !(hasActiveWorktree) && (isMergedIntoTarget || isTaskDone || isSupersededEpoch);

/** Caps recursive follow-up depth at 1: returns 0 whenever the parent task is already a followup-* or reconcile-* task, and clamps primary tasks into [0, 3]. */
export const effectiveFollowupLimit = (isFollowupTask: boolean, isReconcileTask: boolean, limit: number): number =>
  isFollowupTask || isReconcileTask ? 0 : clampMaxFollowups(limit);

/** Maps a work/task class to its base scheduling priority bucket: reconcile (0) < primary/dogfooding/roadmap (1) < followup (2). */
export const taskSchedulePriorityBucket = (isReconcile: boolean, isFollowup: boolean): number => {
  if (isReconcile) {
    return 0;
  }
  if (isFollowup) {
    return 2;
  }
  return 1;
};

/** Anti-starvation monotonic aging priority: preserves reconcile (0) and primary (1), keeps fresh follow-ups at (2), and promotes aged follow-ups to (1) once ageMs >= agingThresholdMs >= 0. */
export const effectiveSchedulePriority = (baseBucket: number, ageMs: number, agingThresholdMs: number): number => {
  if (baseBucket <= 0) {
    return 0;
  }
  if (baseBucket === 1) {
    return 1;
  }
  if ((agingThresholdMs >= 0) && (ageMs >= agingThresholdMs)) {
    return 1;
  }
  return 2;
};

/** Returns true when command output contains explicit Lion policy gate failure markers. */
const isPolicyFailureOutput = (output: string): boolean =>
  (output).includes("Lion repo policy FAILED") || (output).includes("error: script \"policy\" exited");

/** Returns true when command output contains explicit Lion spec extraction failure markers. */
const isExtractFailureOutput = (output: string): boolean =>
  (output).includes("error: script \"extract\" exited") || (output).includes("[FAILED] specs/") || (output).includes("DRIFT:") || (output).includes("Lion spec operator");

/** Returns true when command output contains explicit Biome/Ultracite check or fix failure markers. */
const isLintFailureOutput = (output: string): boolean =>
  (output).includes("error: script \"check\" exited") || (output).includes("error: script \"fix\" exited") || (output).includes("Formatter would have printed") || (output).includes("Some errors were emitted while running checks");

/** Returns true when command output identifies a non-lint/policy/extract stage failure (typecheck, vitest/affected, history, build, or docs) inside a compound shell command. */
const isOtherStageFailureOutput = (output: string): boolean =>
  (output).includes("#typecheck") || (output).includes("error TS") || (output).includes("error: script \"history\" exited") || (output).includes("The model does not hold") || (output).includes("Test Files ") || (output).includes("error: script \"affected\" exited") || (output).includes("error: script \"build\" exited") || (output).includes("#build") || (output).includes("error: script \"docs\" exited");

/** Attributes a failed shell command to lint-bounce, policy-bounce, extract-bounce, or command-retry by inspecting explicit failing stage markers in output before falling back to command-line substrings so compound && pipelines never misattribute typecheck/test/history/policy/extract failures to lint. */
export const classifyCommandFailureMode = (cmdLine: string, output: string): string => {
  if (isPolicyFailureOutput(output)) {
    return "policy-bounce";
  }
  if (isExtractFailureOutput(output)) {
    return "extract-bounce";
  }
  if (isLintFailureOutput(output)) {
    return "lint-bounce";
  }
  if (isOtherStageFailureOutput(output)) {
    return "command-retry";
  }
  if ((cmdLine).includes("bun run check") || (cmdLine).includes("ultracite") || (cmdLine).includes("biome")) {
    return "lint-bounce";
  }
  if ((cmdLine).includes("bun run policy")) {
    return "policy-bounce";
  }
  if ((cmdLine).includes("bun run extract")) {
    return "extract-bounce";
  }
  return "command-retry";
};
