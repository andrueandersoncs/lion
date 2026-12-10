/**
 * Temporal model checker for safety, liveness, fairness, symmetry/CEGAR refinement, and CTL/LTL state-space exploration.
 */

import { Effect } from "effect";
import { mustReturn } from "@/errors/evaluation";
import { call } from "@/evaluation/special-forms/function";
import { lambdaOf } from "@/evaluation/special-forms/lambda";
import { compileQuery } from "@/logic/compile";
import { type LogicDatabase, queryDatabase } from "@/logic/database";
import {
  type BfsNode,
  bfsParents,
  buildTransitionAdj,
  checkGeneralLtl,
  computeEnabledSets,
  findFairAcceptingScc,
  isIndexList,
  isLtlSpec,
  isNonNegInt,
  isStringList,
  type LtlCheckResult,
  type LtlEdge,
  parseNegatedLtl,
  reconstructPath,
  shortestPath,
} from "@/logic/ltl";
import { checkOptionKeys } from "@/logic/query-options";
import {
  proveSymbolicLiveness,
  proveSymbolicRefinement,
  type SymbolicLivenessResult,
  type SymbolicRefinementResult,
} from "@/logic/symbolic-temporal";
import { refinementCountsValid } from "@/logic/temporal-kernel";
import {
  Atom,
  buildOf,
  canonicalizeScalarsets,
  isPlainObject,
  LogicVariable,
  nameOf,
  pushMap,
  type RelationInfo,
  relationOf,
  sameValue,
  show,
  valueKey,
} from "@/logic/terms";
import {
  type CanonicalEdgeTuple,
  encodeCanonicalEdge,
  optionsObjectError,
  parseCanonicalEdge,
  proofSpecError,
} from "@/logic/transition-spec";
import type { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluationError } from "@/types/evaluation";

export interface FairElimination {
  readonly action: string;
  readonly rule: "sf" | "wf";
  readonly size: number;
}

export interface LivenessCertificate {
  readonly actions: readonly string[];
  readonly checkedStates: number;
  readonly checkedTransitions: number;
  readonly edges: readonly (readonly [number, number, number])[];
  readonly initial: readonly number[];
  readonly kind: "liveness";
  readonly pIndices: readonly number[];
  readonly proved: true;
  readonly qIndices: readonly number[];
  readonly sccsEliminated: readonly FairElimination[];
  readonly sf: readonly string[];
  readonly stuttering: boolean;
  readonly wf: readonly string[];
}

export interface LivenessCounterexample {
  readonly cycle: readonly unknown[];
  readonly cycleActions: readonly string[];
  readonly kind: "deadlock" | "invariant" | "lasso";
  readonly prefix: readonly unknown[];
  readonly prefixActions: readonly string[];
}

export interface RefinementCertificate {
  readonly abstractEdgeKeys?: readonly string[];
  readonly abstractInitKeys?: readonly string[];
  readonly abstractSteps: number;
  readonly checkedStates: number;
  readonly checkedTransitions: number;
  readonly edges?: readonly (readonly [number, number])[];
  readonly initialChecked: number;
  readonly initialIndices?: readonly number[];
  readonly kind: "refinement";
  readonly mappedKeys?: readonly string[];
  readonly proved: true;
  readonly refines: true;
  readonly stutteringSteps: number;
}

export interface RefinementCounterexample {
  readonly abstractFrom: unknown;
  readonly abstractTo?: unknown;
  readonly action?: string;
  readonly from: unknown;
  readonly kind: "init" | "step";
  readonly to?: unknown;
  readonly trace: readonly unknown[];
}

export interface IndexedTransitionSystem {
  readonly edges: readonly IndexedEdge[];
  readonly initial: readonly number[];
  readonly pIndices: readonly number[];
  readonly qIndices: readonly number[];
  readonly states: readonly unknown[];
}

export interface IndexedLivenessOptions {
  readonly sf?: readonly string[];
  readonly stuttering?: boolean;
  readonly wf?: readonly string[];
}

interface FairGraphEnv {
  readonly adj: ReadonlyMap<number, readonly IndexedEdge[]>;
  readonly enabled: ReadonlyMap<string, ReadonlySet<number>>;
  readonly sf: readonly string[];
  readonly wf: readonly string[];
}

export interface TransitionStep {
  readonly action: string;
  readonly to: unknown;
}

interface ExploredGraph {
  readonly edges: readonly IndexedEdge[];
  readonly initial: readonly number[];
  readonly parents: ReadonlyMap<number, BfsNode>;
  readonly states: readonly unknown[];
}

interface StateInterner<Extra = undefined> {
  readonly extra: Extra[];
  readonly intern: (
    rawState: unknown,
    parent?: number,
    action?: string
  ) => Effect.Effect<number, EvaluationError>;
  readonly parents: Map<number, BfsNode>;
  readonly queue: number[];
  readonly states: unknown[];
}

interface FiniteLivenessCtx {
  readonly database: LogicDatabase;
  readonly explored: ExploredGraph;
  readonly sf: readonly string[];
  readonly spec: Record<string, unknown>;
  readonly stuttering: boolean;
  readonly symmetryReduced: boolean;
  readonly wf: readonly string[];
}

interface RefinementContext {
  readonly checkAbstractInit: (
    aState: unknown
  ) => Effect.Effect<boolean, EvaluationError>;
  readonly checkAbstractStep: (
    aFrom: unknown,
    aTo: unknown
  ) => Effect.Effect<boolean, EvaluationError>;
  readonly concreteSucc: (
    state: unknown
  ) => Effect.Effect<readonly TransitionStep[], EvaluationError>;
  readonly mapFn: unknown;
  readonly maxStates: number;
  readonly symmetry: unknown;
}

export type IndexedEdge = LtlEdge;

export type LivenessResult =
  | (LivenessCertificate & {
      readonly holds: true;
      readonly symmetryReduced?: boolean;
    })
  | {
      readonly checkedStates: number;
      readonly checkedTransitions: number;
      readonly counterexample?: LivenessCounterexample;
      readonly holds: false;
      readonly kind: "liveness";
      readonly proved: false;
      readonly symmetryReduced?: boolean;
      readonly vacuous?: boolean;
    };

export type RefinementResult =
  | RefinementCertificate
  | {
      readonly checkedStates: number;
      readonly checkedTransitions: number;
      readonly counterexample?: RefinementCounterexample;
      readonly kind: "refinement";
      readonly proved: false;
      readonly refines: false;
      readonly vacuous?: boolean;
    };

const DEFAULT_MAX_STATES = 10_000;

const STUTTER_ACTION = "stutter";

const findSccWitnessEdge = (
  action: string,
  members: ReadonlySet<number>,
  adj: ReadonlyMap<number, readonly IndexedEdge[]>
): IndexedEdge | undefined => {
  for (const u of members) {
    const edge = (adj.get(u) ?? []).find(
      (e) => e.action === action && e.from !== e.to && members.has(e.to)
    );
    if (edge !== undefined) {
      return edge;
    }
  }
  return undefined;
};

/** Constructs a concrete fair closed walk inside a fair SCC starting at `entry`. */
const buildFairCycleWalk = (
  entry: number,
  members: ReadonlySet<number>,
  env: FairGraphEnv
): {
  readonly actions: readonly string[];
  readonly nodes: readonly number[];
} => {
  if (members.size === 1) {
    const selfEdge = (env.adj.get(entry) ?? []).find((e) => e.to === entry);
    return { actions: [selfEdge?.action ?? STUTTER_ACTION], nodes: [entry] };
  }
  const walkNodes: number[] = [entry];
  const walkActions: string[] = [];
  let cursor = entry;
  const moveTo = (target: number) => {
    if (cursor === target) {
      return;
    }
    const seg = shortestPath(cursor, target, env.adj, members);
    walkNodes.push(...seg.nodes.slice(1));
    walkActions.push(...seg.actions);
    cursor = target;
  };
  for (const action of new Set([...env.wf, ...env.sf])) {
    const witnessEdge = findSccWitnessEdge(action, members, env.adj);
    if (witnessEdge !== undefined) {
      moveTo(witnessEdge.from);
      walkNodes.push(witnessEdge.to);
      walkActions.push(witnessEdge.action);
      cursor = witnessEdge.to;
      continue;
    }
    const en = env.enabled.get(action);
    const disabled = [...members].find((u) => !en?.has(u));
    if (disabled !== undefined) {
      moveTo(disabled);
    }
  }
  if (walkActions.length === 0) {
    const first = (env.adj.get(cursor) ?? []).find((e) => members.has(e.to));
    if (first !== undefined) {
      walkNodes.push(first.to);
      walkActions.push(first.action);
      cursor = first.to;
    }
  }
  moveTo(entry);
  if (walkNodes.length > 1 && walkNodes.at(-1) === entry) {
    walkNodes.pop();
  }
  return { actions: walkActions, nodes: walkNodes };
};

/** Core indexed Emerson-Lei liveness checker for `P ~> Q` under `WF`/`SF`. Pure, deterministic, zero-I/O, used by both `proof/liveness` and the trusted `checkLivenessCertificate` proof kernel. */
export const checkIndexedLeadsTo = (
  system: IndexedTransitionSystem,
  options: IndexedLivenessOptions = {}
): LivenessResult => {
  const wf = [...new Set(options.wf ?? [])];
  const sf = [...new Set(options.sf ?? [])];
  const stuttering = options.stuttering ?? true;
  const fullAdj = buildTransitionAdj(system.edges);
  const initParents = bfsParents(system.initial, fullAdj);
  const reachable = new Set(initParents.keys());
  const qSet = new Set(system.qIndices.filter((i) => reachable.has(i)));
  const pNotQ = system.pIndices.filter((i) => reachable.has(i) && !qSet.has(i));
  const notQ = new Set([...reachable].filter((i) => !qSet.has(i)));
  const pToNotQParents = bfsParents(pNotQ, fullAdj, notQ);
  const uSet = new Set(pToNotQParents.keys());
  const subAdj = new Map<number, IndexedEdge[]>();
  for (const u of uSet) {
    const out = (fullAdj.get(u) ?? []).filter((e) => uSet.has(e.to));
    if (stuttering && !out.some((e) => e.to === u)) {
      out.push({ action: STUTTER_ACTION, from: u, to: u });
    }
    subAdj.set(u, out);
  }
  const enabled = computeEnabledSets(system.edges);
  const eliminated: FairElimination[] = [];
  const members = findFairAcceptingScc(uSet, {
    adj: subAdj,
    eliminated,
    enabledByAction: enabled,
    sf,
    wf,
  });
  if (members !== undefined) {
    const entry = members.values().next().value as number;
    const pToEntry = reconstructPath(pToNotQParents, entry);
    const pRoot = pToEntry.nodes[0] ?? entry;
    const initToP = reconstructPath(initParents, pRoot);
    const prefixIndices = [...initToP.nodes, ...pToEntry.nodes.slice(1)];
    const prefixActions = [...initToP.actions, ...pToEntry.actions];
    const walk = buildFairCycleWalk(entry, members, {
      adj: subAdj,
      enabled,
      sf,
      wf,
    });
    return {
      checkedStates: reachable.size,
      checkedTransitions: system.edges.length,
      counterexample: {
        cycle: walk.nodes.map((idx) => system.states[idx]),
        cycleActions: walk.actions,
        kind: "lasso",
        prefix: prefixIndices.map((idx) => system.states[idx]),
        prefixActions,
      },
      holds: false,
      kind: "liveness",
      proved: false,
    };
  }
  const actionList: string[] = [];
  const actionIndex = new Map<string, number>();
  const internAction = (name: string): number => {
    const existing = actionIndex.get(name);
    if (existing !== undefined) {
      return existing;
    }
    const idx = actionList.length;
    actionList.push(name);
    actionIndex.set(name, idx);
    return idx;
  };
  const compactEdges: CanonicalEdgeTuple[] = [];
  for (const edge of system.edges) {
    if (reachable.has(edge.from) && reachable.has(edge.to)) {
      compactEdges.push(
        encodeCanonicalEdge(edge.from, internAction(edge.action), edge.to)
      );
    }
  }
  return {
    actions: actionList,
    checkedStates: system.states.length,
    checkedTransitions: compactEdges.length,
    edges: compactEdges,
    holds: true,
    initial: system.initial,
    kind: "liveness",
    pIndices: system.pIndices,
    proved: true,
    qIndices: system.qIndices,
    sccsEliminated: eliminated,
    sf,
    stuttering,
    wf,
  };
};

const hasValidLivenessLists = (
  cert: Record<string, unknown>,
  states: number
): boolean =>
  isStringList(cert.actions) &&
  isStringList(cert.wf) &&
  isStringList(cert.sf) &&
  Array.isArray(cert.edges) &&
  cert.edges.length === cert.checkedTransitions &&
  isIndexList(cert.initial, states) &&
  cert.initial.length >= 1 &&
  isIndexList(cert.pIndices, states) &&
  isIndexList(cert.qIndices, states);

const isLivenessCertShape = (
  cert: Record<string, unknown>
): cert is Record<string, unknown> & {
  readonly actions: readonly string[];
  readonly checkedStates: number;
  readonly checkedTransitions: number;
  readonly edges: readonly unknown[];
  readonly initial: readonly number[];
  readonly pIndices: readonly number[];
  readonly qIndices: readonly number[];
  readonly sf: readonly string[];
  readonly stuttering: boolean;
  readonly wf: readonly string[];
} => {
  const states = cert.checkedStates;
  return (
    cert.kind === "liveness" &&
    cert.proved === true &&
    cert.vacuous !== true &&
    isNonNegInt(states) &&
    states >= 1 &&
    isNonNegInt(cert.checkedTransitions) &&
    typeof cert.stuttering === "boolean" &&
    hasValidLivenessLists(cert, states)
  );
};

/** Trusted proof-kernel verifier for `kind: "liveness"` certificates. Independently replays the Tarjan/Emerson-Lei fair-cycle check on the embedded indexed transition graph without invoking the Lion evaluator. */
export const checkLivenessCertificate = (
  cert: Record<string, unknown>
): boolean => {
  if (!isLivenessCertShape(cert)) {
    return false;
  }
  const edges: IndexedEdge[] = [];
  for (const raw of cert.edges) {
    const parsed = parseCanonicalEdge(raw, cert.checkedStates, cert.actions);
    if (parsed === undefined) {
      return false;
    }
    edges.push(parsed);
  }
  const states = Array.from({ length: cert.checkedStates }, (_, i) => i);
  return checkIndexedLeadsTo(
    {
      edges,
      initial: cert.initial,
      pIndices: cert.pIndices,
      qIndices: cert.qIndices,
      states,
    },
    { sf: cert.sf, stuttering: cert.stuttering, wf: cert.wf }
  ).proved;
};

const isValidIndex = (idx: unknown, limit: number): idx is number =>
  typeof idx === "number" && idx >= 0 && idx < limit;

const checkRefinementInitials = (
  indices: readonly unknown[],
  mapped: readonly string[],
  absInit: ReadonlySet<string>
): boolean =>
  indices.every(
    (idx) =>
      isValidIndex(idx, mapped.length) && absInit.has(mapped[idx] as string)
  );

const countRefinementEdges = (
  edges: readonly unknown[],
  mapped: readonly string[],
  absEdges: ReadonlySet<string>
): { readonly abs: number; readonly stutter: number } | undefined => {
  let stutter = 0;
  let abs = 0;
  for (const pair of edges) {
    if (!Array.isArray(pair) || pair.length !== 2) {
      return undefined;
    }
    const [fromIdx, toIdx] = pair;
    if (
      !(
        isValidIndex(fromIdx, mapped.length) &&
        isValidIndex(toIdx, mapped.length)
      )
    ) {
      return undefined;
    }
    const fromKey = mapped[fromIdx] as string;
    const toKey = mapped[toIdx] as string;
    if (fromKey === toKey) {
      stutter += 1;
    } else if (absEdges.has(`${fromKey}=>${toKey}`)) {
      abs += 1;
    } else {
      return undefined;
    }
  }
  return { abs, stutter };
};

const replayFiniteRefinement = (cert: Record<string, unknown>): boolean => {
  if (
    !(
      Array.isArray(cert.mappedKeys) &&
      Array.isArray(cert.initialIndices) &&
      Array.isArray(cert.edges) &&
      Array.isArray(cert.abstractInitKeys) &&
      Array.isArray(cert.abstractEdgeKeys)
    )
  ) {
    return true;
  }
  const mapped = cert.mappedKeys.filter(
    (k): k is string => typeof k === "string"
  );
  if (mapped.length !== cert.checkedStates) {
    return false;
  }
  const absInit = new Set(
    cert.abstractInitKeys.filter((k): k is string => typeof k === "string")
  );
  if (!checkRefinementInitials(cert.initialIndices, mapped, absInit)) {
    return false;
  }
  const absEdges = new Set(
    cert.abstractEdgeKeys.filter((k): k is string => typeof k === "string")
  );
  const counts = countRefinementEdges(cert.edges, mapped, absEdges);
  return (
    counts !== undefined &&
    counts.stutter === cert.stutteringSteps &&
    counts.abs === cert.abstractSteps
  );
};

/** Trusted proof-kernel verifier for `kind: "refinement"` certificates (both finite replayable simulation graphs and symbolic SMT certificates). */
export const checkRefinementCertificate = (
  cert: Record<string, unknown>,
  verifySub?: (sub: unknown) => boolean
): boolean => {
  if (
    cert.kind !== "refinement" ||
    cert.proved !== true ||
    cert.refines !== true
  ) {
    return false;
  }
  if (cert.mode === "symbolic") {
    return Boolean(
      verifySub?.(cert.initiation) && verifySub?.(cert.consecution)
    );
  }
  return (
    isNonNegInt(cert.checkedStates) &&
    isNonNegInt(cert.checkedTransitions) &&
    isNonNegInt(cert.initialChecked) &&
    isNonNegInt(cert.stutteringSteps) &&
    isNonNegInt(cert.abstractSteps) &&
    refinementCountsValid(
      cert.checkedStates,
      cert.initialChecked,
      cert.checkedTransitions,
      cert.abstractSteps,
      cert.stutteringSteps
    ) &&
    replayFiniteRefinement(cert)
  );
};

/** Resolves a relation argument (either a `RelationInfo` function or relation name string). */
export const resolveRelation = (
  database: LogicDatabase,
  value: unknown
): RelationInfo | undefined => {
  const direct = relationOf(value);
  if (direct !== undefined) {
    return direct;
  }
  return typeof value === "string" ? database.relations.get(value) : undefined;
};

/** Queries all ground tuples of `relation` from `database`. */
const readRelationRows = (database: LogicDatabase, relation: RelationInfo) =>
  Effect.gen(function* () {
    const vars = relation.columns.map((_, i) => new LogicVariable(`c${i}`));
    const atom = new Atom(relation, vars);
    const compiled = yield* compileQuery(atom);
    const records = yield* queryDatabase(database, compiled);
    return records.map((rec) => vars.map((v) => rec[v.name]));
  });

const temporalSpecError = (caller: string, kind: string, detail: string) =>
  proofSpecError(caller, kind, detail);

const maxStatesError = (caller: string, maxStates: number) =>
  temporalSpecError(caller, "maxStates", `${maxStates}`);

/** Validates upfront that a Lion lambda passed as a transition `step` function matches the expected parameter count. */
const validateRefinesStepArity = (
  caller: string,
  step: unknown,
  expected: number,
  _signature: string
): Effect.Effect<void, EvaluationError> => {
  const info = lambdaOf(step);
  if (info !== undefined && !info.rest && info.parameters.length !== expected) {
    return temporalSpecError(
      caller,
      "step arity",
      `${expected}/${info.parameters.length}`
    );
  }
  return Effect.void;
};

const stepColumnsError = (caller: string, name: string) =>
  temporalSpecError(caller, "step columns", name);

const boolPredicateError = (label: string, value: unknown) =>
  mustReturn(`${label} predicate`, "true or false", value);

const unaryRelationError = (label: string, rel: RelationInfo) =>
  temporalSpecError(label, "relation columns", rel.name);

const callBoolPredicate = (
  fn: unknown,
  label: string,
  ...args: unknown[]
): Effect.Effect<boolean, EvaluationError> =>
  Effect.flatMap(call(fn, ...args), (out) =>
    typeof out === "boolean"
      ? Effect.succeed(out)
      : boolPredicateError(label, out)
  );

const readUnaryValues = (
  database: LogicDatabase,
  rel: RelationInfo,
  label: string
) =>
  rel.columns.length === 1
    ? Effect.map(readRelationRows(database, rel), (rows) =>
        rows.map((r) => r[0])
      )
    : unaryRelationError(label, rel);

/** Evaluates a state predicate (`(state) -> boolean`, 1-col relation, or constant value). */
export const makeStateMatcher = (
  database: LogicDatabase,
  spec: unknown,
  label: string
): Effect.Effect<
  (state: unknown) => Effect.Effect<boolean, EvaluationError>,
  EvaluationError,
  LionEnvironmentService
> => {
  const rel = resolveRelation(database, spec);
  if (rel !== undefined) {
    return Effect.map(readUnaryValues(database, rel, label), (values) => {
      const keys = new Set(values.map((v) => valueKey(v)));
      return (state: unknown) => Effect.succeed(keys.has(valueKey(state)));
    });
  }
  if (typeof spec === "function") {
    return Effect.succeed((state: unknown) =>
      callBoolPredicate(spec, label, state)
    );
  }
  return Effect.succeed((state: unknown) =>
    Effect.succeed(sameValue(state, spec))
  );
};

/** Resolves initial states from an array or 1-column relation. */
export const readInitialStates = (
  database: LogicDatabase,
  init: unknown,
  caller: string
): Effect.Effect<
  readonly unknown[],
  EvaluationError,
  LionEnvironmentService
> => {
  const rel = resolveRelation(database, init);
  if (rel !== undefined) {
    return readUnaryValues(database, rel, `${caller} initial`);
  }
  if (Array.isArray(init)) {
    return Effect.succeed(init);
  }
  return temporalSpecError(caller, "init", show(init));
};

/** Reads `(from, action, to)` triples from a 2- or 3-column step relation. */
export const readStepRelationRows = (
  database: LogicDatabase,
  rel: RelationInfo,
  caller: string
) => {
  if (rel.columns.length !== 2 && rel.columns.length !== 3) {
    return stepColumnsError(caller, rel.name);
  }
  return Effect.map(readRelationRows(database, rel), (rows) =>
    rows.map((row) => ({
      action: rel.columns.length === 3 ? String(row[1]) : "step",
      from: row[0],
      to: rel.columns.length === 3 ? row[2] : row[1],
    }))
  );
};

/** Builds a successor lookup from a 2- or 3-column database relation. */
const makeRelationSuccessorFn = (
  database: LogicDatabase,
  rel: RelationInfo,
  caller: string
) =>
  Effect.map(readStepRelationRows(database, rel, caller), (triples) => {
    const byFrom = new Map<string, TransitionStep[]>();
    for (const { action, from, to } of triples) {
      pushMap(byFrom, valueKey(from), { action, to });
    }
    return (state: unknown) =>
      Effect.succeed(byFrom.get(valueKey(state)) ?? []);
  });

const normalizeTransitionItem = (item: unknown): TransitionStep =>
  isPlainObject(item) && "to" in item
    ? {
        action: typeof item.action === "string" ? item.action : "step",
        to: item.to,
      }
    : { action: "step", to: item };

/** Builds a successor generator `(state) -> { action, to }[]` from a relation or Lion lambda. */
export const makeSuccessorFn = (
  database: LogicDatabase,
  step: unknown,
  actions: readonly string[] | undefined,
  caller: string
): Effect.Effect<
  (state: unknown) => Effect.Effect<readonly TransitionStep[], EvaluationError>,
  EvaluationError,
  LionEnvironmentService
> => {
  const rel = resolveRelation(database, step);
  if (rel !== undefined) {
    return makeRelationSuccessorFn(database, rel, caller);
  }
  if (typeof step !== "function") {
    return temporalSpecError(caller, "step", show(step));
  }
  if (actions !== undefined) {
    return validateRefinesStepArity(caller, step, 2, "(state, action)").pipe(
      Effect.as((state: unknown) =>
        Effect.gen(function* () {
          const out: TransitionStep[] = [];
          for (const action of actions) {
            const next = yield* call(step, state, action);
            if (next !== null && next !== undefined) {
              out.push({ action, to: next });
            }
          }
          return out;
        })
      )
    );
  }
  return Effect.succeed((state: unknown) =>
    Effect.flatMap(call(step, state), (raw) =>
      Array.isArray(raw)
        ? Effect.succeed(raw.map(normalizeTransitionItem))
        : temporalSpecError(caller, "transitions", show(raw))
    )
  );
};

const readStringArrayOption = (
  obj: Record<string, unknown>,
  key: string,
  caller: string
): Effect.Effect<readonly string[] | undefined, EvaluationError> => {
  if (!(key in obj) || obj[key] === undefined) {
    return Effect.succeed(undefined);
  }
  const value = obj[key];
  if (!(Array.isArray(value) && value.every((v) => typeof v === "string"))) {
    return temporalSpecError(caller, key, show(value));
  }
  return Effect.succeed(value);
};

const isScalarsetSymmetry = (symmetry: unknown): boolean => {
  if (symmetry === "scalarset" || symmetry === true) {
    return true;
  }
  if (typeof symmetry !== "function") {
    return false;
  }
  const built = buildOf(symmetry);
  return built !== undefined && nameOf(built.by) === "schema/scalarset";
};

const applySymmetryCanon = (
  symmetry: unknown,
  state: unknown
): Effect.Effect<unknown, EvaluationError> => {
  if (isScalarsetSymmetry(symmetry)) {
    return Effect.succeed(canonicalizeScalarsets(state));
  }
  if (typeof symmetry === "function") {
    return call(symmetry, state);
  }
  return Effect.succeed(state);
};

const canonicalStepSignatures = (
  steps: readonly TransitionStep[],
  symmetry: unknown
): Effect.Effect<ReadonlySet<string>, EvaluationError> =>
  Effect.gen(function* () {
    const sigs = new Set<string>();
    for (const step of steps) {
      const toCanon = yield* applySymmetryCanon(symmetry, step.to);
      sigs.add(`${step.action}|${valueKey(toCanon)}`);
    }
    return sigs;
  });

const sameStringSet = (
  a: ReadonlySet<string>,
  b: ReadonlySet<string>
): boolean => {
  if (a.size !== b.size) {
    return false;
  }
  for (const item of a) {
    if (!b.has(item)) {
      return false;
    }
  }
  return true;
};

const makeSymmetryVerifier = (
  symmetry: unknown,
  successors: (
    state: unknown
  ) => Effect.Effect<readonly TransitionStep[], EvaluationError>,
  checkProp:
    | ((state: unknown) => Effect.Effect<unknown, EvaluationError>)
    | undefined,
  caller: string
):
  | ((
      rawState: unknown,
      canonical: unknown
    ) => Effect.Effect<void, EvaluationError>)
  | undefined => {
  if (typeof symmetry !== "function" || isScalarsetSymmetry(symmetry)) {
    return undefined;
  }
  const verifiedRaw = new Set<string>();
  return (rawState: unknown, canonical: unknown) =>
    Effect.gen(function* () {
      if (sameValue(rawState, canonical)) {
        return;
      }
      const rawKey = valueKey(rawState);
      if (verifiedRaw.has(rawKey)) {
        return;
      }
      verifiedRaw.add(rawKey);
      const recanon = yield* applySymmetryCanon(symmetry, canonical);
      if (!sameValue(recanon, canonical)) {
        return yield* temporalSpecError(
          caller,
          "symmetry canonicalizer",
          `non-idempotent ${show(canonical)}`
        );
      }
      if (checkProp !== undefined) {
        const rawVal = yield* checkProp(rawState);
        const canVal = yield* checkProp(canonical);
        if (!sameValue(rawVal, canVal)) {
          return yield* temporalSpecError(
            caller,
            "symmetry canonicalizer",
            `property mismatch ${show(rawState)}`
          );
        }
      }
      const rawSteps = yield* successors(rawState);
      const canSteps = yield* successors(canonical);
      const rawSigs = yield* canonicalStepSignatures(rawSteps, symmetry);
      const canSigs = yield* canonicalStepSignatures(canSteps, symmetry);
      if (!sameStringSet(rawSigs, canSigs)) {
        return yield* temporalSpecError(
          caller,
          "symmetry canonicalizer",
          `non-equivariant ${show(rawState)}`
        );
      }
    });
};

const createStateInterner = <Extra = undefined>(
  symmetry: unknown,
  maxStates: number,
  caller: string,
  computeExtra?: (canonical: unknown) => Effect.Effect<Extra, EvaluationError>,
  verifySymmetry?: (
    rawState: unknown,
    canonical: unknown
  ) => Effect.Effect<void, EvaluationError>
): StateInterner<Extra> => {
  const states: unknown[] = [];
  const extra: Extra[] = [];
  const indexByKey = new Map<string, number>();
  const parents = new Map<number, BfsNode>();
  const queue: number[] = [];
  const intern = (
    rawState: unknown,
    parent?: number,
    action?: string
  ): Effect.Effect<number, EvaluationError> =>
    Effect.gen(function* () {
      const canonical = yield* applySymmetryCanon(symmetry, rawState);
      if (verifySymmetry !== undefined) {
        yield* verifySymmetry(rawState, canonical);
      }
      const key = valueKey(canonical);
      const existing = indexByKey.get(key);
      if (existing !== undefined) {
        return existing;
      }
      if (states.length >= maxStates) {
        return yield* maxStatesError(caller, maxStates);
      }
      const idx = states.length;
      states.push(canonical);
      if (computeExtra !== undefined) {
        extra.push(yield* computeExtra(canonical));
      }
      indexByKey.set(key, idx);
      parents.set(
        idx,
        parent === undefined
          ? {}
          : { ...(action === undefined ? {} : { action }), parent }
      );
      queue.push(idx);
      return idx;
    });
  return { extra, intern, parents, queue, states };
};

/** Explores all reachable states via BFS, optionally quotienting by `symmetry`. */
const exploreReachable = (
  initialStates: readonly unknown[],
  successors: (
    state: unknown
  ) => Effect.Effect<readonly TransitionStep[], EvaluationError>,
  symmetry: unknown,
  maxStates: number,
  caller: string,
  checkProp?: (state: unknown) => Effect.Effect<unknown, EvaluationError>
): Effect.Effect<ExploredGraph, EvaluationError> =>
  Effect.gen(function* () {
    const bfs = createStateInterner(
      symmetry,
      maxStates,
      caller,
      undefined,
      makeSymmetryVerifier(symmetry, successors, checkProp, caller)
    );
    const initial: number[] = [];
    const edges: IndexedEdge[] = [];
    const edgeDedup = new Set<string>();
    for (const rawInit of initialStates) {
      const idx = yield* bfs.intern(rawInit);
      if (!initial.includes(idx)) {
        initial.push(idx);
      }
    }
    for (const fromIdx of bfs.queue) {
      const nextSteps = yield* successors(bfs.states[fromIdx]);
      for (const step of nextSteps) {
        const toIdx = yield* bfs.intern(step.to, fromIdx, step.action);
        const edgeKey = `${fromIdx}|${step.action}|${toIdx}`;
        if (!edgeDedup.has(edgeKey)) {
          edgeDedup.add(edgeKey);
          edges.push({ action: step.action, from: fromIdx, to: toIdx });
        }
      }
    }
    return { edges, initial, parents: bfs.parents, states: bfs.states };
  });

const parseMaxStates = (spec: Record<string, unknown>): number =>
  typeof spec.maxStates === "number" && spec.maxStates > 0
    ? Math.floor(spec.maxStates)
    : DEFAULT_MAX_STATES;

const prefixFailure = (
  explored: ExploredGraph,
  index: number,
  kind: "deadlock" | "invariant",
  symmetryReduced: boolean
): LivenessResult => {
  const path = reconstructPath(explored.parents, index);
  return {
    checkedStates: explored.states.length,
    checkedTransitions: explored.edges.length,
    counterexample: {
      cycle: [],
      cycleActions: [],
      kind,
      prefix: path.nodes.map((idx) => explored.states[idx]),
      prefixActions: path.actions,
    },
    holds: false,
    kind: "liveness",
    proved: false,
    ...(symmetryReduced ? { symmetryReduced: true } : {}),
  };
};

/** Checks an optional safety invariant over all explored states, returning a failure result if violated. */
const checkSafetyInvariant = (
  database: LogicDatabase,
  invariant: unknown,
  explored: ExploredGraph,
  symmetryReduced: boolean
): Effect.Effect<
  LivenessResult | undefined,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    if (invariant === undefined) {
      return undefined;
    }
    const checkInv = yield* makeStateMatcher(
      database,
      invariant,
      "proof/liveness invariant"
    );
    for (let i = 0; i < explored.states.length; i += 1) {
      if (!(yield* checkInv(explored.states[i]))) {
        return prefixFailure(explored, i, "invariant", symmetryReduced);
      }
    }
    return undefined;
  });

/** Collects state indices matching an optional state predicate (`fallback` when omitted). */
const collectMatchingIndices = (
  database: LogicDatabase,
  states: readonly unknown[],
  matcherSpec: unknown,
  label: string,
  fallback: boolean
): Effect.Effect<readonly number[], EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    if (matcherSpec === undefined) {
      return fallback ? states.map((_, i) => i) : [];
    }
    const matcher = yield* makeStateMatcher(database, matcherSpec, label);
    const out: number[] = [];
    for (let i = 0; i < states.length; i += 1) {
      if (yield* matcher(states[i])) {
        out.push(i);
      }
    }
    return out;
  });

const checkDeadlockFree = (
  explored: ExploredGraph,
  symmetryReduced: boolean
): LivenessResult | undefined => {
  const hasOut = new Set(
    explored.edges.filter((e) => e.from !== e.to).map((e) => e.from)
  );
  for (let i = 0; i < explored.states.length; i += 1) {
    if (!hasOut.has(i)) {
      return prefixFailure(explored, i, "deadlock", symmetryReduced);
    }
  }
  return undefined;
};

const runFiniteLivenessCheck = (
  ctx: FiniteLivenessCtx
): Effect.Effect<
  LivenessResult | LtlCheckResult,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const { database, explored, sf, spec, stuttering, symmetryReduced, wf } =
      ctx;
    if (explored.initial.length === 0) {
      return {
        checkedStates: 0,
        checkedTransitions: 0,
        holds: false,
        kind: "liveness",
        proved: false,
        ...(symmetryReduced ? { symmetryReduced: true } : {}),
        vacuous: true,
      };
    }
    const invFailure = yield* checkSafetyInvariant(
      database,
      spec.invariant,
      explored,
      symmetryReduced
    );
    if (invFailure !== undefined) {
      return invFailure;
    }
    if (spec.deadlockFree === true) {
      const dlFailure = checkDeadlockFree(explored, symmetryReduced);
      if (dlFailure !== undefined) {
        return dlFailure;
      }
    }
    if (isLtlSpec(spec)) {
      const parsed = yield* parseNegatedLtl(spec.formula);
      const atomMatches: ReadonlySet<number>[] = [];
      for (const atom of parsed.atoms) {
        atomMatches.push(
          new Set(
            yield* collectMatchingIndices(
              database,
              explored.states,
              atom,
              "proof/liveness formula",
              false
            )
          )
        );
      }
      return checkGeneralLtl({
        atomMatches,
        edges: explored.edges,
        initial: explored.initial,
        nnfNegated: parsed.nnfNegated,
        sf,
        states: explored.states,
        stuttering,
        wf,
      });
    }
    const pIndices = yield* collectMatchingIndices(
      database,
      explored.states,
      spec.p,
      "proof/liveness p",
      false
    );
    if (spec.p !== undefined && pIndices.length === 0) {
      return {
        checkedStates: explored.states.length,
        checkedTransitions: explored.edges.length,
        holds: false,
        kind: "liveness",
        proved: false,
        ...(symmetryReduced ? { symmetryReduced: true } : {}),
        vacuous: true,
      };
    }
    const qIndices = yield* collectMatchingIndices(
      database,
      explored.states,
      spec.q,
      "proof/liveness q",
      true
    );
    const result = checkIndexedLeadsTo(
      {
        edges: explored.edges,
        initial: explored.initial,
        pIndices,
        qIndices,
        states: explored.states,
      },
      { sf, stuttering, wf }
    );
    return symmetryReduced ? { ...result, symmetryReduced: true } : result;
  });

/** Evaluates `proof/liveness` in Lion: - Symbolic mode (`vars` + `variant`): unbounded `P ~> Q` via well-founded ranking functions. - General LTL mode (`formula`): arbitrary LTL (`always`, `eventually`, `until`, `weak-until`, `leads-to`, `next`). - Leads-to mode (`p`, `q`, `wf`, `sf`): Tarjan/Emerson-Lei fair-SCC checking. - Safety-only mode (`invariant`, optional `symmetry`, optional `deadlockFree`). Enforces TLC's soundness rule: rejects combining `symmetry` with liveness checking. */
const loadTransitionSystem = (
  database: LogicDatabase,
  spec: Record<string, unknown>,
  caller: string
) =>
  Effect.gen(function* () {
    const actions = yield* readStringArrayOption(spec, "actions", caller);
    const initialStates = yield* readInitialStates(database, spec.init, caller);
    const successors = yield* makeSuccessorFn(
      database,
      spec.step,
      actions,
      caller
    );
    return { initialStates, successors };
  });

const LIVENESS_OPTION_KEYS: readonly string[] = [
  "mode",
  "init",
  "step",
  "actions",
  "p",
  "q",
  "wf",
  "sf",
  "stuttering",
  "invariant",
  "inv",
  "deadlockFree",
  "symmetry",
  "maxStates",
  "formula",
  "ltl",
  "always",
  "eventually",
  "vars",
  "next",
  "fairAction",
  "variant",
  "enabled",
];

const REFINEMENT_OPTION_KEYS: readonly string[] = [
  "mode",
  "concrete",
  "abstract",
  "map",
  "symmetry",
  "maxStates",
];

const REFINEMENT_SIDE_KEYS: readonly string[] = [
  "init",
  "step",
  "actions",
  "vars",
  "next",
  "invariant",
];

export const proveLiveness = (
  database: LogicDatabase,
  spec: unknown
): Effect.Effect<
  LivenessResult | LtlCheckResult | SymbolicLivenessResult,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    if (!isPlainObject(spec)) {
      return yield* optionsObjectError("proof/liveness", spec);
    }
    yield* checkOptionKeys("proof/liveness", LIVENESS_OPTION_KEYS, spec);
    if (spec.vars !== undefined && spec.variant !== undefined) {
      return yield* proveSymbolicLiveness(database, spec);
    }
    const symmetryReduced =
      typeof spec.symmetry === "function" || isScalarsetSymmetry(spec.symmetry);
    const checksLiveness =
      spec.p !== undefined || spec.q !== undefined || isLtlSpec(spec);
    if (symmetryReduced && checksLiveness) {
      return yield* proofSpecError("proof/liveness", "symmetry", "safety only");
    }
    const wf =
      (yield* readStringArrayOption(spec, "wf", "proof/liveness")) ?? [];
    const sf =
      (yield* readStringArrayOption(spec, "sf", "proof/liveness")) ?? [];
    const stuttering =
      typeof spec.stuttering === "boolean" ? spec.stuttering : true;
    const { initialStates, successors } = yield* loadTransitionSystem(
      database,
      spec,
      "proof/liveness"
    );
    const symInvCheck =
      symmetryReduced && spec.invariant !== undefined
        ? yield* makeStateMatcher(
            database,
            spec.invariant,
            "proof/liveness invariant"
          )
        : undefined;
    const explored = yield* exploreReachable(
      initialStates,
      successors,
      spec.symmetry,
      parseMaxStates(spec),
      "proof/liveness",
      symInvCheck
    );
    return yield* runFiniteLivenessCheck({
      database,
      explored,
      sf,
      spec,
      stuttering,
      symmetryReduced,
      wf,
    });
  });

/** Builds an abstract transition validator `(aFrom, aTo) -> boolean`. */
const makeAbstractStepChecker = (
  database: LogicDatabase,
  abstractSpec: Record<string, unknown>
) =>
  Effect.gen(function* () {
    const step = abstractSpec.step;
    const actions = yield* readStringArrayOption(
      abstractSpec,
      "actions",
      "proof/refines abstract"
    );
    const rel = resolveRelation(database, step);
    if (rel !== undefined) {
      const triples = yield* readStepRelationRows(
        database,
        rel,
        "proof/refines abstract"
      );
      const allowed = new Set(
        triples.map(({ from, to }) => `${valueKey(from)}=>${valueKey(to)}`)
      );
      return (aFrom: unknown, aTo: unknown) =>
        Effect.succeed(allowed.has(`${valueKey(aFrom)}=>${valueKey(aTo)}`));
    }
    if (typeof step !== "function") {
      return yield* temporalSpecError(
        "proof/refines",
        "abstract.step",
        show(step)
      );
    }
    if (actions !== undefined) {
      yield* validateRefinesStepArity(
        "proof/refines abstract",
        step,
        2,
        "(state, action)"
      );
      return (aFrom: unknown, aTo: unknown) =>
        Effect.gen(function* () {
          for (const action of actions) {
            const next = yield* call(step, aFrom, action);
            if (next !== null && next !== undefined && sameValue(next, aTo)) {
              return true;
            }
          }
          return false;
        });
    }
    return (aFrom: unknown, aTo: unknown) =>
      callBoolPredicate(step, "proof/refines abstract.step", aFrom, aTo);
  });

/** Builds an abstract initial-state validator `(aState) -> boolean`. */
const makeAbstractInitChecker = (
  database: LogicDatabase,
  init: unknown
): Effect.Effect<
  (aState: unknown) => Effect.Effect<boolean, EvaluationError>,
  EvaluationError,
  LionEnvironmentService
> => {
  if (resolveRelation(database, init) === undefined && Array.isArray(init)) {
    const keys = new Set(init.map((s) => valueKey(s)));
    return Effect.succeed((aState: unknown) =>
      Effect.succeed(keys.has(valueKey(aState)))
    );
  }
  return makeStateMatcher(database, init, "proof/refines abstract.init");
};

const refinementFailure = (
  checkedStates: number,
  checkedTransitions: number,
  counterexample: RefinementCounterexample
): RefinementResult => ({
  checkedStates,
  checkedTransitions,
  counterexample,
  kind: "refinement",
  proved: false,
  refines: false,
});

const verifyConcreteTransitions = (
  bfs: StateInterner<unknown>,
  ctx: RefinementContext,
  initialIndices: readonly number[],
  abstractInitKeys: readonly string[]
): Effect.Effect<RefinementResult, EvaluationError> =>
  Effect.gen(function* () {
    const seenEdges = new Set<string>();
    const edges: (readonly [number, number])[] = [];
    const abstractEdgeKeys = new Set<string>();
    let stutteringSteps = 0;
    let abstractSteps = 0;
    for (const fromIdx of bfs.queue) {
      const fromState = bfs.states[fromIdx];
      const aFrom = bfs.extra[fromIdx];
      const nextSteps = yield* ctx.concreteSucc(fromState);
      for (const step of nextSteps) {
        const toIdx = yield* bfs.intern(step.to, fromIdx, step.action);
        const edgeKey = `${fromIdx}|${step.action}|${toIdx}`;
        if (seenEdges.has(edgeKey)) {
          continue;
        }
        seenEdges.add(edgeKey);
        const aTo = bfs.extra[toIdx];
        if (sameValue(aFrom, aTo)) {
          stutteringSteps += 1;
          edges.push([fromIdx, toIdx]);
          continue;
        }
        if (yield* ctx.checkAbstractStep(aFrom, aTo)) {
          abstractSteps += 1;
          edges.push([fromIdx, toIdx]);
          abstractEdgeKeys.add(`${valueKey(aFrom)}=>${valueKey(aTo)}`);
          continue;
        }
        const path = reconstructPath(bfs.parents, fromIdx);
        return refinementFailure(
          bfs.states.length,
          stutteringSteps + abstractSteps + 1,
          {
            abstractFrom: aFrom,
            abstractTo: aTo,
            action: step.action,
            from: fromState,
            kind: "step",
            to: bfs.states[toIdx],
            trace: [
              ...path.nodes.map((idx) => bfs.states[idx]),
              bfs.states[toIdx],
            ],
          }
        );
      }
    }
    return {
      abstractEdgeKeys: [...abstractEdgeKeys],
      abstractInitKeys,
      abstractSteps,
      checkedStates: bfs.states.length,
      checkedTransitions: stutteringSteps + abstractSteps,
      edges,
      initialChecked: initialIndices.length,
      initialIndices,
      kind: "refinement",
      mappedKeys: bfs.extra.map((m) => valueKey(m)),
      proved: true,
      refines: true,
      stutteringSteps,
    };
  });

/** Runs on-the-fly BFS refinement verification over concrete initial states and transitions. */
const runRefinementBfs = (
  concreteInit: readonly unknown[],
  ctx: RefinementContext
): Effect.Effect<RefinementResult, EvaluationError> =>
  Effect.gen(function* () {
    const bfs = createStateInterner(
      ctx.symmetry,
      ctx.maxStates,
      "proof/refines",
      (canonical) => call(ctx.mapFn, canonical),
      makeSymmetryVerifier(
        ctx.symmetry,
        ctx.concreteSucc,
        (s) => call(ctx.mapFn, s),
        "proof/refines"
      )
    );
    const initialIndices: number[] = [];
    const abstractInitKeys = new Set<string>();
    for (const rawInit of concreteInit) {
      const idx = yield* bfs.intern(rawInit);
      initialIndices.push(idx);
      const aInit = bfs.extra[idx];
      if (!(yield* ctx.checkAbstractInit(aInit))) {
        return refinementFailure(bfs.states.length, 0, {
          abstractFrom: aInit,
          from: bfs.states[idx],
          kind: "init",
          trace: [bfs.states[idx]],
        });
      }
      abstractInitKeys.add(valueKey(aInit));
    }
    return yield* verifyConcreteTransitions(bfs, ctx, initialIndices, [
      ...abstractInitKeys,
    ]);
  });

/** Evaluates `proof/refines` in Lion: verifies TLA+ stuttering-invariant refinement `concrete => abstract` under refinement mapping `map(c) -> a`, supporting both explicit finite-state BFS (with replayable certificates) and unbounded symbolic SMT mode (`concrete.vars`). */
export const proveRefinement = (
  database: LogicDatabase,
  spec: unknown
): Effect.Effect<
  RefinementResult | SymbolicRefinementResult,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    if (!isPlainObject(spec)) {
      return yield* optionsObjectError("proof/refines", spec);
    }
    yield* checkOptionKeys("proof/refines", REFINEMENT_OPTION_KEYS, spec);
    if (!(isPlainObject(spec.concrete) && isPlainObject(spec.abstract))) {
      return yield* temporalSpecError(
        "proof/refines",
        "spec",
        "concrete/abstract"
      );
    }
    yield* checkOptionKeys(
      "proof/refines concrete",
      REFINEMENT_SIDE_KEYS,
      spec.concrete
    );
    yield* checkOptionKeys(
      "proof/refines abstract",
      REFINEMENT_SIDE_KEYS,
      spec.abstract
    );
    if (typeof spec.map !== "function") {
      return yield* temporalSpecError("proof/refines", "map", show(spec.map));
    }
    if ("vars" in spec.concrete && spec.concrete.vars !== undefined) {
      return yield* proveSymbolicRefinement(
        database,
        spec.concrete,
        spec.abstract,
        spec.map
      );
    }
    const { initialStates: concreteInit, successors: concreteSucc } =
      yield* loadTransitionSystem(
        database,
        spec.concrete,
        "proof/refines concrete"
      );
    if (concreteInit.length === 0) {
      return {
        checkedStates: 0,
        checkedTransitions: 0,
        kind: "refinement",
        proved: false,
        refines: false,
        vacuous: true,
      };
    }
    const checkAbstractInit = yield* makeAbstractInitChecker(
      database,
      spec.abstract.init
    );
    const checkAbstractStep = yield* makeAbstractStepChecker(
      database,
      spec.abstract
    );
    return yield* runRefinementBfs(concreteInit, {
      checkAbstractInit,
      checkAbstractStep,
      concreteSucc,
      mapFn: spec.map,
      maxStates: parseMaxStates(spec),
      symmetry: spec.symmetry,
    });
  });
