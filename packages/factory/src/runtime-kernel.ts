// Generated from specs/factory/runtime-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure runtime kernel for OFS 5.3 inline-vs-child stage dispatch, fail-closed gate/retry/head-SHA dispatch authorization, merge safety guards, ACP spawn/permission/stop-reason contracts, and deterministic journal idempotency keys.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] acpWorkerMode separates both Codex permission scopes from Antigravity auto (proved: true, proof/valid?: true)
 * - [prove] Block duplicate proposals while work runs, awaits review or awaits landing. (proved: true, proof/valid?: true)
 * - [prove] Both proof and certificate must agree with applicability and never rely on vacuity. (proved: true, proof/valid?: true)
 * - [prove] Only comparable later observations on descendants can establish survival or recurrence. (proved: true, proof/valid?: true)
 * - [prove] A recurring regression takes priority over a new high-severity finding, then maintenance. (proved: true, proof/valid?: true)
 * - [prove] Only a distinct, current, independently accepted and unreverted commit earns credit. (proved: true, proof/valid?: true)
 * - [prove] isProtectedPath agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] acceptRollout rejects any missing evidence and accepts the complete witness (proved: true, proof/valid?: true)
 * - [prove] canDispatchStage never permits unapproved required gates, stale head SHAs, or exhausted retry budgets (proved: true, proof/valid?: true)
 * - [prove] canMergeOrDismiss holds iff explicit human approval, passing review, and verified trace all hold (proved: true, proof/valid?: true)
 * - [prove] executionModeForStage and computeIdempotencyKey satisfy exact behavioral contracts (proved: true, proof/valid?: true)
 * - [prove] resolveNextStage and isAcpSuccessStopReason enforce OFS loops, short-circuits, and fail-closed ACP completion (proved: true, proof/valid?: true)
 * - [prove] buildAcpSpawnArgs always enforces --stdio and --sandbox, skips blank directories, and trims --add-dir entries (proved: true, proof/valid?: true)
 * - [prove] selectAcpPermissionOption strictly prefers allow_always over allow_once over fallback and returns null when no valid optionId exists (proved: true, proof/valid?: true)
 * - [prove] isCircuitBreakerOpen opens on any revert, threshold failures, or non-positive threshold (proved: true, proof/valid?: true)
 * - [prove] canAutoApproveGate and canAutoMergeBranch are fail-closed on high-risk tiers, open circuit breakers, failing scorers, and missing verification gates (proved: true, proof/valid?: true)
 * - [prove] classifyChangeRisk is fail-closed on empty diffs, oversized diffs, and protected paths while allowing small safe diffs (proved: true, proof/valid?: true)
 * - [prove] canDispatchWithBudget and isTokenBudgetWarning enforce fail-closed token caps and 75% pacing threshold (proved: true, proof/valid?: true)
 * - [prove] selectAcpPermissionOptionForRole never allows on readOnly roles and delegates on write roles (proved: true, proof/valid?: true)
 * - [prove] parseFailClosedReviewVerdict, isTreeShaVerificationFresh, and computePassPowK are strictly fail-closed (proved: true, proof/valid?: true)
 */

export interface StageRoutes {
  readonly success: string;
  readonly failure: string;
  readonly changes_requested: string;
  readonly revise: string;
  readonly answered: string;
}

export interface AcpPermissionOption {
  readonly kind?: string;
  readonly name?: string;
  readonly optionId?: string;
}

export type StageExecutionMode = "inline" | "child_run";

export type ReviewVerdict = "approved" | "changes_requested";

export type RiskTier = "low" | "high";

/** Codex reviewers and triage workers stay read-only. Other Codex workers use workspace access with Codex approval review. Antigravity uses auto. */
export const acpWorkerMode = (codex: boolean, readOnly: boolean): string => {
  if (!(codex)) {
    return "auto";
  }
  if (readOnly) {
    return "read-only";
  }
  return "agent";
};

/** Block duplicate proposals while work runs, awaits review or awaits landing. */
export const activeRepair = (running: boolean, waiting: boolean, completed: boolean, landed: boolean): boolean =>
  running || waiting || (completed && !(landed));

/** Both proof and certificate must agree with applicability and never rely on vacuity. */
export const validObligation = (applies: boolean, proved: boolean, valid: boolean, vacuous: boolean): boolean =>
  !(vacuous) && (applies === proved) && (applies === valid);

/** Only comparable later observations on descendants can establish survival or recurrence. */
export const repairOutcome = (reverted: boolean, retained: boolean, later: boolean, comparable: boolean, recurs: boolean): string => {
  if (reverted) {
    return "reverted";
  }
  if (!(retained)) {
    return "unreachable";
  }
  if (!(later)) {
    return "pending";
  }
  if (!(comparable)) {
    return "incomparable";
  }
  if (recurs) {
    return "regressed";
  }
  return "survived";
};

/** A recurring regression takes priority over a new high-severity finding, then maintenance. */
export const findingPriority = (regressed: boolean, urgent: boolean): number => {
  if (regressed) {
    return 0;
  }
  if (urgent) {
    return 1;
  }
  return 2;
};

/** Only a distinct, current, independently accepted and unreverted commit earns credit. */
export const verifiedLanding = (base: string, head: string, merged: string, verified: string, accepted: string, passed: boolean, reverted: boolean): boolean =>
  passed && !(reverted) && (head !== "") && (head !== base) && (head === merged) && (head === verified) && (head === accepted);

/** Accept a candidate only after successful execution, an independent behavioral check and applicable passing scores. */
export const acceptRollout = (worker: boolean, world: boolean, scores: boolean): boolean =>
  (worker === true) && (world === true) && (scores === true);

/** Open Factory Spec 5.3 execution model: runs inline when stageWorker equals scopeWorker, otherwise dispatches as a child_run. */
export const executionModeForStage = (stageWorker: string, scopeWorker: string): StageExecutionMode =>
  stageWorker === scopeWorker ? "inline" : "child_run";

/** Fail-closed dispatch guard: requires retry budget remaining (0 <= retriesUsed < maxRetries), matching head SHA, and gate approval whenever a gate is required. */
export const canDispatchStage = (gateRequired: boolean, gateApproved: boolean, retriesUsed: number, maxRetries: number, headShaMatches: boolean): boolean =>
  (headShaMatches === true) && (retriesUsed >= 0) && (maxRetries > 0) && (retriesUsed < maxRetries) && ((gateRequired === false) || (gateApproved === true));

/** Fail-closed merge/dismissal safety guard: requires explicit human approval, passing clean-context review, and kernel-verified runtime trace conformance. */
export const canMergeOrDismiss = (explicitHumanApproval: boolean, reviewPassed: boolean, traceVerified: boolean): boolean =>
  (explicitHumanApproval === true) && (reviewPassed === true) && (traceVerified === true);

/** Builds a deterministic canonical idempotency key for JournaledDatabase commits. */
export const computeIdempotencyKey = (sourceKind: string, deliveryId: string, stageName: string, attempt: number): string =>
  `${(sourceKind).trim()}${":"}${(deliveryId).trim()}${":"}${(stageName).trim()}${":"}${String(attempt)}`;

/** Fail-closed check for ACP session/prompt responses: returns true iff stopReason is exactly end_turn. */
export const isAcpSuccessStopReason = (stopReason: string): boolean =>
  (stopReason).trim() === "end_turn";

/** Builds canonical CLI arguments for spawning agy acp with --stdio, --sandbox, --dangerously-skip-permissions, and trimmed non-empty --add-dir pairs. */
export const buildAcpSpawnArgs = (addDirs: readonly string[] = []): readonly string[] =>
  (addDirs).reduce(((acc, dir) => {
  const trimmed = (dir).trim();
  if ((trimmed).length > 0) {
    return [...(acc), "--add-dir", trimmed];
  }
  return acc;
}), ["acp", "--stdio", "--sandbox", "--dangerously-skip-permissions"]);

/** Scans options from index idx and returns the first valid string optionId matching targetKind (or any string optionId when targetKind is empty), else null. */
const firstOptionIdAt = (options: readonly AcpPermissionOption[], targetKind: string, __init_idx: number): string | null => {
  let idx = __init_idx;
  while (true) {
    if (idx >= (options).length) {
      return null;
    }
    const o = (options).at(idx);
    const oid = (typeof (o) === "object" && (o) !== null && !Array.isArray(o)) && Object.hasOwn(o, "optionId") ? (o).optionId : null;
    const okind = (typeof (o) === "object" && (o) !== null && !Array.isArray(o)) && Object.hasOwn(o, "kind") ? (o).kind : null;
    if ((typeof (oid) === "string") && ((targetKind === "") || (okind === targetKind))) {
      return oid;
    }
    idx += 1;
  }
};

/** Selects the safest auto-allow optionId for an inbound ACP session/request_permission request (allow_always > allow_once > first valid string optionId > null). */
export const selectAcpPermissionOption = (options: readonly AcpPermissionOption[]): string | null => {
  const allowAlways = firstOptionIdAt(options, "allow_always", 0);
  const allowOnce = firstOptionIdAt(options, "allow_once", 0);
  const fallback = firstOptionIdAt(options, "", 0);
  if (typeof (allowAlways) === "string") {
    return allowAlways;
  }
  if (typeof (allowOnce) === "string") {
    return allowOnce;
  }
  if (typeof (fallback) === "string") {
    return fallback;
  }
  return null;
};

/** Select the configured successor by a normalized outcome. Unsupported outcomes and absent edges have no successor. */
export const resolveNextStage = (routes: StageRoutes, event: string): string => {
  if (event === "success") {
    return (routes).success;
  }
  if (event === "failure") {
    return (routes).failure;
  }
  if (event === "revise") {
    return (routes).revise;
  }
  if (event === "answered") {
    return (routes).answered;
  }
  if (event === "changes_requested") {
    return (routes).changes_requested;
  }
  return "";
};

/** Fail-closed check returning true for empty paths or protected blast-radius surfaces (specs, core/factory non-test source, docs-model, policies, factory config, metrics, workflows, root manifests). */
export const isProtectedPath = (filePath: string): boolean => {
  const p = (filePath).trim();
  return ((p).length === 0) || (p).startsWith("specs/") || ((p).startsWith("packages/core/src/") && !((p).startsWith("packages/core/src/tests/"))) || ((p).startsWith("packages/factory/src/") && !((p).startsWith("packages/factory/src/tests/"))) || (p).startsWith("docs-model/") || (p).startsWith("policy/") || (p).startsWith("factory/") || (p).startsWith("packages/metrics/") || (p).startsWith(".github/") || (p === "package.json") || (p === "bun.lock") || (p === "turbo.json") || (p === "tsconfig.json");
};

/** Scans changedPaths from index idx and returns true iff any entry is a protected path. */
const hasProtectedPathAt = (changedPaths: readonly string[], __init_idx: number): boolean => {
  let idx = __init_idx;
  while (true) {
    if (idx >= (changedPaths).length) {
      return false;
    }
    const item = (changedPaths).at(idx);
    if (!((typeof (item) === "string")) || isProtectedPath(item)) {
      return true;
    }
    idx += 1;
  }
};

/** Fail-closed change risk classifier: returns high for empty diffs, oversized diffs (> maxAutoFiles or maxAutoFiles <= 0), or any diff touching a protected path; otherwise low. */
export const classifyChangeRisk = (changedPaths: readonly string[], maxAutoFiles: number): RiskTier =>
  ((changedPaths).length <= 0) || (maxAutoFiles <= 0) || ((changedPaths).length > maxAutoFiles) || hasProtectedPathAt(changedPaths, 0) ? "high" : "low";

/** Fail-closed autonomy circuit breaker: opens immediately on any revert (>= 1), when consecutiveFailures reaches failureThreshold, or when failureThreshold <= 0. */
export const isCircuitBreakerOpen = (consecutiveFailures: number, consecutiveReverts: number, failureThreshold: number): boolean =>
  (failureThreshold <= 0) || (consecutiveReverts >= 1) || (consecutiveFailures >= failureThreshold);

/** Fail-closed automatic gate approval: permits auto-approval iff riskTier is low and the autonomy circuit breaker is closed. */
export const canAutoApproveGate = (riskTier: RiskTier, circuitBreakerOpen: boolean): boolean =>
  (riskTier === "low") && (circuitBreakerOpen === false);

/** Fail-closed 5-key local merge guard: requires passing review, verified trace, passing verify, passing OFS scorers, closed circuit breaker, and either explicit human approval or low-risk tier. */
export const canAutoMergeBranch = (riskTier: RiskTier, explicitHumanApproval: boolean, reviewPassed: boolean, traceVerified: boolean, localVerificationPassed: boolean, scoresPassed: boolean, circuitBreakerOpen: boolean): boolean =>
  (reviewPassed === true) && (traceVerified === true) && (localVerificationPassed === true) && (scoresPassed === true) && (circuitBreakerOpen === false) && ((explicitHumanApproval === true) || (riskTier === "low"));

/** Fail-closed dispatch guard combining gate/retry/head-SHA checks with optional per-task token budget enforcement (maxTaskTokens <= 0 disables hard cap for shadow calibration). */
export const canDispatchWithBudget = (gateRequired: boolean, gateApproved: boolean, retriesUsed: number, maxRetries: number, headShaMatches: boolean, tokensUsed: number, maxTaskTokens: number): boolean =>
  canDispatchStage(gateRequired, gateApproved, retriesUsed, maxRetries, headShaMatches) && ((maxTaskTokens <= 0) || ((tokensUsed >= 0) && (tokensUsed < maxTaskTokens)));

/** Returns true iff a positive token budget is configured and tokensUsed has reached or exceeded 75% (soft self-pacing threshold). */
export const isTokenBudgetWarning = (tokensUsed: number, maxTaskTokens: number): boolean =>
  (maxTaskTokens > 0) && (tokensUsed >= 0) && ((tokensUsed * 4) >= (maxTaskTokens * 3));

/** Role-scoped ACP permission selector: read-only roles (triage, reviewer) fail closed to reject_once > reject_always > null; write-capable roles delegate to selectAcpPermissionOption. */
export const selectAcpPermissionOptionForRole = (options: readonly AcpPermissionOption[], readOnly: boolean): string | null => {
  if (readOnly === true) {
    const rejectOnce = firstOptionIdAt(options, "reject_once", 0);
    const rejectAlways = firstOptionIdAt(options, "reject_always", 0);
    if (typeof (rejectOnce) === "string") {
      return rejectOnce;
    }
    if (typeof (rejectAlways) === "string") {
      return rejectAlways;
    }
    return null;
  }
  return selectAcpPermissionOption(options);
};

/** Fail-closed clean-context review verdict parser: returns approved iff stageOk is true, VERDICT: APPROVED appears, and VERDICT: CHANGES_REQUESTED does not appear; otherwise changes_requested. */
export const parseFailClosedReviewVerdict = (stageOk: boolean, output: string): ReviewVerdict => {
  const upper = (output).toUpperCase();
  if ((stageOk === true) && (upper).includes("VERDICT: APPROVED") && !((upper).includes("VERDICT: CHANGES_REQUESTED"))) {
    return "approved";
  }
  return "changes_requested";
};

/** Fail-closed freshness check: returns true iff verifiedTreeSha is non-empty and matches currentTreeSha after trimming. */
export const isTreeShaVerificationFresh = (verifiedTreeSha: string, currentTreeSha: string): boolean => {
  const v = (verifiedTreeSha).trim();
  const c = (currentTreeSha).trim();
  return ((v).length > 0) && (v === c);
};

/** Returns true iff rolloutCount > 0 and every rollout passed (passCount === rolloutCount). */
export const computePassPowK = (passCount: number, rolloutCount: number): boolean =>
  (rolloutCount > 0) && (passCount === rolloutCount);
