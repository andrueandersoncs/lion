/**
 * Existential semi-join projection pushdown for Datalog queries: deduplicates existential sub-blocks onto their boundary variables (Yannakakis semi-join reduction) before joining the remaining atoms.
 */

import type { ResourceLimitError } from "@/errors/evaluation";
import type { Literal } from "@/logic/compile";
import { fastTupleKey } from "@/logic/fast-aggregates";
import {
  type CompiledProbeStep,
  compileProbeSteps,
  executeOrderedProbeJoin,
  type FastProbeOutcome,
  makeProbeScratch,
  type ProbeScratch,
  walkCompiledProbeSteps,
} from "@/logic/fast-operators";
import {
  type AdaptivePlanCache,
  isUnanchoredCycle,
  orderJoinAtoms,
  type PlanJoinAtom,
} from "@/logic/planner";
import type { ResourceAccount } from "@/logic/resource";
import { termVariables } from "@/logic/terms";
import {
  buildJoinPlanKey,
  orderedJoinMatches,
  type WcojJoinAtom,
} from "@/logic/wcoj-join";

interface ProjectedBoundaryTuple {
  readonly proj: readonly unknown[];
  readonly subSlots: readonly number[];
}

interface ProjectedOutcome {
  readonly error?: ResourceLimitError;
  readonly tuples: readonly ProjectedBoundaryTuple[];
}

const computeSlots = (
  atoms: readonly PlanJoinAtom[],
  tuples: readonly (readonly unknown[])[]
): number[] => {
  const out = new Array<number>(atoms.length);
  for (let i = 0; i < atoms.length; i += 1) {
    out[i] = (atoms[i] as PlanJoinAtom).rows.slotOf(
      tuples[i] as readonly unknown[]
    );
  }
  return out;
};

const compareSlotVectors = (
  a: readonly number[],
  b: readonly number[]
): number => {
  for (let i = 0; i < a.length; i += 1) {
    const diff = (a[i] as number) - (b[i] as number);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
};

/** Runs `steps` synchronously and emits deduplicated tuples of `projectVars` with their lexicographically minimal original-atom slot vectors. */
const executeProjectedProbeSteps = (
  subAtoms: readonly PlanJoinAtom[],
  steps: readonly CompiledProbeStep[],
  startVars: ReadonlyMap<string, unknown>,
  projectVars: readonly string[],
  budget?: ResourceAccount
): ProjectedOutcome => {
  const scratch = makeProbeScratch(steps);
  const current = new Map<string, unknown>(startVars);
  const matchedTuples = new Array<readonly unknown[]>(subAtoms.length);
  const seenIndex = new Map<string, number>();
  const tuples: ProjectedBoundaryTuple[] = [];

  const limitErr = walkCompiledProbeSteps(
    steps,
    scratch,
    current,
    () => {
      const proj = projectVars.map((v) => current.get(v));
      const key = fastTupleKey(proj);
      const subSlots = computeSlots(subAtoms, matchedTuples);
      const existingIdx = seenIndex.get(key);
      if (existingIdx === undefined) {
        seenIndex.set(key, tuples.length);
        tuples.push({ proj, subSlots });
        return budget?.chargeSlots(projectVars.length || 1, 1);
      }
      const prior = tuples[existingIdx] as ProjectedBoundaryTuple;
      if (compareSlotVectors(subSlots, prior.subSlots) < 0) {
        tuples[existingIdx] = { proj, subSlots };
      }
      return undefined;
    },
    matchedTuples,
    budget
  );
  return limitErr === undefined ? { tuples } : { error: limitErr, tuples: [] };
};

interface WitnessOutcome {
  readonly error?: ResourceLimitError;
  readonly found: boolean;
}

/** Early-exit witness probe: stops at the very first matching assignment of `steps`. */
const hasCompiledWitness = (
  steps: readonly CompiledProbeStep[],
  scratch: ProbeScratch,
  current: Map<string, unknown>,
  budget?: ResourceAccount
): WitnessOutcome => {
  let found = false;
  const limitErr = walkCompiledProbeSteps(
    steps,
    scratch,
    current,
    () => {
      found = true;
      return "stop";
    },
    undefined,
    budget
  );
  return limitErr === undefined ? { found } : { error: limitErr, found: false };
};

interface SlottedRow {
  readonly slots: readonly number[];
  readonly vars: ReadonlyMap<string, unknown>;
}

const buildMergedSlots = (
  split: SemiJoinSplit,
  subSlots: readonly number[],
  matchedRest: readonly (readonly unknown[])[],
  totalAtoms: number
): number[] => {
  const slots = new Array<number>(totalAtoms);
  for (let i = 0; i < split.subIndices.length; i += 1) {
    slots[split.subIndices[i] as number] = subSlots[i] as number;
  }
  for (let i = 0; i < split.restIndices.length; i += 1) {
    slots[split.restIndices[i] as number] = (
      split.restAtoms[i] as PlanJoinAtom
    ).rows.slotOf(matchedRest[i] as readonly unknown[]);
  }
  return slots;
};

/** Drives one precompiled `steps` sequence across every deduplicated `boundaryTuples` seed and restores exact left-to-right canonical atom slot ordering. */
const executeSeededProbeSteps = (
  split: SemiJoinSplit,
  steps: readonly CompiledProbeStep[],
  startVars: ReadonlyMap<string, unknown>,
  boundaryTuples: readonly ProjectedBoundaryTuple[],
  totalAtoms: number,
  budget?: ResourceAccount
): FastProbeOutcome => {
  const scratch = makeProbeScratch(steps);
  const current = new Map<string, unknown>(startVars);
  const matchedRest = new Array<readonly unknown[]>(split.restAtoms.length);
  const out: SlottedRow[] = [];
  let activeSubSlots: readonly number[] = [];

  for (const seed of boundaryTuples) {
    activeSubSlots = seed.subSlots;
    for (let i = 0; i < split.boundaryVars.length; i += 1) {
      current.set(split.boundaryVars[i] as string, seed.proj[i]);
    }
    const limitErr = walkCompiledProbeSteps(
      steps,
      scratch,
      current,
      () => {
        out.push({
          slots: buildMergedSlots(
            split,
            activeSubSlots,
            matchedRest,
            totalAtoms
          ),
          vars: new Map(current),
        });
        return budget?.chargeSlots(current.size || 1, 1);
      },
      matchedRest,
      budget
    );
    if (limitErr !== undefined) {
      return { error: limitErr, rows: [] };
    }
  }
  if (out.length > 1) {
    out.sort((a, b) => compareSlotVectors(a.slots, b.slots));
  }
  return { rows: out.map((entry) => entry.vars) };
};

interface SemiJoinSplit {
  readonly boundaryVars: readonly string[];
  readonly hasPrivateKeepVar: boolean;
  readonly restAtoms: readonly PlanJoinAtom[];
  readonly restIndices: readonly number[];
  readonly subAtoms: readonly PlanJoinAtom[];
  readonly subIndices: readonly number[];
}

const collectLocalComponent = (
  atoms: readonly PlanJoinAtom[],
  localVars: ReadonlySet<string>
): ReadonlySet<number> => {
  const seed = localVars.values().next().value as string;
  const subSet = new Set<number>();
  const frontier = new Set<string>([seed]);
  const expanded = new Set<string>();
  while (frontier.size > 0) {
    const nextVar = frontier.values().next().value as string;
    frontier.delete(nextVar);
    expanded.add(nextVar);
    for (let i = 0; i < atoms.length; i += 1) {
      const atom = atoms[i] as PlanJoinAtom;
      if (!atom.vars.has(nextVar) || subSet.has(i)) {
        continue;
      }
      subSet.add(i);
      for (const other of atom.vars.keys()) {
        if (localVars.has(other) && !expanded.has(other)) {
          frontier.add(other);
        }
      }
    }
  }
  return subSet;
};

const extractBoundaryVars = (
  subAtoms: readonly PlanJoinAtom[],
  restVars: ReadonlySet<string>,
  startVars: ReadonlyMap<string, unknown>,
  keepVars: ReadonlySet<string>,
  localVars: ReadonlySet<string>
): {
  readonly boundaryVars: readonly string[];
  readonly hasPrivateKeepVar: boolean;
} => {
  const boundarySet = new Set<string>();
  let hasPrivateKeepVar = false;
  for (const atom of subAtoms) {
    for (const name of atom.vars.keys()) {
      if (startVars.has(name) || localVars.has(name)) {
        continue;
      }
      if (restVars.has(name) || keepVars.has(name)) {
        boundarySet.add(name);
        if (keepVars.has(name) && !restVars.has(name)) {
          hasPrivateKeepVar = true;
        }
      }
    }
  }
  return { boundaryVars: [...boundarySet], hasPrivateKeepVar };
};

const findSemiJoinSplit = (
  atoms: readonly PlanJoinAtom[],
  startVars: ReadonlyMap<string, unknown>,
  keepVars: ReadonlySet<string>
): SemiJoinSplit | undefined => {
  const localVars = new Set<string>();
  for (const atom of atoms) {
    for (const name of atom.vars.keys()) {
      if (!(keepVars.has(name) || startVars.has(name))) {
        localVars.add(name);
      }
    }
  }
  if (localVars.size === 0) {
    return undefined;
  }
  const subSet = collectLocalComponent(atoms, localVars);
  if (subSet.size === 0 || subSet.size === atoms.length) {
    return undefined;
  }
  const subAtoms: PlanJoinAtom[] = [];
  const subIndices: number[] = [];
  const restAtoms: PlanJoinAtom[] = [];
  const restIndices: number[] = [];
  const restVars = new Set<string>();
  for (let i = 0; i < atoms.length; i += 1) {
    const atom = atoms[i] as PlanJoinAtom;
    if (subSet.has(i)) {
      subAtoms.push(atom);
      subIndices.push(i);
    } else {
      restAtoms.push(atom);
      restIndices.push(i);
      for (const name of atom.vars.keys()) {
        restVars.add(name);
      }
    }
  }
  const { boundaryVars, hasPrivateKeepVar } = extractBoundaryVars(
    subAtoms,
    restVars,
    startVars,
    keepVars,
    localVars
  );
  return {
    boundaryVars,
    hasPrivateKeepVar,
    restAtoms,
    restIndices,
    subAtoms,
    subIndices,
  };
};

const seedVarsFromRow = (
  startVars: ReadonlyMap<string, unknown>,
  boundaryVars: readonly string[],
  row: ReadonlyMap<string, unknown>
): Map<string, unknown> => {
  const out = new Map<string, unknown>(startVars);
  for (const v of boundaryVars) {
    out.set(v, row.get(v));
  }
  return out;
};

const runRestFirstSemiJoin = (
  split: SemiJoinSplit,
  planR: readonly number[],
  startVars: ReadonlyMap<string, unknown>,
  budget?: ResourceAccount
): FastProbeOutcome => {
  const restRes = executeOrderedProbeJoin(
    split.restAtoms,
    planR,
    startVars,
    budget
  );
  if (restRes.error !== undefined || restRes.rows.length === 0) {
    return restRes;
  }
  const seedTemplate = seedVarsFromRow(
    startVars,
    split.boundaryVars,
    restRes.rows[0] as ReadonlyMap<string, unknown>
  );
  const stepsS = compileProbeSteps(
    split.subAtoms,
    orderJoinAtoms(split.subAtoms, seedTemplate).order,
    seedTemplate
  );
  const scratchS = makeProbeScratch(stepsS);
  const memo = new Map<string, boolean>();
  const kept: ReadonlyMap<string, unknown>[] = [];
  for (const row of restRes.rows) {
    const key = fastTupleKey(split.boundaryVars.map((v) => row.get(v)));
    let ok = memo.get(key);
    if (ok === undefined) {
      const probeVars = seedVarsFromRow(startVars, split.boundaryVars, row);
      const witness = hasCompiledWitness(stepsS, scratchS, probeVars, budget);
      if (witness.error !== undefined) {
        return { error: witness.error, rows: [] };
      }
      ok = witness.found;
      memo.set(key, ok);
      const slotErr = budget?.chargeSlots(split.boundaryVars.length || 1, 1);
      if (slotErr !== undefined) {
        return { error: slotErr, rows: [] };
      }
    }
    if (ok) {
      kept.push(row);
    }
  }
  return { rows: kept };
};

/** Executes a query `joinBlock` via Yannakakis existential semi-join projection pushdown when local-only variables split the join graph. Returns `undefined` if not applicable. */
const tryExecuteSemiJoinBlock = (
  atoms: readonly PlanJoinAtom[],
  startVars: ReadonlyMap<string, unknown>,
  keepVars: ReadonlySet<string>,
  budget?: ResourceAccount
): FastProbeOutcome | undefined => {
  if (atoms.length < 2) {
    return undefined;
  }
  const split = findSemiJoinSplit(atoms, startVars, keepVars);
  if (
    split === undefined ||
    isUnanchoredCycle(split.subAtoms, startVars) ||
    isUnanchoredCycle(split.restAtoms, startVars)
  ) {
    return undefined;
  }
  const planS = orderJoinAtoms(split.subAtoms, startVars);
  if (split.boundaryVars.length === 0) {
    const stepsS = compileProbeSteps(split.subAtoms, planS.order, startVars);
    const witness = hasCompiledWitness(
      stepsS,
      makeProbeScratch(stepsS),
      new Map(startVars),
      budget
    );
    if (witness.error !== undefined) {
      return { error: witness.error, rows: [] };
    }
    if (!witness.found) {
      return { rows: [] };
    }
    const planR = orderJoinAtoms(split.restAtoms, startVars);
    return executeOrderedProbeJoin(
      split.restAtoms,
      planR.order,
      startVars,
      budget
    );
  }
  const planR = orderJoinAtoms(split.restAtoms, startVars);
  const allSubAfterRest =
    (split.subIndices[0] as number) > (split.restIndices.at(-1) as number);
  if (!split.hasPrivateKeepVar && planR.estimatedCost < planS.estimatedCost) {
    return allSubAfterRest
      ? runRestFirstSemiJoin(split, planR.order, startVars, budget)
      : undefined;
  }
  const stepsS = compileProbeSteps(split.subAtoms, planS.order, startVars);
  const projected = executeProjectedProbeSteps(
    split.subAtoms,
    stepsS,
    startVars,
    split.boundaryVars,
    budget
  );
  if (projected.error !== undefined) {
    return { error: projected.error, rows: [] };
  }
  if (projected.tuples.length === 0) {
    return { rows: [] };
  }
  const sampleSeed = (projected.tuples[0] as ProjectedBoundaryTuple).proj;
  const seedTemplate = new Map<string, unknown>(startVars);
  for (let i = 0; i < split.boundaryVars.length; i += 1) {
    seedTemplate.set(split.boundaryVars[i] as string, sampleSeed[i]);
  }
  const stepsR = compileProbeSteps(
    split.restAtoms,
    orderJoinAtoms(split.restAtoms, seedTemplate).order,
    seedTemplate
  );
  return executeSeededProbeSteps(
    split,
    stepsR,
    startVars,
    projected.tuples,
    atoms.length,
    budget
  );
};

/** Executes a contiguous positive `joinBlock` via existential semi-join (when `projectedOutputs` is set), WCOJ for unanchored cycles, or DP-ordered nested-probe join with adaptive plan caching. */
export const executeJoinBlockSync = (
  atoms: readonly WcojJoinAtom[],
  body: readonly Literal[],
  blockEnd: number,
  startVars: ReadonlyMap<string, unknown>,
  planCache: AdaptivePlanCache,
  projectedOutputs?: ReadonlySet<string>,
  budget?: ResourceAccount
): FastProbeOutcome => {
  if (projectedOutputs !== undefined) {
    const keepVars = new Set<string>(projectedOutputs);
    for (let i = blockEnd; i < body.length; i += 1) {
      for (const name of termVariables(body[i])) {
        keepVars.add(name);
      }
    }
    const semi = tryExecuteSemiJoinBlock(atoms, startVars, keepVars, budget);
    if (semi !== undefined) {
      return semi;
    }
  }
  if (isUnanchoredCycle(atoms, startVars)) {
    return orderedJoinMatches(atoms, startVars, budget);
  }
  const planKey = startVars.size === 0 ? buildJoinPlanKey(atoms) : undefined;
  const counts = atoms.map((a) => a.rows.size);
  let order =
    planKey === undefined ? undefined : planCache.get(planKey, counts);
  if (order === undefined) {
    order = orderJoinAtoms(atoms, startVars).order;
    if (planKey !== undefined) {
      planCache.set(planKey, order, counts);
    }
  }
  return executeOrderedProbeJoin(atoms, order, startVars, budget);
};
