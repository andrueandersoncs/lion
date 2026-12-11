// Generated from specs/factory/runtime-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure runtime kernel for OFS 5.3 inline-vs-child stage dispatch, fail-closed gate/retry/head-SHA dispatch authorization, merge safety guards, harness routing, and deterministic journal idempotency keys.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] canDispatchStage never permits unapproved required gates, stale head SHAs, or exhausted retry budgets (proved: true, proof/valid?: true)
 * - [prove] canMergeOrDismiss holds iff explicit human approval, passing review, and verified trace all hold (proved: true, proof/valid?: true)
 * - [prove] executionModeForStage, selectWorkerHarness, and computeIdempotencyKey satisfy exact behavioral contracts (proved: true, proof/valid?: true)
 * - [prove] resolveNextStage and isAgySuccessStatus enforce OFS loops, short-circuits, and fail-closed agy status checks (proved: true, proof/valid?: true)
 */

export type StageExecutionMode = "inline" | "child_run";

export type WorkerHarnessKind = "agy" | "claude-code" | "codex" | "shell" | "mock";

export type ReviewVerdict = "approved" | "changes_requested";

/** Open Factory Spec 5.3 execution model: runs inline when stageWorker equals scopeWorker, otherwise dispatches as a child_run. */
export const executionModeForStage = (stageWorker: string, scopeWorker: string): StageExecutionMode =>
  stageWorker === scopeWorker ? "inline" : "child_run";

/** Fail-closed dispatch guard: requires retry budget remaining (0 <= retriesUsed < maxRetries), matching head SHA, and gate approval whenever a gate is required. */
export const canDispatchStage = (gateRequired: boolean, gateApproved: boolean, retriesUsed: number, maxRetries: number, headShaMatches: boolean): boolean =>
  (headShaMatches === true) && (retriesUsed >= 0) && (maxRetries > 0) && (retriesUsed < maxRetries) && ((gateRequired === false) || (gateApproved === true));

/** Fail-closed merge/dismissal safety guard: requires explicit human approval, passing clean-context review, and kernel-verified runtime trace conformance. */
export const canMergeOrDismiss = (explicitHumanApproval: boolean, reviewPassed: boolean, traceVerified: boolean): boolean =>
  (explicitHumanApproval === true) && (reviewPassed === true) && (traceVerified === true);

/** Selects a supported local harness adapter with explicit override taking precedence over factory default and safe fallback to mock. */
export const selectWorkerHarness = (explicitHarness: string, defaultHarness: string): WorkerHarnessKind => {
  const chosen = ((explicitHarness).trim()).length > 0 ? (explicitHarness).trim() : (defaultHarness).trim();
  if (chosen === "agy") {
    return "agy";
  }
  if (chosen === "antigravity") {
    return "agy";
  }
  if (chosen === "claude-code") {
    return "claude-code";
  }
  if (chosen === "codex") {
    return "codex";
  }
  if (chosen === "shell") {
    return "shell";
  }
  return "mock";
};

/** Builds a deterministic canonical idempotency key for JournaledDatabase commits. */
export const computeIdempotencyKey = (sourceKind: string, deliveryId: string, stageName: string, attempt: number): string =>
  `${(sourceKind).trim()}${":"}${(deliveryId).trim()}${":"}${(stageName).trim()}${":"}${String(attempt)}`;

/** Fail-closed check for agy stream-json result envelopes: returns true iff status is exactly SUCCESS. */
export const isAgySuccessStatus = (status: string): boolean =>
  (status).trim() === "SUCCESS";

/** Pure OFS blueprint stage transition router covering review rejection loops, verify failure loops, spec revision loops, triage short-circuit to end, and normal progression. */
export const resolveNextStage = (currentStage: string, defaultNextStage: string, stageOk: boolean, reviewVerdict: string, gateDecision: string, requestedNextStage: string): string => {
  if ((currentStage === "spec") && (gateDecision === "revise")) {
    return "spec";
  }
  if ((currentStage === "review") && (reviewVerdict === "changes_requested")) {
    return "implement";
  }
  if ((currentStage === "verify") && (stageOk === false)) {
    return "implement";
  }
  if ((currentStage === "triage") && (requestedNextStage === "end")) {
    return "end";
  }
  if (stageOk === true) {
    return defaultNextStage;
  }
  return currentStage;
};
