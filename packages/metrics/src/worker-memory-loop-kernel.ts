// Generated from specs/metrics/worker-memory-loop-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified autonomous memory storage, proposal reconciliation, noisy guardrail auto-decay, and prompt guardrail-budget kernel closing Lion's live worker trace-to-memory loop without manual human approval.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldAutoPromoteWorkerGuardrail never auto-promotes untrusted runs or clean zero-friction runs (proved: true, proof/valid?: true)
 * - [prove] shouldStageWorkerProcedureProposal never stages proposals from failed, zero-file, or bounced runs (proved: true, proof/valid?: true)
 * - [prove] shouldAutoStoreWorkerProcedure never auto-stores untrusted, failed, empty-diff, or bounced runs (proved: true, proof/valid?: true)
 * - [prove] shouldAutoStoreContrastiveProcedure never auto-stores untrusted, failed, empty-diff, or zero-bounce runs (proved: true, proof/valid?: true)
 * - [prove] clampPromptMemoryLimit always stays within [1, 8] and is idempotent (proved: true, proof/valid?: true)
 * - [prove] shouldStageMetaOptimizeProposal never stages unapproved, non-positive-delta, empty-id, or untrusted candidates (proved: true, proof/valid?: true)
 * - [prove] classifyPendingMemoryProposalAction auto-approves uncontaminated host-verified proposals, always rejects contaminated ones, and never auto-approves untrusted non-auto-apply proposals (proved: true, proof/valid?: true)
 * - [prove] shouldAutoDemoteNoisyGuardrail never auto-demotes already-demoted or under-sampled guardrails and always fires when applied >= 3 and bounces > passes (proved: true, proof/valid?: true)
 */

/** Fail-closed auto-promotion guard: only host-attested runs exhibiting a failure (!ok), bounce friction (afi > 0), or missing deliverables (> 0) may auto-promote a failure_guardrail. */
export const shouldAutoPromoteWorkerGuardrail = (ok: boolean, afi: number, missingDeliverablesCount: number, isHostAttested: boolean): boolean =>
  isHostAttested && (!(ok) || (afi > 0) || (missingDeliverablesCount > 0));

/** Shape eligibility predicate for clean zero-bounce successful runs (ok && changedFilesCount > 0 && afi === 0); composed with isHostAttested in shouldAutoStoreWorkerProcedure for automatic memory storage. */
export const shouldStageWorkerProcedureProposal = (ok: boolean, changedFilesCount: number, afi: number): boolean =>
  ok && (changedFilesCount > 0) && (afi === 0);

/** Fail-closed autonomous storage guard: host-attested clean zero-bounce runs (isHostAttested && ok && changedFilesCount > 0 && afi === 0) store procedural_memory directly as host_attested + l0_entry with zero human approval. */
export const shouldAutoStoreWorkerProcedure = (ok: boolean, changedFilesCount: number, afi: number, isHostAttested: boolean): boolean =>
  isHostAttested && shouldStageWorkerProcedureProposal(ok, changedFilesCount, afi);

/** Fail-closed autonomous contrastive-repair storage guard: host-attested runs that bounced (>= 1) and subsequently passed with verified changes store procedural_memory directly as host_attested + l0_entry with zero human approval. */
export const shouldAutoStoreContrastiveProcedure = (bounceCount: number, ok: boolean, changedFilesCount: number, isHostAttested: boolean): boolean =>
  isHostAttested && (bounceCount >= 1) && ok && (changedFilesCount > 0);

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

/** Fail-closed autonomous promotion bridge: only host-attested held-out-verified metaOptimize/jaz-eval winners (promotionAllowed && deltaPassRateBps > 0 && hasCandidateId && isHostAttested) auto-store as active host_attested procedural_memory without manual human review. */
export const shouldStageMetaOptimizeProposal = (promotionAllowed: boolean, deltaPassRateBps: number, hasCandidateId: boolean, isHostAttested: boolean): boolean =>
  promotionAllowed && (deltaPassRateBps > 0) && hasCandidateId && isHostAttested;

/** Deterministic autonomous reconciliation classifier for pending curation_proposal rows: contaminated traces always auto_reject, uncontaminated host-verified or allowAutoApply proposals auto_approve into active memory, and untrusted external non-auto-apply proposals stay keep_quarantined (MINJA defense). */
export const classifyPendingMemoryProposalAction = (isPending: boolean, isContaminated: boolean, isHostVerifiedOrigin: boolean, allowAutoApply: boolean): "auto_approve" | "auto_reject" | "keep_quarantined" | "noop" => {
  if (!(isPending)) {
    return "noop";
  }
  if (isContaminated) {
    return "auto_reject";
  }
  if (isHostVerifiedOrigin || allowAutoApply) {
    return "auto_approve";
  }
  return "keep_quarantined";
};

/** Self-healing memory decay guard: automatically demotes an active (not already demoted) guardrail/strategy once >= 3 observed applications show bounces > passes or < 40% pass rate. */
export const shouldAutoDemoteNoisyGuardrail = (appliedCount: number, passAfterInject: number, bounceAfterInject: number, alreadyDemoted: boolean): boolean =>
  !(alreadyDemoted) && (appliedCount >= 3) && ((bounceAfterInject > passAfterInject) || ((passAfterInject * 10) < (appliedCount * 4)));
