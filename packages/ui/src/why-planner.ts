/**
 * Standalone counterfactual planner (`makeTrue`, `verifyChange`, `approveChange`)
 * built directly on `@lionlang/core`'s `DatalogEngine.clone()`, `loadDatabase`,
 * `saveDatabase`, `parseRational`, and SHA-256 canonical digests.
 */

import {
  atomKey,
  canonicalSortedJson,
  type DatalogEngine,
  encodeWire,
  type JsonExpr,
  loadDatabase,
  saveDatabase,
  sha256Hex,
  type WfsSnapshot,
} from "@lionlang/core";
import { holdsGoalAtom, unwrapAtomArg } from "./why-planner-helpers.ts";

export { parseJsonExact, writeJsonExact } from "./why-planner-helpers.ts";

export interface PlanAction {
  readonly cost: number;
  readonly edit: readonly ["fact" | "retract", readonly unknown[]];
  readonly id: string;
}

export interface ProtectSpec {
  readonly except: readonly (readonly unknown[])[];
  readonly relation: string;
}

export interface PlanRequest {
  readonly actions: readonly PlanAction[];
  readonly budget: number;
  readonly goal: readonly unknown[];
  readonly preserve: readonly (readonly unknown[])[];
  readonly protect?: readonly ProtectSpec[];
}

export interface MakeTrueProblem extends PlanRequest {
  readonly program: JsonExpr;
  readonly revision: string;
}

export interface PlanDelta {
  readonly added: readonly (readonly unknown[])[];
  readonly removed: readonly (readonly unknown[])[];
}

export interface PlanStep {
  readonly action: PlanAction;
  readonly delta: PlanDelta;
}

export interface PlanWitness {
  readonly delta: PlanDelta;
  readonly relations: readonly string[];
  readonly steps: readonly PlanStep[];
}

export interface Proposal {
  readonly cost: number | null;
  readonly coverage?: {
    readonly cuts?: { readonly nodes: readonly unknown[] };
  };
  readonly digest: string;
  readonly status: "impossible" | "incomplete" | "optimal";
  readonly visits: readonly (readonly string[])[];
  readonly witness: PlanWitness | null;
}

const applyActionEdit = (db: DatalogEngine, action: PlanAction): void => {
  const [op, atom] = action.edit;
  if (!Array.isArray(atom) || typeof atom[0] !== "string") {
    throw new Error(`Invalid edit atom in action "${action.id}"`);
  }
  const rel = atom[0];
  const vals = atom.slice(1).map(unwrapAtomArg);
  if (op === "fact") {
    const res = db.assertFact(rel, vals);
    if (res.tag !== "ok") {
      throw new Error(
        res.tag === "err"
          ? res.error
          : `Failed to assert fact in "${action.id}"`
      );
    }
  } else if (op === "retract") {
    db.retractFact(rel, vals);
  } else {
    throw new Error(
      `Unsupported edit operation "${String(op)}" in action "${action.id}"`
    );
  }
};

const snapAtomsMap = (
  snap: WfsSnapshot
): ReadonlyMap<string, readonly unknown[]> => {
  const out = new Map<string, readonly unknown[]>();
  for (const k of snap.loKeys) {
    const atom = snap.atomsByKey.get(k);
    if (atom !== undefined) {
      out.set(k, [atom.rel, ...atom.args.map(encodeWire)]);
    }
  }
  return out;
};

const diffAtoms = (
  before: ReadonlyMap<string, readonly unknown[]>,
  after: ReadonlyMap<string, readonly unknown[]>
): PlanDelta => {
  const added: (readonly unknown[])[] = [];
  const removed: (readonly unknown[])[] = [];
  for (const [k, row] of after) {
    if (!before.has(k)) {
      added.push(row);
    }
  }
  for (const [k, row] of before) {
    if (!after.has(k)) {
      removed.push(row);
    }
  }
  return { added, removed };
};

const violatesProtection = (
  before: WfsSnapshot,
  after: WfsSnapshot,
  protect: readonly ProtectSpec[]
): boolean => {
  if (protect.length === 0) {
    return false;
  }
  const allowedByRel = new Map<string, Set<string>>();
  for (const spec of protect) {
    const allowed = new Set<string>();
    for (const ex of spec.except) {
      if (Array.isArray(ex) && typeof ex[0] === "string") {
        allowed.add(atomKey(ex[0], ex.slice(1).map(unwrapAtomArg)));
      }
    }
    const existing = allowedByRel.get(spec.relation);
    if (existing === undefined) {
      allowedByRel.set(spec.relation, allowed);
    } else {
      allowedByRel.set(
        spec.relation,
        new Set([...existing].filter((k) => allowed.has(k)))
      );
    }
  }
  const allKeys = new Set<string>([
    ...before.loKeys,
    ...before.hiKeys,
    ...after.loKeys,
    ...after.hiKeys,
  ]);
  for (const k of allKeys) {
    if (
      before.loKeys.has(k) === after.loKeys.has(k) &&
      before.hiKeys.has(k) === after.hiKeys.has(k)
    ) {
      continue;
    }
    const atom = after.atomsByKey.get(k) ?? before.atomsByKey.get(k);
    const allowed = atom === undefined ? undefined : allowedByRel.get(atom.rel);
    if (allowed !== undefined && !allowed.has(k)) {
      return true;
    }
  }
  return false;
};

const computeProposalDigest = (
  problem: MakeTrueProblem,
  status: Proposal["status"],
  cost: number | null,
  witness: PlanWitness | null
): string =>
  sha256Hex(
    canonicalSortedJson({
      cost,
      delta: witness?.delta ?? null,
      goal: problem.goal,
      preserve: problem.preserve,
      protect: problem.protect ?? [],
      relations: witness?.relations ?? [],
      revision: problem.revision,
      status,
      steps:
        witness?.steps.map((s) => ({
          cost: s.action.cost,
          delta: s.delta,
          edit: s.action.edit,
          id: s.action.id,
        })) ?? [],
    })
  );

const validateProblem = (problem: MakeTrueProblem): DatalogEngine => {
  if (!Array.isArray(problem.goal) || typeof problem.goal[0] !== "string") {
    throw new Error(
      "Plan goal must be a non-empty relation atom [rel, ...args]"
    );
  }
  if (
    !Number.isInteger(problem.budget) ||
    problem.budget < 0 ||
    problem.budget > 2048
  ) {
    throw new Error("Plan budget must be an integer between 0 and 2048");
  }
  const seenActionIds = new Set<string>();
  for (const act of problem.actions) {
    if (seenActionIds.has(act.id)) {
      throw new Error(`Duplicate action id "${act.id}"`);
    }
    seenActionIds.add(act.id);
    if (!Number.isFinite(act.cost) || act.cost <= 0) {
      throw new Error(`Action "${act.id}" must have a positive finite cost`);
    }
    if (act.edit[0] !== "fact" && act.edit[0] !== "retract") {
      throw new Error(
        `Action "${act.id}" must use "fact" or "retract" edit operation`
      );
    }
  }
  const loaded = loadDatabase(problem.program);
  if (loaded.tag !== "ok") {
    throw new Error(
      loaded.tag === "err"
        ? loaded.error
        : `Failed to load database program (${loaded.tag})`
    );
  }
  return loaded.value;
};

const replayPrefix = (
  baseDb: DatalogEngine,
  baseSnap: WfsSnapshot,
  actions: readonly PlanAction[],
  preserve: readonly (readonly unknown[])[],
  protect: readonly ProtectSpec[]
): {
  readonly db: DatalogEngine;
  readonly ok: boolean;
  readonly snap: WfsSnapshot;
  readonly steps: readonly PlanStep[];
} => {
  const db = baseDb.clone();
  let prevSnap = baseSnap;
  let prevMap = snapAtomsMap(baseSnap);
  const steps: PlanStep[] = [];
  for (const action of actions) {
    try {
      applyActionEdit(db, action);
    } catch {
      return { db, ok: false, snap: prevSnap, steps };
    }
    const nextSnap = db.evaluateWFS();
    if (!nextSnap.converged || nextSnap.inconsistent) {
      return { db, ok: false, snap: nextSnap, steps };
    }
    const nextMap = snapAtomsMap(nextSnap);
    if (violatesProtection(prevSnap, nextSnap, protect)) {
      return { db, ok: false, snap: nextSnap, steps };
    }
    const stepDelta = diffAtoms(prevMap, nextMap);
    for (const pGoal of preserve) {
      if (!holdsGoalAtom(db, pGoal, nextSnap)) {
        return { db, ok: false, snap: nextSnap, steps };
      }
    }
    steps.push({ action, delta: stepDelta });
    prevSnap = nextSnap;
    prevMap = nextMap;
  }
  return { db, ok: true, snap: prevSnap, steps };
};

/**
 * Searches for a minimum-cost safe ordered sequence of permitted fact/retract
 * edits that makes `problem.goal` true on a cloned `DatalogEngine`.
 */
export const makeTrue = (problem: MakeTrueProblem): Proposal => {
  const baseDb = validateProblem(problem);
  const baseSnap = baseDb.evaluateWFS();
  const baseMap = snapAtomsMap(baseSnap);
  const protect = problem.protect ?? [];

  for (const pGoal of problem.preserve) {
    if (!holdsGoalAtom(baseDb, pGoal, baseSnap)) {
      const digest = computeProposalDigest(problem, "impossible", null, null);
      return {
        cost: null,
        digest,
        status: "impossible",
        visits: [],
        witness: null,
      };
    }
  }

  if (holdsGoalAtom(baseDb, problem.goal, baseSnap)) {
    const witness: PlanWitness = {
      delta: { added: [], removed: [] },
      relations: [],
      steps: [],
    };
    const digest = computeProposalDigest(problem, "optimal", 0, witness);
    return { cost: 0, digest, status: "optimal", visits: [[]], witness };
  }

  interface QueueItem {
    readonly actions: readonly PlanAction[];
    readonly cost: number;
    readonly usedIds: ReadonlySet<string>;
  }

  const queue: QueueItem[] = problem.actions.map((a) => ({
    actions: [a],
    cost: a.cost,
    usedIds: new Set([a.id]),
  }));
  const visits: (readonly string[])[] = [[]];

  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost);
    const current = queue.shift() as QueueItem;
    if (visits.length >= problem.budget) {
      const digest = computeProposalDigest(problem, "incomplete", null, null);
      return {
        cost: null,
        digest,
        status: "incomplete",
        visits,
        witness: null,
      };
    }
    visits.push(current.actions.map((a) => a.id));

    const replayed = replayPrefix(
      baseDb,
      baseSnap,
      current.actions,
      problem.preserve,
      protect
    );
    if (!replayed.ok) {
      continue;
    }

    if (holdsGoalAtom(replayed.db, problem.goal, replayed.snap)) {
      const finalDelta = diffAtoms(baseMap, snapAtomsMap(replayed.snap));
      const relSet = new Set<string>();
      for (const row of [...finalDelta.added, ...finalDelta.removed]) {
        if (typeof row[0] === "string") {
          relSet.add(row[0]);
        }
      }
      const witness: PlanWitness = {
        delta: finalDelta,
        relations: [...relSet].sort(),
        steps: replayed.steps,
      };
      const digest = computeProposalDigest(
        problem,
        "optimal",
        current.cost,
        witness
      );
      return {
        cost: current.cost,
        digest,
        status: "optimal",
        visits,
        witness,
      };
    }

    for (const nextAct of problem.actions) {
      if (!current.usedIds.has(nextAct.id)) {
        const nextUsed = new Set(current.usedIds);
        nextUsed.add(nextAct.id);
        queue.push({
          actions: [...current.actions, nextAct],
          cost: current.cost + nextAct.cost,
          usedIds: nextUsed,
        });
      }
    }
  }

  const digest = computeProposalDigest(problem, "impossible", null, null);
  return { cost: null, digest, status: "impossible", visits, witness: null };
};

const resolveProposalSteps = (
  problem: MakeTrueProblem,
  proposal: Proposal
): readonly PlanAction[] | undefined => {
  if (proposal.witness === null || proposal.cost === null) {
    return undefined;
  }
  const actionById = new Map(problem.actions.map((a) => [a.id, a]));
  const seenIds = new Set<string>();
  const stepActions: PlanAction[] = [];
  let totalCost = 0;
  for (const step of proposal.witness.steps) {
    if (seenIds.has(step.action.id)) {
      return undefined;
    }
    seenIds.add(step.action.id);
    const declared = actionById.get(step.action.id);
    if (
      declared === undefined ||
      declared.cost !== step.action.cost ||
      canonicalSortedJson(declared.edit) !==
        canonicalSortedJson(step.action.edit)
    ) {
      return undefined;
    }
    stepActions.push(declared);
    totalCost += declared.cost;
  }
  return totalCost === proposal.cost ? stepActions : undefined;
};

const isValidWitnessShape = (witness: unknown): witness is PlanWitness => {
  if (witness === null || typeof witness !== "object") {
    return false;
  }
  const w = witness as Partial<PlanWitness>;
  return (
    Array.isArray(w.steps) &&
    Array.isArray(w.relations) &&
    w.delta !== null &&
    typeof w.delta === "object" &&
    w.steps.every(
      (s) =>
        s !== null &&
        typeof s === "object" &&
        s.action !== null &&
        typeof s.action === "object" &&
        typeof s.action.id === "string"
    )
  );
};

/** Independently replays and verifies a candidate `Proposal` against a fresh `DatalogEngine`. */
export const verifyChange = (
  problem: MakeTrueProblem,
  proposal: Proposal
): boolean => {
  if (
    proposal === null ||
    typeof proposal !== "object" ||
    (proposal.witness !== null && !isValidWitnessShape(proposal.witness))
  ) {
    return false;
  }
  const expectedDigest = computeProposalDigest(
    problem,
    proposal.status,
    proposal.cost,
    proposal.witness
  );
  if (proposal.digest !== expectedDigest) {
    return false;
  }
  const baseDb = validateProblem(problem);
  const baseSnap = baseDb.evaluateWFS();
  if (proposal.status !== "optimal") {
    if (
      !(
        (proposal.status === "impossible" ||
          proposal.status === "incomplete") &&
        proposal.witness === null &&
        proposal.cost === null
      )
    ) {
      return false;
    }
    const preserveHolds = problem.preserve.every((pGoal) =>
      holdsGoalAtom(baseDb, pGoal, baseSnap)
    );
    if (proposal.status === "incomplete") {
      let totalStates = 1;
      let term = 1;
      for (
        let k = 0;
        k < problem.actions.length && totalStates <= problem.budget;
        k += 1
      ) {
        term *= problem.actions.length - k;
        totalStates += term;
      }
      return (
        preserveHolds &&
        problem.actions.length > 0 &&
        totalStates > problem.budget &&
        !holdsGoalAtom(baseDb, problem.goal, baseSnap)
      );
    }
    return !(preserveHolds && holdsGoalAtom(baseDb, problem.goal, baseSnap));
  }
  const stepActions = resolveProposalSteps(problem, proposal);
  if (stepActions === undefined) {
    return false;
  }
  for (const pGoal of problem.preserve) {
    if (!holdsGoalAtom(baseDb, pGoal, baseSnap)) {
      return false;
    }
  }
  const replayed = replayPrefix(
    baseDb,
    baseSnap,
    stepActions,
    problem.preserve,
    problem.protect ?? []
  );
  if (
    !(replayed.ok && holdsGoalAtom(replayed.db, problem.goal, replayed.snap)) ||
    proposal.witness === null
  ) {
    return false;
  }
  const finalDelta = diffAtoms(
    snapAtomsMap(baseSnap),
    snapAtomsMap(replayed.snap)
  );
  const relSet = new Set<string>();
  for (const row of [...finalDelta.added, ...finalDelta.removed]) {
    if (typeof row[0] === "string") {
      relSet.add(row[0]);
    }
  }
  const expectedWitness: PlanWitness = {
    delta: finalDelta,
    relations: [...relSet].sort(),
    steps: replayed.steps,
  };
  return (
    canonicalSortedJson(proposal.witness) ===
    canonicalSortedJson(expectedWitness)
  );
};

/** Verifies approval digest and replays declared optimal actions in an isolated DB snapshot. */
export const approveChange = (
  problem: MakeTrueProblem,
  proposal: Proposal,
  digest: string
): JsonExpr => {
  const stepActions =
    proposal !== null &&
    typeof proposal === "object" &&
    proposal.status === "optimal" &&
    proposal.digest === digest &&
    verifyChange(problem, proposal)
      ? resolveProposalSteps(problem, proposal)
      : undefined;
  if (stepActions === undefined) {
    throw new Error("Proposal failed verification or digest check.");
  }
  const baseDb = validateProblem(problem);
  const baseSnap = baseDb.evaluateWFS();
  const replayed = replayPrefix(
    baseDb,
    baseSnap,
    stepActions,
    problem.preserve,
    problem.protect ?? []
  );
  if (
    !(replayed.ok && holdsGoalAtom(replayed.db, problem.goal, replayed.snap))
  ) {
    throw new Error("Approved proposal could not be replayed safely.");
  }
  return saveDatabase(replayed.db);
};
