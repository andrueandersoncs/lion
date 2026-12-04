// Generated from specs/agent/governance-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified per-workload daily micro-USD spend cap enforcement and human-gated proposal queue authority/re-proposal kernel for @lionlang/agent.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] workloadWithinDailyCap fails closed whenever spend would exceed dailyCapMicroUsd or cap is non-positive (proved: true, proof/valid?: true)
 * - [prove] dailyRemainingMicroUsd is always non-negative (proved: true, proof/valid?: true)
 * - [prove] proposalCanAutoApply is always false when authority defaults false and no human approval exists (proved: true, proof/valid?: true)
 * - [prove] proposalCanRequeueAfterRejection blocks stale or equal-tx evidence after human rejection (proved: true, proof/valid?: true)
 */

/** Returns true iff dailyCapMicroUsd is positive, requestedMicroUsd is non-negative, and spentMicroUsd + requestedMicroUsd does not exceed dailyCapMicroUsd. */
export const workloadWithinDailyCap = (spentMicroUsd: number, requestedMicroUsd: number, dailyCapMicroUsd: number): boolean =>
  (dailyCapMicroUsd > 0) && (spentMicroUsd >= 0) && (requestedMicroUsd >= 0) && ((spentMicroUsd + requestedMicroUsd) <= dailyCapMicroUsd);

/** Returns remaining non-negative micro-USD daily budget for a workload. */
export const dailyRemainingMicroUsd = (spentMicroUsd: number, dailyCapMicroUsd: number): number => {
  const safeSpent = spentMicroUsd < 0 ? 0 : spentMicroUsd;
  const rem = dailyCapMicroUsd - safeSpent;
  if (rem < 0) {
    return 0;
  }
  return rem;
};

/** Returns true iff auto-apply authority was explicitly granted or a human explicitly approved the proposal. */
export const proposalCanAutoApply = (allowAutoApply: boolean, explicitApproval: boolean): boolean =>
  allowAutoApply || explicitApproval;

/** Returns true iff strictly newer evidence (newEvidenceTx > rejectedAtTx) has arrived since a human rejected a proposal. */
export const proposalCanRequeueAfterRejection = (rejectedAtTx: number, newEvidenceTx: number): boolean =>
  newEvidenceTx > rejectedAtTx;
