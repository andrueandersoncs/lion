/**
 * Verified bounded counterfactual planner (`makeTrue`, `verifyChange`,
 * `approveChange`) built directly on `@lionlang/core` via `FactoryDatabase`.
 */

import {
  canonicalSortedJson,
  type JsonExpr,
  sha256Hex,
  type WfsSnapshot,
} from "@lionlang/core";
import { quoteFactExpr } from "./lion-bindings.ts";
import {
  actionStateSignature,
  buildCutContext,
  computeSoundCuts,
} from "./lion-planner-cuts.ts";
import {
  type AllowedChange,
  type Atom,
  atomKeyFromRaw,
  type ChangeProposal,
  type CoverageCertificate,
  type CutClause,
  collectProblemRels,
  diffMaps,
  holdsAtom,
  holdsGoal,
  type MakeTrueProblem,
  observeState,
  type PlanDelta,
  type PlanStep,
  type PlanWitness,
  type PreserveSpec,
  type ProtectSpec,
  snapAtomsMap,
  type VisitRecord,
  validatePlanProblem,
} from "./lion-planner-types.ts";
import {
  evalLionSync,
  type FactoryDatabase,
  snapshotDb,
  whyDb,
} from "./lion-runtime.ts";

export {
  type AllowedChange,
  type Atom,
  type ChangeProposal,
  type CoverageCertificate,
  type CutClause,
  type Goal,
  type MakeTrueProblem,
  type PlanDelta,
  type PlanStep,
  type PlanWitness,
  type PreserveSpec,
  type ProtectSpec,
  type VisitRecord,
  validatePlanProblem,
} from "./lion-planner-types.ts";

const ALLOWED_PROPOSAL_KEYS = new Set([
  "cost",
  "coverage",
  "digest",
  "status",
  "visits",
  "witness",
]);

const checkProtection = (
  delta: PlanDelta,
  protect: readonly ProtectSpec[]
): string | undefined => {
  if (protect.length === 0) {
    return undefined;
  }
  const allowedByRel = new Map<string, Set<string>>();
  for (const spec of protect) {
    const set = new Set<string>();
    for (const ex of spec.except) {
      set.add(atomKeyFromRaw(ex));
    }
    allowedByRel.set(spec.relation, set);
  }
  for (const row of [...delta.added, ...delta.removed]) {
    const rel = String(row[0] ?? "");
    const allowed = allowedByRel.get(rel);
    if (allowed !== undefined && !allowed.has(atomKeyFromRaw(row as Atom))) {
      return `Protected relation "${rel}" changed: ${JSON.stringify(row)}`;
    }
  }
  return undefined;
};

export const applyActionToDb = (
  db: FactoryDatabase,
  act: AllowedChange
): void => {
  const [op, atom] = act.edit;
  const expr = quoteFactExpr(atom);
  if (op === "fact") {
    evalLionSync(expr, { database: db });
  } else {
    evalLionSync(["retract", ...(expr as readonly JsonExpr[]).slice(1)], {
      database: db,
    });
  }
};

const matchesCut = (
  observed: readonly boolean[],
  cuts: readonly CutClause[]
): CutClause | undefined => {
  for (const cut of cuts) {
    if (cut.every(([idx, expected]) => observed[idx] === expected)) {
      return cut;
    }
  }
  return undefined;
};

const computeDigest = (
  problem: MakeTrueProblem,
  payload: Omit<ChangeProposal, "digest">,
  cuts: readonly CutClause[] = []
): string =>
  sha256Hex(
    canonicalSortedJson({
      actions: problem.actions,
      budget: problem.budget,
      cost: payload.cost,
      coverage: payload.coverage,
      cuts,
      goal: problem.goal,
      observe: problem.observe ?? null,
      preserve: problem.preserve,
      program: problem.program,
      protect: problem.protect ?? null,
      revision: problem.revision,
      status: payload.status,
      visits: payload.visits,
      witness: payload.witness,
    })
  );

const explainPreserves = (
  db: FactoryDatabase,
  preserve: readonly PreserveSpec[]
): unknown[] =>
  preserve.map((p) =>
    whyDb(db, [p.atom[0], ...p.atom.slice(1).map((x) => ["quote", x])])
  );

const replayPrefix = (
  baseDb: FactoryDatabase,
  baseSnap: WfsSnapshot,
  allRels: ReadonlySet<string>,
  problem: MakeTrueProblem,
  path: readonly number[],
  cuts: readonly CutClause[]
): {
  readonly blocked?: Omit<VisitRecord, "path">;
  readonly db: FactoryDatabase;
  readonly observed: readonly boolean[];
  readonly snap: WfsSnapshot;
  readonly steps: readonly PlanStep[];
} => {
  const db = baseDb.clone();
  let prevMap = snapAtomsMap(baseSnap);
  let snap = baseSnap;
  const steps: PlanStep[] = [];
  const protect = problem.protect ?? [];

  for (const idx of path) {
    const action = problem.actions[idx] as AllowedChange;
    try {
      applyActionToDb(db, action);
    } catch (e) {
      return {
        blocked: {
          rejection: e instanceof Error ? e.message : String(e),
          state: "blocked",
        },
        db,
        observed: observeState(snap, problem.observe),
        snap,
        steps,
      };
    }
    snap = db.materializeCone(allRels).snap;
    if (!snap.converged || snap.inconsistent) {
      return {
        blocked: {
          rejection: "Inconsistent database state",
          state: "blocked",
        },
        db,
        observed: observeState(snap, problem.observe),
        snap,
        steps,
      };
    }
    const nextMap = snapAtomsMap(snap);
    const stepDelta = diffMaps(prevMap, nextMap);
    for (let pi = 0; pi < problem.preserve.length; pi += 1) {
      const spec = problem.preserve[pi] as PreserveSpec;
      if (holdsAtom(snap, spec.atom) !== spec.holds) {
        return {
          blocked: { failed: pi, state: "blocked" },
          db,
          observed: observeState(snap, problem.observe),
          snap,
          steps,
        };
      }
    }
    const protErr = checkProtection(stepDelta, protect);
    if (protErr !== undefined) {
      return {
        blocked: { rejection: protErr, state: "blocked" },
        db,
        observed: observeState(snap, problem.observe),
        snap,
        steps,
      };
    }
    steps.push({
      action,
      delta: stepDelta,
      invariants: explainPreserves(db, problem.preserve),
      observed: observeState(snap, problem.observe),
    });
    prevMap = nextMap;
  }

  const observed = observeState(snap, problem.observe);
  const hitCut = matchesCut(observed, cuts);
  if (hitCut !== undefined && holdsGoal(snap, problem.goal)) {
    return {
      blocked: { conflict: hitCut, state: "blocked" },
      db,
      observed,
      snap,
      steps,
    };
  }
  return { db, observed, snap, steps };
};

const buildWitness = (
  baseDb: FactoryDatabase,
  baseSnap: WfsSnapshot,
  problem: MakeTrueProblem,
  replayed: ReturnType<typeof replayPrefix>
): PlanWitness => {
  const finalDelta = diffMaps(
    snapAtomsMap(baseSnap),
    snapAtomsMap(replayed.snap)
  );
  const rels = new Set<string>();
  for (const row of [...finalDelta.added, ...finalDelta.removed]) {
    if (typeof row[0] === "string") {
      rels.add(row[0]);
    }
  }
  return {
    delta: finalDelta,
    initial: observeState(baseSnap, problem.observe),
    initialProofs: explainPreserves(baseDb, problem.preserve),
    relations: [...rels].sort(),
    steps: replayed.steps,
  };
};

export const makeTrueInternal = (
  problem: MakeTrueProblem,
  cuts: readonly CutClause[] = []
): ChangeProposal => {
  const baseDb = validatePlanProblem(problem);
  const allRels = collectProblemRels(problem);
  for (const rel of baseDb.relations.keys()) {
    allRels.add(rel);
  }
  const baseSnap = baseDb.materializeCone(allRels).snap;

  if (problem.budget === 0) {
    const payload: Omit<ChangeProposal, "digest"> = {
      cost: null,
      coverage: null,
      status: "incomplete",
      visits: [],
      witness: null,
    };
    return { ...payload, digest: computeDigest(problem, payload, cuts) };
  }

  const visits: VisitRecord[] = [];
  const usedCuts: (readonly number[])[] = [];
  let bestCost: number | null = null;
  let bestWitness: PlanWitness | null = null;
  const cutCtx = buildCutContext(baseDb, problem);
  const bestSeenCost = new Map<string, number>();

  interface Node {
    readonly cost: number;
    readonly path: readonly number[];
  }

  const stack: Node[] = [{ cost: 0, path: [] }];
  let exhausted = true;

  while (stack.length > 0) {
    const cur = stack.pop() as Node;
    if (bestCost !== null && cur.cost >= bestCost) {
      continue;
    }
    if (visits.length >= problem.budget) {
      exhausted = false;
      break;
    }
    const replayed = replayPrefix(
      baseDb,
      baseSnap,
      allRels,
      problem,
      cur.path,
      cuts
    );
    if (replayed.blocked !== undefined) {
      visits.push({ ...replayed.blocked, path: cur.path });
      continue;
    }
    if (holdsGoal(replayed.snap, problem.goal)) {
      visits.push({ path: cur.path, state: "goal" });
      bestCost = cur.cost;
      bestWitness = buildWitness(baseDb, baseSnap, problem, replayed);
      continue;
    }
    const used = new Set(cur.path);
    const stateSig = `${actionStateSignature(cutCtx, replayed.db)}|${[...used].sort((a, b) => a - b).join(",")}`;
    const prevSeen = bestSeenCost.get(stateSig);
    if (prevSeen !== undefined && cur.cost >= prevSeen) {
      continue;
    }
    bestSeenCost.set(stateSig, cur.cost);
    const sound = computeSoundCuts(
      cutCtx,
      replayed.db,
      replayed.snap,
      used,
      problem
    );
    if (
      !Number.isFinite(sound.lowerBound) ||
      (bestCost !== null && cur.cost + sound.lowerBound >= bestCost)
    ) {
      if (sound.cuts.length > 0) {
        usedCuts.push(...sound.cuts);
      }
      visits.push({ path: cur.path, state: "open" });
      continue;
    }
    visits.push({ path: cur.path, state: "open" });
    const children: Node[] = [];
    for (let i = 0; i < problem.actions.length; i += 1) {
      if (used.has(i)) {
        continue;
      }
      const nextCost = cur.cost + (problem.actions[i] as AllowedChange).cost;
      if (bestCost !== null && nextCost >= bestCost) {
        continue;
      }
      children.push({ cost: nextCost, path: [...cur.path, i] });
    }
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push(children[i] as Node);
    }
  }

  const status: ChangeProposal["status"] = exhausted
    ? bestWitness === null
      ? "impossible"
      : "optimal"
    : "incomplete";

  const coverage: CoverageCertificate | null = exhausted
    ? {
        ...(cuts.length > 0 || usedCuts.length > 0
          ? { cuts: { lowerBounds: usedCuts.length, nodes: cuts } }
          : {}),
        obligations: visits.length,
        valid: true,
      }
    : null;

  const payload: Omit<ChangeProposal, "digest"> = {
    cost: bestCost,
    coverage,
    status,
    visits,
    witness: bestWitness,
  };
  return { ...payload, digest: computeDigest(problem, payload, cuts) };
};

/** Searches for a minimum-cost safe ordered edit sequence making `problem.goal` true. */
export const makeTrue = (problem: MakeTrueProblem): ChangeProposal =>
  makeTrueInternal(problem);

const clonePlainSafe = (value: unknown): unknown => {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      out.push(clonePlainSafe(item));
    }
    return out;
  }
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(value)) {
    out[k] = clonePlainSafe((value as Record<string, unknown>)[k]);
  }
  return out;
};

/** Independently replays and verifies a candidate `ChangeProposal` against a fresh database. */
export const verifyChange = (
  problem: MakeTrueProblem,
  proposal: ChangeProposal,
  cuts: readonly CutClause[] = []
): boolean => {
  try {
    if (
      typeof proposal !== "object" ||
      proposal === null ||
      Array.isArray(proposal)
    ) {
      return false;
    }
    for (const k of Object.keys(proposal)) {
      if (!ALLOWED_PROPOSAL_KEYS.has(k)) {
        return false;
      }
    }
    if (!Array.isArray(proposal.visits)) {
      return false;
    }
    const clean = clonePlainSafe(proposal) as ChangeProposal;
    const { digest: gotDigest, ...rest } = clean;
    if (
      typeof gotDigest !== "string" ||
      gotDigest !== computeDigest(problem, rest, cuts)
    ) {
      return false;
    }
    // Independently replay and verify the witness on a fresh DB before checking optimality/coverage.
    if (clean.status === "optimal") {
      if (clean.witness === null || !Array.isArray(clean.witness.steps)) {
        return false;
      }
      const checkDb = validatePlanProblem(problem);
      const checkRels = collectProblemRels(problem);
      for (const rel of checkDb.relations.keys()) {
        checkRels.add(rel);
      }
      const checkSnap = checkDb.materializeCone(checkRels).snap;
      const pathIndices: number[] = [];
      const seenStepIdx = new Set<number>();
      let totalCost = 0;
      for (const step of clean.witness.steps) {
        const idx = problem.actions.findIndex(
          (a) =>
            a.id === step.action.id &&
            a.cost === step.action.cost &&
            canonicalSortedJson(a.edit) ===
              canonicalSortedJson(step.action.edit)
        );
        if (idx < 0 || seenStepIdx.has(idx)) {
          return false;
        }
        seenStepIdx.add(idx);
        pathIndices.push(idx);
        totalCost += step.action.cost;
      }
      if (totalCost !== clean.cost) {
        return false;
      }
      const replayed = replayPrefix(
        checkDb,
        checkSnap,
        checkRels,
        problem,
        pathIndices,
        cuts
      );
      if (
        replayed.blocked !== undefined ||
        !holdsGoal(replayed.snap, problem.goal)
      ) {
        return false;
      }
      const rebuilt = buildWitness(checkDb, checkSnap, problem, replayed);
      if (canonicalSortedJson(rebuilt) !== canonicalSortedJson(clean.witness)) {
        return false;
      }
    }
    const fresh = makeTrueInternal(problem, cuts);
    return (
      fresh.digest === clean.digest &&
      fresh.status === clean.status &&
      fresh.cost === clean.cost &&
      canonicalSortedJson(fresh.visits) === canonicalSortedJson(clean.visits) &&
      canonicalSortedJson(fresh.coverage) ===
        canonicalSortedJson(clean.coverage) &&
      canonicalSortedJson(fresh.witness) === canonicalSortedJson(clean.witness)
    );
  } catch {
    return false;
  }
};

/** Verifies approval digest and replays an optimal proposal in an isolated snapshot. */
export const approveChange = (
  problem: MakeTrueProblem,
  proposal: ChangeProposal,
  digest: string,
  cuts: readonly CutClause[] = []
): JsonExpr => {
  if (
    proposal.status !== "optimal" ||
    proposal.witness === null ||
    proposal.digest !== digest ||
    !verifyChange(problem, proposal, cuts)
  ) {
    throw new Error("Invalid approval or proposal failed verification.");
  }
  const clean = clonePlainSafe(proposal) as ChangeProposal;
  const db = validatePlanProblem(problem);
  const steps = clean.witness?.steps ?? [];
  for (const step of steps) {
    applyActionToDb(db, step.action);
  }
  return snapshotDb(db);
};
