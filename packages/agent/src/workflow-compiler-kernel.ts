// Generated from specs/agent/workflow-compiler-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified Stage-2 typed workflow compiler and engine-owned dispatcher predicates enforcing recurrence break-even amortization R >= C / (a - r), minimum diverse verified trace count k >= 3, strict prohibition of GENERATE control-flow routing, engine-owned dispatch gating, and schema/binding fallback safety.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] meetsWorkflowRecurrenceBreakeven fails closed whenever expectedRuns <= 0, compileCost < 0, workflowCost < 0, workflow does not reduce cost, or R * (a - r) < C (proved: true, proof/valid?: true)
 * - [prove] hasEnoughDiverseTraces always rejects fewer than 3 distinct verified traces or counts below minTraces (proved: true, proof/valid?: true)
 * - [prove] isValidWorkflowNodeRouting strictly forbids GENERATE nodes (rank 2) from choosing control-flow routes and rejects out-of-range node ranks (proved: true, proof/valid?: true)
 * - [prove] shouldDispatchCompiledWorkflow fails closed (forces fallback) whenever any required dispatch guard is false (proved: true, proof/valid?: true)
 * - [prove] workflowOutputPassesFallbackGuard rejects any binding drift or schema mismatch (proved: true, proof/valid?: true)
 * - [prove] workflowHeldOutGateAllows fails closed when held-out suite has totalCases <= 0, out-of-range passedCases, or pass rate below threshold (proved: true, proof/valid?: true)
 * - [prove] shadowDecisionRouteIsLocal is true exclusively when graduated without abstention or demotion (proved: true, proof/valid?: true)
 */

/** Recurrence break-even gate: returns true iff expectedRuns > 0, compileCostMicroUsd >= 0, workflowRunCostMicroUsd >= 0, agentRunCostMicroUsd > workflowRunCostMicroUsd, and expectedRuns * (agentRunCostMicroUsd - workflowRunCostMicroUsd) >= compileCostMicroUsd. */
export const meetsWorkflowRecurrenceBreakeven = (expectedRuns: number, compileCostMicroUsd: number, agentRunCostMicroUsd: number, workflowRunCostMicroUsd: number): boolean =>
  (expectedRuns > 0) && (compileCostMicroUsd >= 0) && (workflowRunCostMicroUsd >= 0) && (agentRunCostMicroUsd > workflowRunCostMicroUsd) && ((expectedRuns * (agentRunCostMicroUsd - workflowRunCostMicroUsd)) >= compileCostMicroUsd);

/** Diverse verified trace gate: requires at least 3 distinct verified traces AND at least minTraces before compiling a workflow. */
export const hasEnoughDiverseTraces = (distinctVerifiedTraceCount: number, minTraces: number): boolean =>
  (distinctVerifiedTraceCount >= 3) && (distinctVerifiedTraceCount >= minTraces);

/** Workflow node routing invariant: nodeKindRank 0=EXECUTE, 1=DECIDE, 2=GENERATE; rejects out-of-range kinds and strictly forbids GENERATE nodes (rank 2) from emitting control-flow routes. */
export const isValidWorkflowNodeRouting = (nodeKindRank: number, emitsControlFlowRoute: boolean): boolean =>
  (nodeKindRank >= 0) && (nodeKindRank <= 2) && !(((nodeKindRank === 2) && emitsControlFlowRoute));

/** Engine-owned dispatch gate: dispatches a compiled workflow iff it is active, matches the requested task family, passes live binding checks, and has a valid non-routing DAG. */
export const shouldDispatchCompiledWorkflow = (workflowActive: boolean, familyMatches: boolean, bindingCheckPassed: boolean, graphValid: boolean): boolean =>
  workflowActive && familyMatches && bindingCheckPassed && graphValid;

/** Post-execution fallback guard: accepts a compiled workflow result iff all tool bindings stayed intact and output passed schema/fits? validation; otherwise forces fallback to @lionlang/agent. */
export const workflowOutputPassesFallbackGuard = (bindingsIntact: boolean, outputFitsSchema: boolean): boolean =>
  bindingsIntact && outputFitsSchema;

/** Held-out CoW validation gate: returns true iff no held-out suite is configured (!hasHeldOut) OR totalCases > 0, 0 <= passedCases <= totalCases, 0 <= minPassRatePermille <= 1000, and passedCases * 1000 >= totalCases * minPassRatePermille. */
export const workflowHeldOutGateAllows = (hasHeldOut: boolean, passedCases: number, totalCases: number, minPassRatePermille: number): boolean =>
  !(hasHeldOut) || ((totalCases > 0) && (passedCases >= 0) && (passedCases <= totalCases) && (minPassRatePermille >= 0) && (minPassRatePermille <= 1000) && ((passedCases * 1000) >= (totalCases * minPassRatePermille)));

/** Returns true iff a ShadowSystemOneProxy DECIDE step ran purely locally (graduated, did not abstain, and did not trigger drift demotion). */
export const shadowDecisionRouteIsLocal = (isGraduated: boolean, isAbstained: boolean, isDemoted: boolean): boolean =>
  isGraduated && !(isAbstained) && !(isDemoted);
