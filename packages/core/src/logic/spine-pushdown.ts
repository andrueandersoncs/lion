/**
 * Out-of-core semi-join query pushdown, dynamic join-filter min/max range pushdown into `LsmSpine` zone maps, and `EmptyResultPullup` without hydrating full relations.
 */

import { Effect } from "effect";
import type { LogicError } from "@/errors/evaluation";
import { headsOf, type Literal } from "@/logic/compile";
import type { LogicDatabase, RelationSpine } from "@/logic/database";
import { Model, type Tuple, TupleSet } from "@/logic/model";
import {
  isRangeBoundsEmpty,
  parseComparisonBound,
  type RangeBounds,
  tightenRangeBounds,
} from "@/logic/range-index";
import { probeBudgetFits, zoneMayOverlap } from "@/logic/spine-kernel";
import { mentioned } from "@/logic/strata";
import {
  Atom,
  compareValues,
  getMapMap,
  isForm,
  isGroundValue,
  LogicVariable,
  valueKey,
} from "@/logic/terms";
import { isNumber, type LionNumber, toNearest } from "@/numbers/exact";

interface ProbePlan {
  readonly positions: readonly number[];
  readonly probes: readonly (readonly unknown[])[];
}

interface RangeProbePlan {
  readonly max: number | undefined;
  readonly min: number | undefined;
  readonly position: number;
}

interface PendingSpilledAtom {
  readonly atom: Atom;
  readonly spine: RelationSpine;
}

interface MutableRangeBounds {
  hasLower: boolean;
  hasUpper: boolean;
  kind: "number" | "string";
  lower: unknown;
  lowerInclusive: boolean;
  position: number;
  upper: unknown;
  upperInclusive: boolean;
}

const MAX_PUSHDOWN_PROBES: number = 256;

const EMPTY_VARS: ReadonlyMap<string, unknown> = new Map();

/** Tail-recursive helper computing the Cartesian product of remaining column choices. */
const expandProbesLoop = (
  columnChoices: readonly (readonly unknown[])[],
  __init_idx: number,
  __init_acc: readonly (readonly unknown[])[]
): readonly (readonly unknown[])[] => {
  let idx = __init_idx;
  let acc = __init_acc;
  while (true) {
    if (idx >= columnChoices.length) {
      return acc;
    }
    const choices = columnChoices.at(idx) ?? [];
    const next = acc.flatMap((prefix) =>
      choices.map((choice) => [...prefix, choice])
    );
    [idx, acc] = [idx + 1, next];
  }
};

/** Computes the Cartesian product of per-column candidate choices for spine lookup probes. */
const expandProbes = (
  columnChoices: readonly (readonly unknown[])[]
): readonly (readonly unknown[])[] => expandProbesLoop(columnChoices, 0, [[]]);

const isSpilledSpine = (database: LogicDatabase, name: string): boolean =>
  database.spines.has(name) && !database.hydratedSpines.has(name);

const addValueBinding = (
  bindings: Map<string, Map<string, unknown>>,
  name: string,
  value: unknown
): void => {
  getMapMap(bindings, name).set(valueKey(value), value);
};

const tupleMatchesGroundArgs = (atom: Atom, tuple: Tuple): boolean => {
  for (let i = 0; i < atom.args.length; i += 1) {
    const arg = atom.args[i];
    if (isGroundValue(arg) && valueKey(arg) !== valueKey(tuple[i])) {
      return false;
    }
  }
  return true;
};

const tupleMatchesBindings = (
  atom: Atom,
  tuple: Tuple,
  bindings: ReadonlyMap<string, ReadonlyMap<string, unknown>>
): boolean => {
  for (let i = 0; i < atom.args.length; i += 1) {
    const arg = atom.args[i];
    if (arg instanceof LogicVariable && bindings.has(arg.name)) {
      const allowed = bindings.get(arg.name);
      if (allowed !== undefined && !allowed.has(valueKey(tuple[i]))) {
        return false;
      }
    }
  }
  return true;
};

const harvestBindingsFromTuples = (
  atom: Atom,
  tuples: Iterable<Tuple>,
  bindings: Map<string, Map<string, unknown>>,
  checkGround = false
): void => {
  for (const arg of atom.args) {
    if (arg instanceof LogicVariable && !arg.name.startsWith("_")) {
      getMapMap(bindings, arg.name);
    }
  }
  for (const tuple of tuples) {
    if (checkGround && !tupleMatchesGroundArgs(atom, tuple)) {
      continue;
    }
    for (let i = 0; i < atom.args.length; i += 1) {
      const arg = atom.args[i];
      if (arg instanceof LogicVariable && !arg.name.startsWith("_")) {
        addValueBinding(bindings, arg.name, tuple[i]);
      }
    }
  }
};

const seedBindingsFromAtom = (
  database: LogicDatabase,
  derivedNames: ReadonlySet<string>,
  atom: Atom,
  bindings: Map<string, Map<string, unknown>>
): void => {
  const name = atom.relation.name;
  if (derivedNames.has(name) || isSpilledSpine(database, name)) {
    return;
  }
  const rows = database.facts.get(name);
  if (rows !== undefined) {
    harvestBindingsFromTuples(atom, rows.values(), bindings, true);
  }
};

const seedRangeConstraint = (
  lit: Literal,
  varUniverse: ReadonlyMap<string, number>,
  ranges: Map<string, MutableRangeBounds>
): void => {
  const parsed = parseComparisonBound(lit, varUniverse, EMPTY_VARS);
  if (parsed === undefined || parsed.kind !== "number") {
    return;
  }
  let cur = ranges.get(parsed.varName);
  if (cur === undefined) {
    cur = {
      hasLower: false,
      hasUpper: false,
      kind: "number",
      lower: undefined,
      lowerInclusive: false,
      position: 0,
      upper: undefined,
      upperInclusive: false,
    };
    ranges.set(parsed.varName, cur);
  }
  tightenRangeBounds(cur, parsed.op, parsed.boundVal);
};

const seedBindingsFromConstraint = (
  lit: Literal,
  bindings: Map<string, Map<string, unknown>>,
  varUniverse: ReadonlyMap<string, number>,
  ranges: Map<string, MutableRangeBounds>
): void => {
  if (isForm(lit, "=") && lit.parts.length === 2) {
    const a = lit.parts[0];
    const b = lit.parts[1];
    if (a instanceof LogicVariable && isGroundValue(b)) {
      addValueBinding(bindings, a.name, b);
    } else if (b instanceof LogicVariable && isGroundValue(a)) {
      addValueBinding(bindings, b.name, a);
    }
    return;
  }
  if (
    isForm(lit, "in") &&
    lit.parts.length === 2 &&
    lit.parts[0] instanceof LogicVariable &&
    Array.isArray(lit.parts[1]) &&
    lit.parts[1].every(isGroundValue)
  ) {
    const v = lit.parts[0];
    getMapMap(bindings, v.name);
    for (const item of lit.parts[1]) {
      addValueBinding(bindings, v.name, item);
    }
    return;
  }
  seedRangeConstraint(lit, varUniverse, ranges);
};

const valueFitsRange = (val: unknown, bounds: RangeBounds): boolean => {
  if (!isNumber(val)) {
    return false;
  }
  if (bounds.hasLower) {
    const cmpLo = compareValues(val, bounds.lower);
    if (cmpLo < 0 || (cmpLo === 0 && !bounds.lowerInclusive)) {
      return false;
    }
  }
  if (bounds.hasUpper) {
    const cmpHi = compareValues(val, bounds.upper);
    if (cmpHi > 0 || (cmpHi === 0 && !bounds.upperInclusive)) {
      return false;
    }
  }
  return true;
};

const computeNumericEnvelope = (
  valMap: ReadonlyMap<string, unknown>
): { readonly max: unknown; readonly min: unknown } | undefined => {
  let minVal = undefined as unknown;
  let maxVal = undefined as unknown;
  for (const v of valMap.values()) {
    if (!isNumber(v)) {
      return undefined;
    }
    if (minVal === undefined || compareValues(v, minVal) < 0) {
      minVal = v;
    }
    if (maxVal === undefined || compareValues(v, maxVal) > 0) {
      maxVal = v;
    }
  }
  if (minVal === undefined || maxVal === undefined) {
    return undefined;
  }
  return { max: maxVal, min: minVal };
};

const pruneAndTightenVar = (
  name: string,
  valMap: Map<string, unknown>,
  ranges: Map<string, MutableRangeBounds>
): boolean => {
  const existingRange = ranges.get(name);
  if (existingRange !== undefined && existingRange.kind === "number") {
    for (const [k, v] of [...valMap.entries()]) {
      if (!valueFitsRange(v, existingRange)) {
        valMap.delete(k);
      }
    }
  }
  if (valMap.size === 0) {
    return true;
  }
  const env = computeNumericEnvelope(valMap);
  if (env === undefined) {
    return false;
  }
  let cur = ranges.get(name);
  if (cur === undefined) {
    cur = {
      hasLower: false,
      hasUpper: false,
      kind: "number",
      lower: undefined,
      lowerInclusive: false,
      position: 0,
      upper: undefined,
      upperInclusive: false,
    };
    ranges.set(name, cur);
  }
  tightenRangeBounds(cur, "number/greaterThanOrEqualTo", env.min);
  tightenRangeBounds(cur, "number/lessThanOrEqualTo", env.max);
  return isRangeBoundsEmpty(cur);
};

/** Prunes existing bindings against numeric range constraints and pushes dynamic join-filter `[min, max]` envelopes from numeric bindings into `ranges`. Returns true if any constraint becomes empty (`EmptyResultPullup`). */
const deriveJoinRangeEnvelopes = (
  bindings: Map<string, Map<string, unknown>>,
  ranges: Map<string, MutableRangeBounds>
): boolean => {
  for (const r of ranges.values()) {
    if (isRangeBoundsEmpty(r)) {
      return true;
    }
  }
  for (const [name, valMap] of bindings) {
    if (pruneAndTightenVar(name, valMap, ranges)) {
      return true;
    }
  }
  return false;
};

/** Returns true when `spine.columnZoneBounds` proves via `zoneMayOverlap` that no tuple in `spine` can satisfy `atom`'s ground numeric args or dynamic/explicit numeric `ranges` (`EmptyResultPullup`). */
const atomDisjointFromZoneMaps = (
  atom: Atom,
  spine: RelationSpine,
  ranges: ReadonlyMap<string, RangeBounds>
): boolean => {
  if (spine.columnZoneBounds === undefined) {
    return false;
  }
  for (let i = 0; i < atom.args.length; i += 1) {
    const arg = atom.args[i];
    const zm = spine.columnZoneBounds(i);
    if (zm === undefined) {
      continue;
    }
    if (isGroundValue(arg) && isNumber(arg)) {
      const pt = toNearest(arg);
      if (!zoneMayOverlap(zm.min, zm.max, pt, pt)) {
        return true;
      }
      continue;
    }
    if (arg instanceof LogicVariable) {
      const r = ranges.get(arg.name);
      if (r === undefined || r.kind !== "number") {
        continue;
      }
      const qMin = r.hasLower
        ? toNearest(r.lower as LionNumber)
        : Number.NEGATIVE_INFINITY;
      const qMax = r.hasUpper
        ? toNearest(r.upper as LionNumber)
        : Number.POSITIVE_INFINITY;
      if (!zoneMayOverlap(zm.min, zm.max, qMin, qMax)) {
        return true;
      }
    }
  }
  return false;
};

const buildProbePlan = (
  atom: Atom,
  bindings: ReadonlyMap<string, ReadonlyMap<string, unknown>>
): ProbePlan | undefined => {
  const positions: number[] = [];
  const columnChoices: (readonly unknown[])[] = [];
  let totalProbes = 1;
  for (let i = 0; i < atom.args.length; i += 1) {
    const arg = atom.args[i];
    if (isGroundValue(arg)) {
      positions.push(i);
      columnChoices.push([arg]);
    } else if (arg instanceof LogicVariable && bindings.has(arg.name)) {
      const boundMap = bindings.get(arg.name);
      const candidates = boundMap === undefined ? [] : [...boundMap.values()];
      if (candidates.length === 0) {
        return { positions: [i], probes: [] };
      }
      if (
        probeBudgetFits(totalProbes, candidates.length, MAX_PUSHDOWN_PROBES)
      ) {
        positions.push(i);
        columnChoices.push(candidates);
        totalProbes *= candidates.length;
      }
    }
  }
  if (positions.length === 0) {
    return undefined;
  }
  return { positions, probes: expandProbes(columnChoices) };
};

/** Selects the best numeric column range bound (from explicit/monotone predicates or dynamic join-filter `[min, max]` envelopes) for `spine.rangeLookup`. */
const buildRangeProbePlan = (
  atom: Atom,
  spine: RelationSpine,
  ranges: ReadonlyMap<string, RangeBounds>
): RangeProbePlan | undefined => {
  if (spine.rangeLookup === undefined) {
    return undefined;
  }
  let best = undefined as RangeProbePlan | undefined;
  let bestBoth = false;
  for (let i = 0; i < atom.args.length; i += 1) {
    const arg = atom.args[i];
    if (!(arg instanceof LogicVariable)) {
      continue;
    }
    const r = ranges.get(arg.name);
    if (r === undefined || r.kind !== "number" || !(r.hasLower || r.hasUpper)) {
      continue;
    }
    const both = r.hasLower && r.hasUpper;
    if (best === undefined || (both && !bestBoth)) {
      const minNum = r.hasLower ? toNearest(r.lower as LionNumber) : undefined;
      const maxNum = r.hasUpper ? toNearest(r.upper as LionNumber) : undefined;
      best = { max: maxNum, min: minNum, position: i };
      bestBoth = both;
    }
  }
  return best;
};

const recordTuplesIntoFacts = (
  database: LogicDatabase,
  facts: Map<string, TupleSet>,
  relationName: string,
  matched: readonly Tuple[]
): void => {
  let set = facts.get(relationName);
  if (set === undefined || set === database.facts.get(relationName)) {
    set = new TupleSet();
    facts.set(relationName, set);
  }
  for (const tuple of matched) {
    set.add(tuple);
  }
};

const executeSpilledAtom = (
  database: LogicDatabase,
  atom: Atom,
  spine: RelationSpine,
  plan: ProbePlan,
  facts: Map<string, TupleSet>,
  bindings: Map<string, Map<string, unknown>>
): Effect.Effect<number, LogicError> =>
  Effect.gen(function* () {
    const collected: Tuple[] = [];
    for (const probe of plan.probes) {
      const matched = yield* spine.lookup(plan.positions, probe);
      for (const tuple of matched) {
        collected.push(tuple);
      }
    }
    recordTuplesIntoFacts(database, facts, atom.relation.name, collected);
    harvestBindingsFromTuples(atom, collected, bindings);
    return collected.length;
  });

const executeSpilledRangeAtom = (
  database: LogicDatabase,
  atom: Atom,
  spine: RelationSpine,
  plan: RangeProbePlan,
  facts: Map<string, TupleSet>,
  bindings: Map<string, Map<string, unknown>>
): Effect.Effect<number, LogicError> =>
  Effect.gen(function* () {
    if (spine.rangeLookup === undefined) {
      return 0;
    }
    const rawMatched = yield* spine.rangeLookup(
      plan.position,
      plan.min,
      plan.max
    );
    const collected: Tuple[] = [];
    for (const tuple of rawMatched) {
      if (
        tupleMatchesGroundArgs(atom, tuple) &&
        tupleMatchesBindings(atom, tuple, bindings)
      ) {
        collected.push(tuple);
      }
    }
    recordTuplesIntoFacts(database, facts, atom.relation.name, collected);
    harvestBindingsFromTuples(atom, collected, bindings);
    return collected.length;
  });

const collectBodyVars = (body: readonly Literal[]): Map<string, number> => {
  const vars = new Map([] as readonly (readonly [string, number])[]);
  for (const lit of body) {
    if (!(lit instanceof Atom)) {
      continue;
    }
    for (let i = 0; i < lit.args.length; i += 1) {
      const arg = lit.args[i];
      if (
        arg instanceof LogicVariable &&
        !arg.name.startsWith("_") &&
        !vars.has(arg.name)
      ) {
        vars.set(arg.name, i);
      }
    }
  }
  return vars;
};

const partitionBodyLiterals = (
  database: LogicDatabase,
  derivedNames: ReadonlySet<string>,
  body: readonly Literal[]
):
  | {
      readonly bindings: Map<string, Map<string, unknown>>;
      readonly pending: readonly PendingSpilledAtom[];
      readonly ranges: Map<string, MutableRangeBounds>;
    }
  | undefined => {
  const pending: PendingSpilledAtom[] = [];
  const bindings = new Map(
    [] as readonly (readonly [string, Map<string, unknown>])[]
  );
  const ranges = new Map(
    [] as readonly (readonly [string, MutableRangeBounds])[]
  );
  const varUniverse = collectBodyVars(body);
  for (const lit of body) {
    if (!(lit instanceof Atom)) {
      if (
        [...mentioned(lit)].some((rel) => isSpilledSpine(database, rel.name))
      ) {
        return undefined;
      }
      seedBindingsFromConstraint(lit, bindings, varUniverse, ranges);
      continue;
    }
    const name = lit.relation.name;
    const spine = database.spines.get(name);
    if (spine === undefined || database.hydratedSpines.has(name)) {
      seedBindingsFromAtom(database, derivedNames, lit, bindings);
      continue;
    }
    if (derivedNames.has(name)) {
      return undefined;
    }
    pending.push({ atom: lit, spine });
  }
  return { bindings, pending, ranges };
};

const recordEmptySpilled = (
  database: LogicDatabase,
  facts: Map<string, TupleSet>,
  items: readonly PendingSpilledAtom[]
): void => {
  for (const item of items) {
    recordTuplesIntoFacts(database, facts, item.atom.relation.name, []);
  }
};

const pushdownBody = (
  database: LogicDatabase,
  derivedNames: ReadonlySet<string>,
  body: readonly Literal[],
  facts: Map<string, TupleSet>
): Effect.Effect<boolean, LogicError> =>
  Effect.gen(function* () {
    const partitioned = partitionBodyLiterals(database, derivedNames, body);
    if (partitioned === undefined) {
      return false;
    }
    let remaining = partitioned.pending;
    if (deriveJoinRangeEnvelopes(partitioned.bindings, partitioned.ranges)) {
      recordEmptySpilled(database, facts, remaining);
      return true;
    }
    while (remaining.length > 0) {
      const nextRemaining: PendingSpilledAtom[] = [];
      let progressed = false;
      for (const item of remaining) {
        if (
          atomDisjointFromZoneMaps(item.atom, item.spine, partitioned.ranges)
        ) {
          recordEmptySpilled(database, facts, remaining);
          return true;
        }
        const plan = buildProbePlan(item.atom, partitioned.bindings);
        if (plan !== undefined) {
          const matchedCount = yield* executeSpilledAtom(
            database,
            item.atom,
            item.spine,
            plan,
            facts,
            partitioned.bindings
          );
          if (
            matchedCount === 0 ||
            deriveJoinRangeEnvelopes(partitioned.bindings, partitioned.ranges)
          ) {
            recordEmptySpilled(database, facts, remaining);
            return true;
          }
          progressed = true;
          continue;
        }
        const rangePlan = buildRangeProbePlan(
          item.atom,
          item.spine,
          partitioned.ranges
        );
        if (rangePlan !== undefined) {
          const matchedCount = yield* executeSpilledRangeAtom(
            database,
            item.atom,
            item.spine,
            rangePlan,
            facts,
            partitioned.bindings
          );
          if (
            matchedCount === 0 ||
            deriveJoinRangeEnvelopes(partitioned.bindings, partitioned.ranges)
          ) {
            recordEmptySpilled(database, facts, remaining);
            return true;
          }
          progressed = true;
          continue;
        }
        nextRemaining.push(item);
      }
      if (!progressed) {
        return false;
      }
      remaining = nextRemaining;
    }
    return true;
  });

/** Attempts to construct a scoped `Model` for `bodies` by pushing ground, equality, semi-join, and dynamic join-filter min/max range lookups directly into `RelationSpine` zone maps with `EmptyResultPullup` without hydrating full relations. */
export const tryBuildSpilledPushdownModel = (
  database: LogicDatabase,
  bodies: readonly (readonly Literal[])[]
): Effect.Effect<Model | undefined, LogicError> => {
  if (
    database.spines.size === 0 ||
    database.hydratedSpines.size >= database.spines.size
  ) {
    return Effect.succeed(undefined);
  }
  const derivedNames = new Set(
    database.rules.flatMap((rule) => headsOf(rule).map((h) => h.relation.name))
  );
  const hasAnySpilledAtom = bodies.some((body) =>
    body.some(
      (lit) =>
        lit instanceof Atom && isSpilledSpine(database, lit.relation.name)
    )
  );
  if (!hasAnySpilledAtom) {
    return Effect.succeed(undefined);
  }
  return Effect.gen(function* () {
    const facts = new Map<string, TupleSet>(database.facts);
    for (const body of bodies) {
      const ok = yield* pushdownBody(database, derivedNames, body, facts);
      if (!ok) {
        return undefined;
      }
    }
    return new Model(facts, database.rules);
  });
};
