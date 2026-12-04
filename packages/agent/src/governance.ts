// Generated from specs/agent/governance.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Per-workload daily USD spend cap accounting and human-gated curation proposal queue (defaulting authority to false and preserving human rejections until new evidence arrives) for @lionlang/agent.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { dailyRemainingMicroUsd, proposalCanAutoApply, proposalCanRequeueAfterRejection, workloadWithinDailyCap } from "./governance-kernel.ts";

export interface WorkloadDailyCapsUsd {
  readonly compilation?: number;
  readonly evaluation?: number;
  readonly extraction?: number;
}

export interface WorkloadBudgetStatus {
  readonly allowed: boolean;
  readonly dailyUsdCap: number;
  readonly dayKey: string;
  readonly remainingUsd: number;
  readonly requestedUsd: number;
  readonly spentUsd: number;
  readonly workload: WorkloadKind;
}

export interface CurationProposal {
  readonly allowAutoApply: boolean;
  readonly decidedAtTx?: number;
  readonly decisionNote?: string;
  readonly evidenceTx: number;
  readonly id: string;
  readonly kind: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly proposalKey: string;
  readonly status: ProposalStatus;
}

export interface ProposalEnqueueDecision {
  readonly allowed: boolean;
  readonly autoApply: boolean;
  readonly reason?: string;
  readonly status: ProposalStatus | "blocked";
}

export type WorkloadKind = "compilation" | "evaluation" | "extraction";

export type ProposalStatus = "approved" | "pending" | "rejected";

export const DEFAULT_WORKLOAD_DAILY_CAPS_USD: Readonly<Record<WorkloadKind, number>> = {"compilation":2,"evaluation":3,"extraction":5};

export const WORKLOAD_KINDS: readonly WorkloadKind[] = ["extraction","compilation","evaluation"];

export const GOVERNANCE_RELATIONS_PROGRAM: readonly unknown[] = ["begin",["relation","workload_budget_cap",["workload","daily_cap_micro_usd"],{"key":["workload"]}],["relation","workload_spend",["id","workload","day_key","cost_micro_usd","note"],{"key":["id"]}],["relation","curation_proposal",["id","proposal_key","kind","payload","evidence_tx","status","allow_auto_apply"],{"key":["id"]}],["relation","proposal_rejection",["proposal_key","rejected_at_tx","reason"],{"key":["proposal_key"]}]];

/** Converts a USD amount to exact integer micro-USD (1 USD = 1_000_000 micro-USD). */
export const usdToMicroUsd = (usd: number): number =>
  !(Number.isFinite(usd)) ? 0 : Math.round((usd * 1_000_000));

/** Converts integer micro-USD back to USD. */
export const microUsdToUsd = (microUsd: number): number =>
  microUsd / 1_000_000;

/** Resolves the configured daily USD spend cap for a workload, defaulting to DEFAULT_WORKLOAD_DAILY_CAPS_USD. */
export const resolveWorkloadDailyCapUsd = (workload: WorkloadKind, caps?: WorkloadDailyCapsUsd): number => {
  const configured = caps === undefined ? undefined : caps[workload];
  if (typeof (configured) === "number" && Number.isFinite(configured)) {
    return configured;
  }
  return DEFAULT_WORKLOAD_DAILY_CAPS_USD[workload];
};

/** Evaluates whether a requested USD spend fits within a workload's verified daily micro-USD cap. */
export const evaluateWorkloadBudget = (workload: WorkloadKind, dayKey: string, spentMicroUsd: number, requestedUsd: number, caps?: WorkloadDailyCapsUsd): WorkloadBudgetStatus => {
  const capUsd = resolveWorkloadDailyCapUsd(workload, caps);
  const capMicro = usdToMicroUsd(capUsd);
  const reqMicro = usdToMicroUsd(requestedUsd);
  const allowed = workloadWithinDailyCap(spentMicroUsd, reqMicro, capMicro);
  const remMicro = dailyRemainingMicroUsd(spentMicroUsd, capMicro);
  return { allowed, "dailyUsdCap": capUsd, dayKey, "remainingUsd": microUsdToUsd(remMicro), requestedUsd, "spentUsd": microUsdToUsd(spentMicroUsd), workload };
};

/** Evaluates whether a candidate curation proposal may be enqueued or auto-applied, enforcing default authority=false and blocking re-proposal after human rejection until newer evidence arrives. */
export const evaluateProposalEnqueue = (rejectedAtTx: number | undefined, evidenceTx: number, allowAutoApply = false): ProposalEnqueueDecision => {
  if ((rejectedAtTx !== undefined) && !(proposalCanRequeueAfterRejection(rejectedAtTx, evidenceTx))) {
    return { "allowed": false, "autoApply": false, "reason": "rejected_awaiting_new_evidence", "status": "blocked" };
  }
  const autoApply = proposalCanAutoApply(allowAutoApply, false);
  return { "allowed": true, autoApply, "status": (autoApply ? "approved" : "pending") };
};

/** Builds a Lion journal commit program recording a workload spend fact in exact micro-USD. */
export const buildRecordWorkloadSpendProgram = (id: string, workload: WorkloadKind, dayKey: string, costMicroUsd: number, note: string): readonly unknown[] =>
  ["fact", ["workload_spend", ["quote", id], ["quote", workload], ["quote", dayKey], costMicroUsd, ["quote", note]]];

/** Builds a Lion journal commit program persisting a curation proposal row. */
export const buildEnqueueProposalProgram = (proposal: CurationProposal): readonly unknown[] =>
  ["fact", ["curation_proposal", ["quote", proposal.id], ["quote", proposal.proposalKey], ["quote", proposal.kind], ["quote", proposal.payload], proposal.evidenceTx, ["quote", proposal.status], proposal.allowAutoApply]];

/** Builds a Lion journal commit program recording a human approval or rejection (persisting proposal_rejection when rejected). */
export const buildDecideProposalProgram = (proposal: CurationProposal, decision: "approved" | "rejected", decidedAtTx: number, reason: string): readonly unknown[] => {
  const updated = ["fact", ["curation_proposal", ["quote", proposal.id], ["quote", proposal.proposalKey], ["quote", proposal.kind], ["quote", proposal.payload], proposal.evidenceTx, ["quote", decision], proposal.allowAutoApply]];
  if (decision === "approved") {
    return updated;
  }
  return ["begin", updated, ["fact", ["proposal_rejection", ["quote", proposal.proposalKey], decidedAtTx, ["quote", reason]]]];
};
