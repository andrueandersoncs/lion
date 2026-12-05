// Generated from specs/metrics/gepa-procedure.lion.json by `bun run extract`. Do not edit by hand.
/**
 * GEPA-style reflective Pareto hill-climbing loop for Lion agent operating procedures, wired to harness-stats.ts, failure-analysis.ts, and pinned improvement-judge non-regression checks.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] dominatesObjective is strictly irreflexive for every objective vector (proved: true, proof/valid?: true)
 * - [prove] dominatesObjective is strictly asymmetric (proved: true, proof/valid?: true)
 * - [prove] pinnedJudgeAllowsPromotion always rejects unpinned judge, judge-surface edits, or score regressions (proved: true, proof/valid?: true)
 */

import type { FailureAnalysisReport } from "./failure-analysis.ts";
import type { Lion } from "./lion.ts";
import { auditProcedureFailures, compareProcedureRuns, type ProcedureComparisonReport, type ProcedureEvalSummary, type ProcedureTrace, summarizeProcedureSuite } from "./proc-eval.ts";
import type { YardstickTargetSpec } from "./yardstick-codiscovery.ts";
import { DEFAULT_WARMUP_BYPASS_EQUIVALENTS, shouldBypassYardstickWarmup } from "./yardstick-fidelity-kernel.ts";

export interface GepaYardstickConfig {
  readonly budgetTrueEvalEquivalents?: number | undefined;
  readonly minScore: number;
  readonly scoreCandidate: (candidate: ProcedureCandidate, targetCategory: string) => number;
  readonly spec: YardstickTargetSpec;
  readonly targetCategory: string;
}

export interface GepaYardstickScreenResult {
  readonly bypassed: boolean;
  readonly prunedIds: readonly string[];
  readonly survivors: readonly ProcedureCandidate[];
  readonly targetCategory: string;
}

export interface ProcedureObjectiveVector {
  readonly afi: number;
  readonly hfi: number;
  readonly normalizedTurns: number;
  readonly parallelConflictRate: number;
  readonly passRate: number;
  readonly queryBeforeActRate: number;
}

export interface PinnedJudgeVerification {
  readonly baselineScore: number;
  readonly candidateScore: number;
  readonly judgeBinaryPinned: boolean;
  readonly modifiedJudgeSurface: boolean;
}

export interface ProcedureCandidate {
  readonly description: string;
  readonly id: string;
  readonly parentId?: string;
  readonly pinnedJudge: PinnedJudgeVerification;
  readonly summary?: ProcedureEvalSummary;
  readonly traces: readonly ProcedureTrace[];
}

export interface ProcedureMutationProposal {
  readonly category: string;
  readonly count: number;
  readonly recommendation: string;
}

export interface GepaPromotionVerdict {
  readonly accepted: boolean;
  readonly candidateId: string;
  readonly comparison: ProcedureComparisonReport;
  readonly failureReport: FailureAnalysisReport;
  readonly objective: ProcedureObjectiveVector;
  readonly reasons: readonly string[];
}

export interface GepaStepResult {
  readonly accepted: readonly ProcedureCandidate[];
  readonly frontier: readonly ProcedureCandidate[];
  readonly proposals: readonly ProcedureMutationProposal[];
  readonly rejected: readonly GepaPromotionVerdict[];
  readonly verdicts: readonly GepaPromotionVerdict[];
}

/** Pareto dominance over 6 maximization objectives: (passRate, -normalizedTurns, -afi, -hfi, queryBeforeActRate, -parallelConflictRate). */
export const dominatesObjective = (aPass: number, aNegTurns: number, aNegAfi: number, aNegHfi: number, aQba: number, aNegConflict: number, bPass: number, bNegTurns: number, bNegAfi: number, bNegHfi: number, bQba: number, bNegConflict: number): boolean =>
  (aPass >= bPass) && (aNegTurns >= bNegTurns) && (aNegAfi >= bNegAfi) && (aNegHfi >= bNegHfi) && (aQba >= bQba) && (aNegConflict >= bNegConflict) && ((aPass > bPass) || (aNegTurns > bNegTurns) || (aNegAfi > bNegAfi) || (aNegHfi > bNegHfi) || (aQba > bQba) || (aNegConflict > bNegConflict));

/** Enforces strict improvement/ judge isolation: the judge must stay pinned, its surface untouched, and candidateScore >= baselineScore. */
export const pinnedJudgeAllowsPromotion = (judgeBinaryPinned: boolean, modifiedJudgeSurface: boolean, candidateScore: number, baselineScore: number): boolean =>
  judgeBinaryPinned && !(modifiedJudgeSurface) && (candidateScore >= baselineScore);

/** Extracts the 6-dimensional GEPA objective vector from a ProcedureEvalSummary. */
export const objectiveFromSummary = (summary: ProcedureEvalSummary): ProcedureObjectiveVector => {
  return { "afi": summary.meanAfi, "hfi": summary.meanHfi, "normalizedTurns": summary.meanNormalizedTurns, "parallelConflictRate": summary.parallelConflictRate, "passRate": summary.passRate, "queryBeforeActRate": summary.queryBeforeActRate };
};

/** Returns true iff objective vector a strictly Pareto-dominates objective vector b. */
export const dominatesVector = (a: ProcedureObjectiveVector, b: ProcedureObjectiveVector): boolean =>
  dominatesObjective(a.passRate, (0 - a.normalizedTurns), (0 - a.afi), (0 - a.hfi), a.queryBeforeActRate, (0 - a.parallelConflictRate), b.passRate, (0 - b.normalizedTurns), (0 - b.afi), (0 - b.hfi), b.queryBeforeActRate, (0 - b.parallelConflictRate));

/** Computes the exact non-dominated Pareto frontier over ProcedureCandidates, sorted by id. */
export const selectParetoFrontier = (candidates: readonly ProcedureCandidate[]): readonly ProcedureCandidate[] => {
  const scored = candidates.map(((c) => ({ "candidate": c, "obj": objectiveFromSummary((c.summary ?? summarizeProcedureSuite(c.traces, c.id))) })));
  const frontier: ProcedureCandidate[] = [];
  for (const entry of scored) {
    let dominated = false;
    for (const other of scored) {
      if ((other.candidate.id !== entry.candidate.id) && dominatesVector(other.obj, entry.obj)) {
        {
          dominated = true;
          break;
        }
      }
    }
    if (!(dominated)) {
      frontier.push(entry.candidate);
    }
  }
  frontier.sort(((a, b) => a.id.localeCompare(b.id)));
  return frontier;
};

/** Reflectively clusters failure attributions and high-friction trace dimensions into concrete procedure improvement proposals. */
export const proposeProcedureMutations = (traces: readonly ProcedureTrace[], failureReport: FailureAnalysisReport): readonly ProcedureMutationProposal[] => {
  const proposals: ProcedureMutationProposal[] = [];
  let missingQba = 0;
  let highExtract = 0;
  let highHfi = 0;
  let parallelHits = 0;
  for (const t of traces) {
    if (!(t.queriedBeforeFirstEdit)) {
      missingQba += 1;
    }
    if (t.extractBounces > 0) {
      highExtract += t.extractBounces;
    }
    if ((t.hfiFailures + t.manualInterventions) > 0) {
      highHfi += t.hfiFailures + t.manualInterventions;
    }
    if (t.parallelConflicts > 0) {
      parallelHits += t.parallelConflicts;
    }
  }
  if (missingQba > 0) {
    proposals.push({ "category": "missing-preflight", "count": missingQba, "recommendation": "Strengthen Phase 1 DB-first gate in docs-model/repo/agents.json so work/preflight runs before first edit" });
  }
  if (highExtract > 0) {
    proposals.push({ "category": "spec-extract-bounce", "count": highExtract, "recommendation": "Surface code/spec_target warnings and spec-DSL reminders directly in bun run project:prime output" });
  }
  if (highHfi > 0) {
    proposals.push({ "category": "human-friction-miss", "count": highHfi, "recommendation": "Promote recurring manual-review misses into policy/invariants/ automated checks and policy/friction/ lessons" });
  }
  if (parallelHits > 0) {
    proposals.push({ "category": "parallel-scope-conflict", "count": parallelHits, "recommendation": "Require tighter directory-level work/scope_lock declarations before parallel workers start" });
  }
  for (const entry of Object.entries(failureReport.faultSides)) {
    const side = entry[0];
    const cnt = entry[1];
    if (cnt > 0) {
      proposals.push({ "category": `fault-side:${side}`, "count": cnt, "recommendation": `Address earliest unrecovered failures attributed to ${side} in guidelines/operating-procedure.md` });
    }
  }
  proposals.sort(((a, b) => (b.count - a.count) || a.category.localeCompare(b.category)));
  return proposals;
};

/** Gates promotion of a procedure candidate via pinned-judge isolation, failure-analysis anti-cheating screen, and Holm-Bonferroni / Pareto non-regression. */
export const evaluateCandidatePromotion = async (baseline: ProcedureCandidate, candidate: ProcedureCandidate, options: { readonly alpha?: number; readonly lion?: Lion; readonly replicates?: number; readonly seed?: number } = {  }): Promise<GepaPromotionVerdict> => {
  const baseSummary = baseline.summary ?? summarizeProcedureSuite(baseline.traces, baseline.id);
  const candSummary = candidate.summary ?? summarizeProcedureSuite(candidate.traces, candidate.id);
  const baseObj = objectiveFromSummary(baseSummary);
  const candObj = objectiveFromSummary(candSummary);
  const comparison = compareProcedureRuns(baseline.traces, candidate.traces, { "replicates": (options.replicates ?? 400), "seed": (options.seed ?? 20_261_204) });
  const failureReport = await auditProcedureFailures(candidate.traces, options.lion);
  const reasons: string[] = [];
  const pj = candidate.pinnedJudge;
  if (!(pinnedJudgeAllowsPromotion(pj.judgeBinaryPinned, pj.modifiedJudgeSurface, pj.candidateScore, pj.baselineScore))) {
    reasons.push("pinned-judge-guard-failed");
  }
  if (failureReport.cheating.contaminatedPasses.length > 0) {
    reasons.push("contaminated-pass-detected");
  }
  if (dominatesVector(baseObj, candObj)) {
    reasons.push("dominated-by-baseline");
  }
  const alpha = options.alpha ?? 0.05;
  for (const m of comparison.metrics) {
    const delta = m.permutation.delta;
    const higherBetter = (m.metric === "passRate") || (m.metric === "queryBeforeActRate");
    const regressed = higherBetter ? (delta < 0) : (delta > 0);
    if (regressed && (m.holmPValue <= alpha)) {
      reasons.push(`statistically-significant-regression:${m.metric}`);
    }
  }
  return { "accepted": (reasons.length === 0), "candidateId": candidate.id, comparison, failureReport, "objective": candObj, reasons };
};

/** DuoDiscover Stage 2B per-category multi-fidelity screening funnel for GEPA: screens candidates cheaply on a targeted failure category only when a validated yardstick is available and budget >= 8 true-eval equivalents, always requiring full pinned-judge evaluation for every surviving candidate. */
export const yardstickScreenProcedureCandidates = (candidates: readonly ProcedureCandidate[], config: GepaYardstickConfig): GepaYardstickScreenResult => {
  const budgetEq = config.budgetTrueEvalEquivalents ?? 20;
  const bypass = shouldBypassYardstickWarmup(budgetEq, DEFAULT_WARMUP_BYPASS_EQUIVALENTS) || (config.spec.fidelity.status !== "validated");
  if (bypass) {
    return { "bypassed": true, "prunedIds": [], "survivors": candidates, "targetCategory": config.targetCategory };
  }
  const survivors = [] as ProcedureCandidate[];
  const prunedIds = [] as string[];
  for (const cand of candidates) {
    {
      const yScore = config.scoreCandidate(cand, config.targetCategory);
      if (yScore >= config.minScore) {
        survivors.push(cand);
      } else {
        prunedIds.push(cand.id);
      }
    }
  }
  return { "bypassed": false, prunedIds, survivors, "targetCategory": config.targetCategory };
};

/** Executes one GEPA Pareto reflective hill-climbing generation: optionally pre-screens candidates via a validated per-category yardstick funnel, evaluates all surviving candidates via full pinned-judge true evals, filters regressions/cheating, updates the Pareto frontier, and proposes next procedure mutations. */
export const runGepaProcedureStep = async (baseline: ProcedureCandidate, candidates: readonly ProcedureCandidate[], options: { readonly alpha?: number; readonly lion?: Lion; readonly replicates?: number; readonly seed?: number; readonly yardstick?: GepaYardstickConfig } = {  }): Promise<GepaStepResult> => {
  const screenedCandidates = options.yardstick !== undefined ? (yardstickScreenProcedureCandidates(candidates, options.yardstick)).survivors : candidates;
  const verdicts: GepaPromotionVerdict[] = [];
  const accepted: ProcedureCandidate[] = [];
  const rejected: GepaPromotionVerdict[] = [];
  for (const cand of screenedCandidates) {
    const verdict = await evaluateCandidatePromotion(baseline, cand, options);
    verdicts.push(verdict);
    if (verdict.accepted) {
      accepted.push(cand);
    } else {
      rejected.push(verdict);
    }
  }
  const frontier = selectParetoFrontier([baseline, ...(accepted)]);
  const baseFailureReport = await auditProcedureFailures(baseline.traces, options.lion);
  const proposals = proposeProcedureMutations(baseline.traces, baseFailureReport);
  return { accepted, frontier, proposals, rejected, verdicts };
};
