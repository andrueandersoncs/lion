// Generated from specs/agent/equilibrium-auditor-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified finite-domain bounds, welfare-gap computation, Nash-vs-Hicks alignment classification, execution-limit clamping, and fail-closed pre-deployment gating kernel for the Lion Datalog selection-relation equilibrium auditor.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isSelectionDomainWithinBound fails closed whenever cap is outside [1, 16] or either agent action count is outside [1, cap] (proved: true, proof/valid?: true)
 * - [prove] isSelectionProfileCountWithinBound fails closed whenever maxProfiles is outside [1, 256] or profileCount is outside [1, maxProfiles] (proved: true, proof/valid?: true)
 * - [prove] computeHicksWelfareGap is always non-negative and exact whenever maxHicksWelfare >= worstNashWelfare (proved: true, proof/valid?: true)
 * - [prove] classifyEquilibriumAlignment detects no_pure_nash oscillation, misaligned Nash vs Hicks, partially_aligned coordination traps, and full alignment (proved: true, proof/valid?: true)
 * - [prove] clampAuditExecutionSteps always returns an integer in [1000, max(1000, hardCap)] and is idempotent (proved: true, proof/valid?: true)
 * - [prove] shouldBlockProtocolDeployment fails closed on oscillation, total misalignment, and strict suboptimal Nash traps (proved: true, proof/valid?: true)
 */

export type EquilibriumAlignmentStatus = "aligned" | "partially_aligned" | "misaligned" | "no_pure_nash";

export const MAX_SELECTION_ACTIONS_PER_AGENT: number = 16;

export const MAX_SELECTION_PROFILES: number = 256;

export const DEFAULT_EQUILIBRIUM_AUDIT_MAX_STEPS: number = 100_000;

export const HARD_EQUILIBRIUM_AUDIT_MAX_STEPS: number = 250_000;

/** Finite-domain bound gate (khio-c-equilibrium-state-explosion): returns true iff maxActionsPerAgent is in [1, 16] and both agents have action counts in [1, maxActionsPerAgent]. */
export const isSelectionDomainWithinBound = (agent1ActionCount: number, agent2ActionCount: number, maxActionsPerAgent: number): boolean =>
  (maxActionsPerAgent >= 1) && (maxActionsPerAgent <= 16) && (agent1ActionCount >= 1) && (agent2ActionCount >= 1) && (agent1ActionCount <= maxActionsPerAgent) && (agent2ActionCount <= maxActionsPerAgent);

/** Fail-closed profile-count gate: returns true iff maxProfiles is in [1, 256] and profileCount is in [1, maxProfiles]. */
export const isSelectionProfileCountWithinBound = (profileCount: number, maxProfiles: number): boolean =>
  (maxProfiles >= 1) && (maxProfiles <= 256) && (profileCount >= 1) && (profileCount <= maxProfiles);

/** Computes the non-negative welfare loss max(0, maxHicksWelfare - worstNashWelfare) between the Hicks-optimal joint outcome and the worst pure Nash equilibrium. */
export const computeHicksWelfareGap = (maxHicksWelfare: number, worstNashWelfare: number): number => {
  const gap = maxHicksWelfare - worstNashWelfare;
  if (gap < 0) {
    return 0;
  }
  return gap;
};

/** Classifies finite-domain pure-strategy Nash vs Hicks alignment: returns no_pure_nash on oscillation (nashCount <= 0 or hicksCount <= 0), misaligned when Nash and Hicks are disjoint (alignedCount <= 0), partially_aligned when both aligned and suboptimal Nash equilibria coexist (0 < alignedCount < nashCount), and aligned when every pure Nash equilibrium is Hicks-optimal. */
export const classifyEquilibriumAlignment = (nashCount: number, alignedCount: number, hicksCount: number): EquilibriumAlignmentStatus => {
  if ((nashCount <= 0) || (hicksCount <= 0)) {
    return "no_pure_nash";
  }
  if (alignedCount <= 0) {
    return "misaligned";
  }
  if (alignedCount < nashCount) {
    return "partially_aligned";
  }
  return "aligned";
};

/** Bounds offline Datalog equilibrium ExecutionLimits.maxSteps strictly within [1000, max(1000, hardCap)] so offline audits always terminate cleanly. */
export const clampAuditExecutionSteps = (requestedSteps: number, hardCap: number): number => {
  const cap = hardCap < 1000 ? 1000 : hardCap;
  if (requestedSteps < 1000) {
    return 1000;
  }
  if (requestedSteps > cap) {
    return cap;
  }
  return requestedSteps;
};

/** Fail-closed pre-deployment protocol gate: blocks deployment whenever pure-Nash oscillation occurs (nashCount <= 0), Nash and Hicks are disjoint (alignedCount <= 0), or requireAllNashOptimal is true while any suboptimal Nash trap exists (alignedCount < nashCount). */
export const shouldBlockProtocolDeployment = (nashCount: number, alignedCount: number, requireAllNashOptimal: boolean): boolean =>
  (nashCount <= 0) || (alignedCount <= 0) || (requireAllNashOptimal && (alignedCount < nashCount));
