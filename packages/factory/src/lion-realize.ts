/**
 * CEGIS cutting-plane realization loop (`realizeChange`, `verifyRealization`,
 * `approveRealization`) layered on `lion-planner.ts` (`makeTrue`).
 */

import { canonicalSortedJson, type JsonExpr, sha256Hex } from "@lionlang/core";
import {
  applyActionToDb,
  type ChangeProposal,
  type CoverageCertificate,
  type CutClause,
  type MakeTrueProblem,
  makeTrueInternal,
  type PlanStep,
  type PlanWitness,
  validatePlanProblem,
} from "./lion-planner.ts";
import { snapshotDb } from "./lion-runtime.ts";

export interface RequirementResult {
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly verdict: "fail" | "pass" | "unknown";
}

export interface Requirement {
  readonly inspect: (
    read: (obsIndex: number) => boolean
  ) => Promise<RequirementResult> | RequirementResult;
  readonly name: string;
  readonly version: string;
}

export interface RefinementCheckRecord {
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly name: string;
  readonly verdict: "fail" | "pass" | "unknown";
  readonly version: string;
}

export interface RejectedRefinement {
  readonly check: string;
  readonly cut: CutClause;
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly proposal: ChangeProposal;
}

export interface Realization extends ChangeProposal {
  readonly refinement: {
    readonly checks: readonly RefinementCheckRecord[];
    readonly previous: readonly RejectedRefinement[];
  };
}

const computeRealizationDigest = (
  problem: MakeTrueProblem,
  checks: readonly Requirement[],
  payload: Omit<Realization, "digest">
): string =>
  sha256Hex(
    canonicalSortedJson({
      actions: problem.actions,
      budget: problem.budget,
      checksMeta: checks.map((c) => ({ name: c.name, version: c.version })),
      cost: payload.cost,
      coverage: payload.coverage,
      goal: problem.goal,
      observe: problem.observe ?? null,
      preserve: problem.preserve,
      program: problem.program,
      protect: problem.protect ?? null,
      refinement: payload.refinement,
      revision: problem.revision,
      status: payload.status,
      visits: payload.visits,
      witness: payload.witness,
    })
  );

const finalObservedOf = (witness: PlanWitness): readonly boolean[] =>
  witness.steps.length > 0
    ? (witness.steps.at(-1) as PlanStep).observed
    : witness.initial;

/** Synthesizes a verified plan satisfying both Lion Datalog constraints and external `Requirement` checks. */
export const realizeChange = async (
  problem: MakeTrueProblem,
  checks: readonly Requirement[]
): Promise<Realization> => {
  const cuts: CutClause[] = [];
  const previous: RejectedRefinement[] = [];
  const maxRefinements = 64;

  for (let round = 0; round < maxRefinements; round += 1) {
    const proposal = makeTrueInternal(problem, cuts);
    if (proposal.status !== "optimal" || proposal.witness === null) {
      const payload: Omit<Realization, "digest"> = {
        ...proposal,
        refinement: { checks: [], previous },
      };
      return {
        ...payload,
        digest: computeRealizationDigest(problem, checks, payload),
      };
    }

    const obs = finalObservedOf(proposal.witness);
    const checkRecords: RefinementCheckRecord[] = [];
    let failedCut: {
      readonly check: string;
      readonly cut: CutClause;
      readonly evidence: Readonly<Record<string, unknown>>;
    } | null = null;
    let unknownFound = false;

    for (const req of checks) {
      const readIndices = new Set<number>();
      const read = (i: number): boolean => {
        if (i < 0 || i >= obs.length) {
          throw new Error(`Observation index ${i} out of bounds`);
        }
        readIndices.add(i);
        return obs[i] as boolean;
      };
      const res = await req.inspect(read);
      checkRecords.push({
        evidence: res.evidence,
        name: req.name,
        verdict: res.verdict,
        version: req.version,
      });
      if (res.verdict === "fail") {
        const cut: CutClause = [...readIndices]
          .sort((a, b) => a - b)
          .map((idx) => [idx, obs[idx] as boolean] as const);
        failedCut = { check: req.name, cut, evidence: res.evidence };
        break;
      }
      if (res.verdict === "unknown") {
        unknownFound = true;
        break;
      }
    }

    if (failedCut !== null) {
      cuts.push(failedCut.cut);
      previous.push({
        check: failedCut.check,
        cut: failedCut.cut,
        evidence: failedCut.evidence,
        proposal,
      });
      continue;
    }

    if (unknownFound) {
      const payload: Omit<Realization, "digest"> = {
        cost: null,
        coverage: null,
        refinement: { checks: checkRecords, previous },
        status: "incomplete",
        visits: proposal.visits,
        witness: null,
      };
      return {
        ...payload,
        digest: computeRealizationDigest(problem, checks, payload),
      };
    }

    const coverage: CoverageCertificate = {
      ...(proposal.coverage ?? {
        obligations: proposal.visits.length,
        valid: true,
      }),
      cuts: { nodes: cuts },
    };
    const payload: Omit<Realization, "digest"> = {
      cost: proposal.cost,
      coverage,
      refinement: { checks: checkRecords, previous },
      status: "optimal",
      visits: proposal.visits,
      witness: proposal.witness,
    };
    return {
      ...payload,
      digest: computeRealizationDigest(problem, checks, payload),
    };
  }

  throw new Error("Exceeded maximum CEGIS refinement rounds");
};

/** Independently verifies a `Realization` proposal against `problem` and live `checks`. */
export const verifyRealization = async (
  problem: MakeTrueProblem,
  checks: readonly Requirement[],
  submitted: Realization
): Promise<boolean> => {
  try {
    if (
      typeof submitted !== "object" ||
      submitted === null ||
      Array.isArray(submitted) ||
      !submitted.refinement
    ) {
      return false;
    }
    const { digest: gotDigest, ...rest } = submitted;
    if (gotDigest !== computeRealizationDigest(problem, checks, rest)) {
      return false;
    }
    const cuts = submitted.refinement.previous.map((p) => p.cut);
    const baseProposal = makeTrueInternal(problem, cuts);
    if (
      baseProposal.status !== submitted.status ||
      baseProposal.cost !== submitted.cost ||
      canonicalSortedJson(baseProposal.witness) !==
        canonicalSortedJson(submitted.witness)
    ) {
      return false;
    }
    if (submitted.status !== "optimal" || submitted.witness === null) {
      return true;
    }
    const obs = finalObservedOf(submitted.witness);
    for (const req of checks) {
      const res = await req.inspect((i) => obs[i] as boolean);
      if (res.verdict !== "pass") {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
};

/** Verifies approval digest and replays an optimal `Realization` in an isolated DB snapshot. */
export const approveRealization = async (
  problem: MakeTrueProblem,
  checks: readonly Requirement[],
  submitted: Realization,
  approval: string
): Promise<JsonExpr> => {
  if (
    submitted.status !== "optimal" ||
    submitted.witness === null ||
    submitted.digest !== approval ||
    !(await verifyRealization(problem, checks, submitted))
  ) {
    throw new Error("Invalid approval or realization verification failed.");
  }
  const db = validatePlanProblem(problem);
  for (const step of submitted.witness.steps) {
    applyActionToDb(db, step.action);
  }
  return snapshotDb(db);
};
