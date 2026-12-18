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
    const roundCuts = [...cuts];
    const proposal = makeTrueInternal(problem, roundCuts);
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
    const {
      failedCut,
      records: checkRecords,
      unknownFound,
    } = await evalChecksOnObs(checks, obs);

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
      cuts: { nodes: [...cuts] },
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

const evalChecksOnObs = async (
  checks: readonly Requirement[],
  obs: readonly boolean[]
): Promise<{
  readonly failedCut: {
    readonly check: string;
    readonly cut: CutClause;
    readonly evidence: Readonly<Record<string, unknown>>;
  } | null;
  readonly records: readonly RefinementCheckRecord[];
  readonly unknownFound: boolean;
}> => {
  const records: RefinementCheckRecord[] = [];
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
    records.push({
      evidence: res.evidence,
      name: req.name,
      verdict: res.verdict,
      version: req.version,
    });
    if (res.verdict === "fail") {
      const cut: CutClause = [...readIndices]
        .sort((a, b) => a - b)
        .map((idx) => [idx, obs[idx] as boolean] as const);
      return {
        failedCut: { check: req.name, cut, evidence: res.evidence },
        records,
        unknownFound: false,
      };
    }
    if (res.verdict === "unknown") {
      return { failedCut: null, records, unknownFound: true };
    }
  }
  return { failedCut: null, records, unknownFound: false };
};

const isDenseArray = (x: unknown): x is readonly unknown[] => {
  if (!Array.isArray(x)) {
    return false;
  }
  for (let i = 0; i < x.length; i += 1) {
    if (!(i in x)) {
      return false;
    }
  }
  return true;
};

const hasAllowedKeys = (
  x: unknown,
  allowed: ReadonlySet<string>
): x is Record<string, unknown> =>
  typeof x === "object" &&
  x !== null &&
  !Array.isArray(x) &&
  Object.keys(x).every((k) => allowed.has(k));

const ALLOWED_REALIZATION_KEYS = new Set([
  "cost",
  "coverage",
  "digest",
  "refinement",
  "status",
  "visits",
  "witness",
]);

const ALLOWED_REFINEMENT_KEYS = new Set(["checks", "previous"]);
const ALLOWED_CHECK_RECORD_KEYS = new Set([
  "evidence",
  "name",
  "verdict",
  "version",
]);
const ALLOWED_REJECTED_KEYS = new Set(["check", "cut", "evidence", "proposal"]);
const ALLOWED_PROPOSAL_KEYS = new Set([
  "cost",
  "coverage",
  "digest",
  "status",
  "visits",
  "witness",
]);

const checkRecordsMatch = (
  expected: readonly RefinementCheckRecord[],
  actual: readonly RefinementCheckRecord[]
): boolean =>
  isDenseArray(actual) &&
  expected.length === actual.length &&
  expected.every((exp, i) => {
    const got = actual[i];
    return (
      got !== undefined &&
      hasAllowedKeys(got, ALLOWED_CHECK_RECORD_KEYS) &&
      got.name === exp.name &&
      got.version === exp.version &&
      got.verdict === exp.verdict &&
      canonicalSortedJson(got.evidence) === canonicalSortedJson(exp.evidence)
    );
  });

/** Independently verifies a `Realization` proposal and every CEGIS cut against `problem` and live `checks`. */
export const verifyRealization = async (
  problem: MakeTrueProblem,
  checks: readonly Requirement[],
  submitted: Realization
): Promise<boolean> => {
  try {
    if (
      !(
        hasAllowedKeys(submitted, ALLOWED_REALIZATION_KEYS) &&
        isDenseArray(submitted.visits) &&
        hasAllowedKeys(submitted.refinement, ALLOWED_REFINEMENT_KEYS) &&
        isDenseArray(submitted.refinement.previous) &&
        isDenseArray(submitted.refinement.checks)
      )
    ) {
      return false;
    }
    const { digest: gotDigest, ...rest } = submitted;
    if (gotDigest !== computeRealizationDigest(problem, checks, rest)) {
      return false;
    }
    // Independently replay every CEGIS cut round from scratch: no forged cuts or evidence may be injected.
    const verifiedCuts: CutClause[] = [];
    for (const prev of submitted.refinement.previous) {
      if (
        !(
          hasAllowedKeys(prev, ALLOWED_REJECTED_KEYS) &&
          hasAllowedKeys(prev.proposal, ALLOWED_PROPOSAL_KEYS) &&
          isDenseArray(prev.cut) &&
          isDenseArray(prev.proposal.visits)
        )
      ) {
        return false;
      }
      const expectedProp = makeTrueInternal(problem, [...verifiedCuts]);
      if (
        expectedProp.status !== "optimal" ||
        expectedProp.witness === null ||
        canonicalSortedJson(prev.proposal) !== canonicalSortedJson(expectedProp)
      ) {
        return false;
      }
      const roundEval = await evalChecksOnObs(
        checks,
        finalObservedOf(expectedProp.witness)
      );
      if (
        roundEval.failedCut === null ||
        roundEval.unknownFound ||
        roundEval.failedCut.check !== prev.check ||
        canonicalSortedJson(roundEval.failedCut.cut) !==
          canonicalSortedJson(prev.cut) ||
        canonicalSortedJson(roundEval.failedCut.evidence) !==
          canonicalSortedJson(prev.evidence)
      ) {
        return false;
      }
      verifiedCuts.push(roundEval.failedCut.cut);
    }

    const baseProposal = makeTrueInternal(problem, [...verifiedCuts]);
    if (
      canonicalSortedJson(baseProposal.visits) !==
      canonicalSortedJson(submitted.visits)
    ) {
      return false;
    }
    if (baseProposal.status !== "optimal" || baseProposal.witness === null) {
      return (
        baseProposal.status === submitted.status &&
        baseProposal.cost === submitted.cost &&
        canonicalSortedJson(baseProposal.witness) ===
          canonicalSortedJson(submitted.witness) &&
        canonicalSortedJson(baseProposal.coverage) ===
          canonicalSortedJson(submitted.coverage) &&
        submitted.refinement.checks.length === 0
      );
    }
    const finalEval = await evalChecksOnObs(
      checks,
      finalObservedOf(baseProposal.witness)
    );
    if (finalEval.failedCut !== null) {
      return false;
    }
    if (finalEval.unknownFound) {
      return (
        submitted.status === "incomplete" &&
        submitted.cost === null &&
        submitted.witness === null &&
        submitted.coverage === null &&
        checkRecordsMatch(finalEval.records, submitted.refinement.checks)
      );
    }
    const expectedCoverage: CoverageCertificate = {
      ...(baseProposal.coverage ?? {
        obligations: baseProposal.visits.length,
        valid: true,
      }),
      cuts: { nodes: verifiedCuts },
    };
    return (
      submitted.status === "optimal" &&
      submitted.cost === baseProposal.cost &&
      canonicalSortedJson(baseProposal.witness) ===
        canonicalSortedJson(submitted.witness) &&
      submitted.coverage !== null &&
      submitted.coverage.valid === true &&
      submitted.coverage.obligations === baseProposal.visits.length &&
      canonicalSortedJson(submitted.coverage) ===
        canonicalSortedJson(expectedCoverage) &&
      checkRecordsMatch(finalEval.records, submitted.refinement.checks)
    );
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
