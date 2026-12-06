// Generated from specs/metrics/worker-memory-loop-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified auto-distillation promotion, proposal-staging, and prompt guardrail-budget kernel closing Lion's live worker trace-to-memory loop.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldAutoPromoteWorkerGuardrail never auto-promotes untrusted runs or clean zero-friction runs (proved: true, proof/valid?: true)
 * - [prove] shouldStageWorkerProcedureProposal never stages proposals from failed, zero-file, or bounced runs (proved: true, proof/valid?: true)
 * - [prove] clampPromptMemoryLimit always stays within [1, 8] and is idempotent (proved: true, proof/valid?: true)
 * - [prove] shouldStageMetaOptimizeProposal never stages unapproved, non-positive-delta, empty-id, or untrusted candidates (proved: true, proof/valid?: true)
 */

/** Fail-closed auto-promotion guard: only host-attested runs exhibiting a failure (!ok), bounce friction (afi > 0), or missing deliverables (> 0) may auto-promote a failure_guardrail. */
export const shouldAutoPromoteWorkerGuardrail = (ok: boolean, afi: number, missingDeliverablesCount: number, isHostAttested: boolean): boolean =>
  isHostAttested && (!(ok) || (afi > 0) || (missingDeliverablesCount > 0));

/** Only clean, zero-bounce successful runs (ok && afi === 0 && changedFilesCount > 0) may stage a candidate procedural_memory curation_proposal (allowAutoApply = false). */
export const shouldStageWorkerProcedureProposal = (ok: boolean, changedFilesCount: number, afi: number): boolean =>
  ok && (changedFilesCount > 0) && (afi === 0);

/** Clamps injected preflight/worker trace-memory guardrail count into [1, 8], defaulting non-positive inputs to 4 for prompt-cache stability. */
export const clampPromptMemoryLimit = (requested: number): number => {
  if (requested <= 0) {
    return 4;
  }
  if (requested > 8) {
    return 8;
  }
  return requested;
};

/** Fail-closed promotion bridge: only held-out-verified metaOptimize winners (promotionAllowed && deltaPassRateBps > 0 && hasCandidateId && isHostAttested) may stage a pending human-approved Mission Control curation_proposal. */
export const shouldStageMetaOptimizeProposal = (promotionAllowed: boolean, deltaPassRateBps: number, hasCandidateId: boolean, isHostAttested: boolean): boolean =>
  promotionAllowed && (deltaPassRateBps > 0) && hasCandidateId && isHostAttested;
