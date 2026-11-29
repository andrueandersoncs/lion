/**
 * Out-of-core semi-join query pushdown for paged `RelationSpine` relations.
 *
 * Instead of hydrating entire spilled relations into RAM via
 * `ensureSpinesHydrated`, inspects compiled query bodies and pushes:
 *   1. Static ground column filters (`["big", "k1", "?v"]`)
 *   2. Equality / membership filters (`["=", "?k", "k1"]`, `["in", "?k", [...]]`)
 *   3. Join keys flowing from in-memory base relations (`["small", "?k"]`)
 *   4. Multi-hop join keys flowing from earlier pushed-down spilled atoms
 * directly into `LsmSpine.lookup(positions, values)` (O(log N + K) Prolly
 * block reads per probe), keeping `database.hydratedSpines` untouched.
 */
import { Effect } from "effect";
import type { LogicError } from "@/errors/evaluation";
import { headsOf, type Literal } from "@/logic/compile";
import type { LogicDatabase, RelationSpine } from "@/logic/database";
import { Model, type Tuple, TupleSet } from "@/logic/model";
import { mentioned } from "@/logic/strata";
import {
  Atom,
  isForm,
  isGroundValue,
  LogicVariable,
  valueKey,
} from "@/logic/terms";

const MAX_PUSHDOWN_PROBES = 256;

const addValueBinding = (
  bindings: Map<string, Map<string, unknown>>,
  name: string,
  value: unknown
): void => {
  let bucket = bindings.get(name);
  if (bucket === undefined) {
    bucket = new Map();
    bindings.set(name, bucket);
  }
  bucket.set(valueKey(value), value);
};

const ensureBindingKey = (
  bindings: Map<string, Map<string, unknown>>,
  name: string
): void => {
  if (!bindings.has(name)) {
    bindings.set(name, new Map());
  }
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

const seedBindingsFromAtom = (
  database: LogicDatabase,
  derivedNames: ReadonlySet<string>,
  atom: Atom,
  bindings: Map<string, Map<string, unknown>>
): void => {
  const name = atom.relation.name;
  if (
    derivedNames.has(name) ||
    (database.spines.has(name) && !database.hydratedSpines.has(name))
  ) {
    return;
  }
  const rows = database.facts.get(name);
  if (rows === undefined) {
    return;
  }
  for (const arg of atom.args) {
    if (arg instanceof LogicVariable && !arg.name.startsWith("_")) {
      ensureBindingKey(bindings, arg.name);
    }
  }
  for (const tuple of rows.values()) {
    if (!tupleMatchesGroundArgs(atom, tuple)) {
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

const seedBindingsFromConstraint = (
  lit: Literal,
  bindings: Map<string, Map<string, unknown>>
): void => {
  if (isForm(lit, "=") && lit.parts.length === 2) {
    const [a, b] = lit.parts;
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
    ensureBindingKey(bindings, lit.parts[0].name);
    for (const item of lit.parts[1]) {
      addValueBinding(bindings, lit.parts[0].name, item);
    }
  }
};

const seedBindingsFromLiteral = (
  database: LogicDatabase,
  derivedNames: ReadonlySet<string>,
  lit: Literal,
  bindings: Map<string, Map<string, unknown>>
): void => {
  if (lit instanceof Atom) {
    seedBindingsFromAtom(database, derivedNames, lit, bindings);
  } else {
    seedBindingsFromConstraint(lit, bindings);
  }
};

interface ProbePlan {
  readonly positions: readonly number[];
  readonly probes: readonly (readonly unknown[])[];
}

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
      const candidates = [...(bindings.get(arg.name)?.values() ?? [])];
      if (candidates.length === 0) {
        return { positions: [i], probes: [] };
      }
      if (totalProbes * candidates.length <= MAX_PUSHDOWN_PROBES) {
        positions.push(i);
        columnChoices.push(candidates);
        totalProbes *= candidates.length;
      }
    }
  }

  if (positions.length === 0) {
    return undefined;
  }

  let probes: unknown[][] = [[]];
  for (const choices of columnChoices) {
    const next: unknown[][] = [];
    for (const prefix of probes) {
      for (const choice of choices) {
        next.push([...prefix, choice]);
      }
    }
    probes = next;
  }
  return { positions, probes };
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

const harvestBindingsFromTuples = (
  atom: Atom,
  tuples: readonly Tuple[],
  bindings: Map<string, Map<string, unknown>>
): void => {
  for (const arg of atom.args) {
    if (arg instanceof LogicVariable && !arg.name.startsWith("_")) {
      ensureBindingKey(bindings, arg.name);
    }
  }
  for (const tuple of tuples) {
    for (let i = 0; i < atom.args.length; i += 1) {
      const arg = atom.args[i];
      if (arg instanceof LogicVariable && !arg.name.startsWith("_")) {
        addValueBinding(bindings, arg.name, tuple[i]);
      }
    }
  }
};

const executeSpilledAtom = (
  database: LogicDatabase,
  atom: Atom,
  spine: RelationSpine,
  plan: ProbePlan,
  facts: Map<string, TupleSet>,
  bindings: Map<string, Map<string, unknown>>
): Effect.Effect<void, LogicError> =>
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
  });

interface PendingSpilledAtom {
  readonly atom: Atom;
  readonly spine: RelationSpine;
}

const partitionBodyLiterals = (
  database: LogicDatabase,
  derivedNames: ReadonlySet<string>,
  body: readonly Literal[]
):
  | {
      readonly bindings: Map<string, Map<string, unknown>>;
      readonly pending: readonly PendingSpilledAtom[];
    }
  | undefined => {
  const pending: PendingSpilledAtom[] = [];
  const bindings = new Map<string, Map<string, unknown>>();
  for (const lit of body) {
    if (!(lit instanceof Atom)) {
      const blocks = [...mentioned(lit)].some(
        (rel) =>
          database.spines.has(rel.name) &&
          !database.hydratedSpines.has(rel.name)
      );
      if (blocks) {
        return undefined;
      }
      seedBindingsFromLiteral(database, derivedNames, lit, bindings);
      continue;
    }
    const name = lit.relation.name;
    const spine = database.spines.get(name);
    if (spine === undefined || database.hydratedSpines.has(name)) {
      seedBindingsFromLiteral(database, derivedNames, lit, bindings);
      continue;
    }
    if (derivedNames.has(name)) {
      return undefined;
    }
    pending.push({ atom: lit, spine });
  }
  return { bindings, pending };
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
    while (remaining.length > 0) {
      const nextRemaining: PendingSpilledAtom[] = [];
      let progressed = false;
      for (const item of remaining) {
        const plan = buildProbePlan(item.atom, partitioned.bindings);
        if (plan === undefined) {
          nextRemaining.push(item);
          continue;
        }
        yield* executeSpilledAtom(
          database,
          item.atom,
          item.spine,
          plan,
          facts,
          partitioned.bindings
        );
        progressed = true;
      }
      if (!progressed) {
        return false;
      }
      remaining = nextRemaining;
    }
    return true;
  });

/**
 * Attempts to construct a scoped `Model` for `bodies` by pushing ground,
 * equality, and semi-join lookups directly into `RelationSpine` without
 * hydrating full relations. Returns `undefined` if full hydration is needed.
 */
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
        lit instanceof Atom &&
        database.spines.has(lit.relation.name) &&
        !database.hydratedSpines.has(lit.relation.name)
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
