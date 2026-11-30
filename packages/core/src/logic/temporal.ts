/**
 * TLA+-style finite-state temporal liveness (`P ~> Q` under Weak and Strong
 * Fairness), stuttering-invariant refinement checking (`Impl => Spec`), and
 * TLC-style symmetry-reduced state-space exploration.
 *
 * - Liveness (`checkLeadsTo` / `proof/liveness`): checks `[](P => <>Q)` over a
 *   finite labeled transition system using Tarjan's iterative SCC algorithm
 *   (`stronglyConnected`) and Emerson-Lei fair-cycle elimination under `WF(A)`
 *   and `SF(A)` with TLA+ stuttering semantics (`⟨A⟩_vars` requires a state
 *   change `from !== to`). Returns either a kernel-verifiable
 *   `LivenessCertificate` or an exact lasso counterexample (`prefix`, `cycle`).
 * - Refinement (`checkRefinement` / `proof/refines`): checks that every
 *   concrete initial state maps into `abstract.init` and every concrete
 *   transition maps to either a stuttering step (`map(s) = map(s')`) or a
 *   valid abstract transition.
 * - Symmetry reduction: accepts an optional canonicalizing function
 *   `symmetry(state) -> canonicalState` to explore quotient equivalence classes.
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { call } from "@/evaluation/special-forms/function";
import { compileQuery } from "@/logic/compile";
import { type LogicDatabase, queryDatabase } from "@/logic/database";
import {
  checkGeneralLtl,
  isLtlSpec,
  type LtlCheckResult,
  parseNegatedLtl,
} from "@/logic/ltl";
import { stronglyConnected } from "@/logic/strata";
import {
  proveSymbolicLiveness,
  proveSymbolicRefinement,
  type SymbolicLivenessResult,
  type SymbolicRefinementResult,
} from "@/logic/symbolic-temporal";
import { refinementCountsValid } from "@/logic/temporal-kernel";
import {
  Atom,
  isPlainObject,
  LogicVariable,
  type RelationInfo,
  relationOf,
  sameValue,
  show,
  valueKey,
} from "@/logic/terms";
import type { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluationError } from "@/types/evaluation";

const DEFAULT_MAX_STATES = 10_000;
const STUTTER_ACTION = "stutter";

export interface IndexedEdge {
  readonly action: string;
  readonly from: number;
  readonly to: number;
}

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

export type LivenessResult =
  | (LivenessCertificate & {
      readonly holds: true;
      readonly symmetryReduced?: boolean;
    })
  | {
      readonly checkedStates: number;
      readonly checkedTransitions: number;
      readonly counterexample: LivenessCounterexample;
      readonly holds: false;
      readonly kind: "liveness";
      readonly proved: false;
      readonly symmetryReduced?: boolean;
    };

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

export type RefinementResult =
  | RefinementCertificate
  | {
      readonly checkedStates: number;
      readonly checkedTransitions: number;
      readonly counterexample: RefinementCounterexample;
      readonly kind: "refinement";
      readonly proved: false;
      readonly refines: false;
    };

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

interface BfsNode {
  readonly action?: string;
  readonly parent?: number;
}

/** Computes reachable state indices and shortest BFS parent pointers from `seeds`. */
const bfsParents = (
  seeds: readonly number[],
  adj: ReadonlyMap<number, readonly IndexedEdge[]>,
  allowed?: ReadonlySet<number>
): Map<number, BfsNode> => {
  const seen = new Map<number, BfsNode>();
  const queue: number[] = [];
  for (const s of seeds) {
    if ((allowed === undefined || allowed.has(s)) && !seen.has(s)) {
      seen.set(s, {});
      queue.push(s);
    }
  }
  for (const u of queue) {
    for (const edge of adj.get(u) ?? []) {
      if (
        (allowed === undefined || allowed.has(edge.to)) &&
        !seen.has(edge.to)
      ) {
        seen.set(edge.to, { action: edge.action, parent: u });
        queue.push(edge.to);
      }
    }
  }
  return seen;
};

/** Reconstructs the state path and action labels from BFS parent pointers. */
const reconstructPath = (
  parents: ReadonlyMap<number, BfsNode>,
  target: number
): {
  readonly actions: readonly string[];
  readonly nodes: readonly number[];
} => {
  const nodes: number[] = [];
  const actions: string[] = [];
  let cur: number | undefined = target;
  while (cur !== undefined) {
    nodes.push(cur);
    const info = parents.get(cur);
    if (info?.action !== undefined) {
      actions.push(info.action);
    }
    cur = info?.parent;
  }
  nodes.reverse();
  actions.reverse();
  return { actions, nodes };
};

/** Builds a shortest path between `start` and `goal` inside `allowed` using `adj`. */
const shortestInternalPath = (
  start: number,
  goal: number,
  adj: ReadonlyMap<number, readonly IndexedEdge[]>,
  allowed: ReadonlySet<number>
): {
  readonly actions: readonly string[];
  readonly nodes: readonly number[];
} => {
  const parents = bfsParents([start], adj, allowed);
  return reconstructPath(parents, goal);
};

/** Builds an adjacency map from an edge list. */
const buildAdjacency = (
  edges: readonly IndexedEdge[]
): Map<number, IndexedEdge[]> => {
  const adj = new Map<number, IndexedEdge[]>();
  for (const edge of edges) {
    let list = adj.get(edge.from);
    if (list === undefined) {
      list = [];
      adj.set(edge.from, list);
    }
    list.push(edge);
  }
  return adj;
};

/** Computes for each action the set of states where `⟨action⟩_vars` (non-stuttering) is enabled. */
const computeEnabledSets = (
  edges: readonly IndexedEdge[]
): Map<string, Set<number>> => {
  const enabled = new Map<string, Set<number>>();
  for (const edge of edges) {
    if (edge.from === edge.to) {
      continue;
    }
    let set = enabled.get(edge.action);
    if (set === undefined) {
      set = new Set<number>();
      enabled.set(edge.action, set);
    }
    set.add(edge.from);
  }
  return enabled;
};

/** Collects all non-stuttering actions taken by edges wholly inside `members`. */
const actionsTakenInside = (
  members: ReadonlySet<number>,
  adj: ReadonlyMap<number, readonly IndexedEdge[]>
): Set<string> => {
  const taken = new Set<string>();
  for (const u of members) {
    for (const edge of adj.get(u) ?? []) {
      if (edge.from !== edge.to && members.has(edge.to)) {
        taken.add(edge.action);
      }
    }
  }
  return taken;
};

/** True when `members` has at least one cycle (size > 1 or an internal self-loop). */
const isNonTrivialScc = (
  members: ReadonlySet<number>,
  adj: ReadonlyMap<number, readonly IndexedEdge[]>
): boolean => {
  if (members.size > 1) {
    return true;
  }
  for (const u of members) {
    for (const edge of adj.get(u) ?? []) {
      if (edge.to === u) {
        return true;
      }
    }
  }
  return false;
};

/** Checks whether SCC `members` violates any `WF(a)` or `SF(a)` constraint. */
const findFairnessViolation = (
  members: ReadonlySet<number>,
  taken: ReadonlySet<string>,
  enabled: ReadonlyMap<string, ReadonlySet<number>>,
  wf: readonly string[],
  sf: readonly string[]
): { readonly action: string; readonly rule: "sf" | "wf" } | undefined => {
  for (const action of wf) {
    if (taken.has(action)) {
      continue;
    }
    const en = enabled.get(action);
    if (en !== undefined && [...members].every((u) => en.has(u))) {
      return { action, rule: "wf" };
    }
  }
  for (const action of sf) {
    if (taken.has(action)) {
      continue;
    }
    const en = enabled.get(action);
    if (en !== undefined && [...members].some((u) => en.has(u))) {
      return { action, rule: "sf" };
    }
  }
  return undefined;
};

interface FairSccMatch {
  readonly entry: number;
  readonly members: ReadonlySet<number>;
}

/**
 * Emerson-Lei SCC fair-cycle search over `subset`.
 * Returns the first fair non-trivial SCC, or `undefined` if every cycle is
 * eliminated by `wf` / `sf` (recording each elimination step in `eliminated`).
 */
const findFairScc = (
  subset: ReadonlySet<number>,
  adj: ReadonlyMap<number, readonly IndexedEdge[]>,
  enabled: ReadonlyMap<string, ReadonlySet<number>>,
  wf: readonly string[],
  sf: readonly string[],
  eliminated: FairElimination[]
): FairSccMatch | undefined => {
  if (subset.size === 0) {
    return undefined;
  }
  const nodeIds = [...subset].map((n) => String(n));
  const sccs = stronglyConnected(nodeIds, (id) => {
    const u = Number(id);
    const out: string[] = [];
    for (const edge of adj.get(u) ?? []) {
      if (subset.has(edge.to)) {
        out.push(String(edge.to));
      }
    }
    return out;
  });

  for (const rawScc of sccs) {
    const members = new Set(rawScc.map(Number));
    if (!isNonTrivialScc(members, adj)) {
      continue;
    }
    const taken = actionsTakenInside(members, adj);
    const violation = findFairnessViolation(members, taken, enabled, wf, sf);
    if (violation === undefined) {
      const entry = members.values().next().value as number;
      return { entry, members };
    }
    eliminated.push({
      action: violation.action,
      rule: violation.rule,
      size: members.size,
    });
    if (violation.rule === "sf") {
      const en = enabled.get(violation.action);
      const remaining = new Set<number>();
      for (const u of members) {
        if (!en?.has(u)) {
          remaining.add(u);
        }
      }
      const nested = findFairScc(remaining, adj, enabled, wf, sf, eliminated);
      if (nested !== undefined) {
        return nested;
      }
    }
  }
  return undefined;
};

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
  adj: ReadonlyMap<number, readonly IndexedEdge[]>,
  enabled: ReadonlyMap<string, ReadonlySet<number>>,
  wf: readonly string[],
  sf: readonly string[]
): {
  readonly actions: readonly string[];
  readonly nodes: readonly number[];
} => {
  if (members.size === 1) {
    const selfEdge = (adj.get(entry) ?? []).find((e) => e.to === entry);
    return {
      actions: [selfEdge?.action ?? STUTTER_ACTION],
      nodes: [entry],
    };
  }

  const walkNodes: number[] = [entry];
  const walkActions: string[] = [];
  let cursor = entry;

  const moveTo = (target: number) => {
    if (cursor === target) {
      return;
    }
    const seg = shortestInternalPath(cursor, target, adj, members);
    for (let i = 1; i < seg.nodes.length; i += 1) {
      walkNodes.push(seg.nodes[i] as number);
      walkActions.push(seg.actions[i - 1] as string);
    }
    cursor = target;
  };

  // Witness each WF/SF constraint: either take a non-stuttering edge inside SCC
  // or (for WF) visit a state in SCC where the action is disabled.
  const requiredActions = new Set([...wf, ...sf]);
  for (const action of requiredActions) {
    const witnessEdge = findSccWitnessEdge(action, members, adj);
    if (witnessEdge !== undefined) {
      moveTo(witnessEdge.from);
      walkNodes.push(witnessEdge.to);
      walkActions.push(witnessEdge.action);
      cursor = witnessEdge.to;
      continue;
    }
    const en = enabled.get(action);
    const disabled = [...members].find((u) => !en?.has(u));
    if (disabled !== undefined) {
      moveTo(disabled);
    }
  }

  // Ensure the cycle traverses at least one edge even when wf/sf are empty.
  if (walkActions.length === 0) {
    const first = (adj.get(cursor) ?? []).find((e) => members.has(e.to));
    if (first !== undefined) {
      walkNodes.push(first.to);
      walkActions.push(first.action);
      cursor = first.to;
    }
  }

  moveTo(entry);
  // Drop the repeated closing `entry` so cycle.length === cycleActions.length.
  if (walkNodes.length > 1 && walkNodes.at(-1) === entry) {
    walkNodes.pop();
  }
  return { actions: walkActions, nodes: walkNodes };
};

/**
 * Core indexed Emerson-Lei liveness checker for `P ~> Q` under `WF`/`SF`.
 * Pure, deterministic, zero-I/O, used by both `proof/liveness` and the
 * trusted `checkLivenessCertificate` proof kernel.
 */
export const checkIndexedLeadsTo = (
  system: IndexedTransitionSystem,
  options: IndexedLivenessOptions = {}
): LivenessResult => {
  const wf = [...new Set(options.wf ?? [])];
  const sf = [...new Set(options.sf ?? [])];
  const stuttering = options.stuttering ?? true;
  const fullAdj = buildAdjacency(system.edges);
  const initParents = bfsParents(system.initial, fullAdj);
  const reachable = new Set(initParents.keys());

  const qSet = new Set(system.qIndices.filter((i) => reachable.has(i)));
  const pNotQ = system.pIndices.filter((i) => reachable.has(i) && !qSet.has(i));

  // Subgraph U = states in (reachable \ Q) reachable from (P \ Q) without hitting Q.
  const notQ = new Set([...reachable].filter((i) => !qSet.has(i)));
  const pToNotQParents = bfsParents(pNotQ, fullAdj, notQ);
  const uSet = new Set(pToNotQParents.keys());

  // Build adjacency on U, adding implicit TLA+ stuttering self-loops when enabled.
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
  const fairScc = findFairScc(uSet, subAdj, enabled, wf, sf, eliminated);

  if (fairScc !== undefined) {
    // Prefix: initial ->* p ->* fairScc.entry (joining at the P \ Q root of entry).
    const pToEntry = reconstructPath(pToNotQParents, fairScc.entry);
    const pRoot = pToEntry.nodes[0] ?? fairScc.entry;
    const initToP = reconstructPath(initParents, pRoot);
    const prefixIndices = [...initToP.nodes, ...pToEntry.nodes.slice(1)];
    const prefixActions = [...initToP.actions, ...pToEntry.actions];

    const walk = buildFairCycleWalk(
      fairScc.entry,
      fairScc.members,
      subAdj,
      enabled,
      wf,
      sf
    );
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

  // Build compact kernel-verifiable certificate over the reachable indexed graph.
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
  const compactEdges: [number, number, number][] = [];
  for (const edge of system.edges) {
    if (reachable.has(edge.from) && reachable.has(edge.to)) {
      compactEdges.push([edge.from, edge.to, internAction(edge.action)]);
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

const isNonNegInt = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0;

const isIndexList = (v: unknown, limit: number): v is readonly number[] =>
  Array.isArray(v) && v.every((x) => isNonNegInt(x) && x < limit);

const isStringList = (v: unknown): v is readonly string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

const parseIndexedEdge = (
  raw: unknown,
  maxState: number,
  actions: readonly string[]
): IndexedEdge | undefined => {
  if (!Array.isArray(raw) || raw.length !== 3) {
    return undefined;
  }
  const [from, to, actIdx] = raw;
  const valid =
    isNonNegInt(from) &&
    isNonNegInt(to) &&
    isNonNegInt(actIdx) &&
    from < maxState &&
    to < maxState &&
    actIdx < actions.length;
  return valid ? { action: actions[actIdx] as string, from, to } : undefined;
};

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
  const validBasic =
    cert.kind === "liveness" &&
    cert.proved === true &&
    isNonNegInt(states) &&
    isNonNegInt(cert.checkedTransitions) &&
    typeof cert.stuttering === "boolean";
  if (!validBasic) {
    return false;
  }
  const validLists =
    isStringList(cert.actions) &&
    isStringList(cert.wf) &&
    isStringList(cert.sf) &&
    Array.isArray(cert.edges) &&
    cert.edges.length === cert.checkedTransitions;
  return (
    validLists &&
    isIndexList(cert.initial, states) &&
    isIndexList(cert.pIndices, states) &&
    isIndexList(cert.qIndices, states)
  );
};

/**
 * Trusted proof-kernel verifier for `kind: "liveness"` certificates.
 * Independently replays the Tarjan/Emerson-Lei fair-cycle check on the
 * embedded indexed transition graph without invoking the Lion evaluator.
 */
export const checkLivenessCertificate = (
  cert: Record<string, unknown>
): boolean => {
  if (!isLivenessCertShape(cert)) {
    return false;
  }
  const edges: IndexedEdge[] = [];
  for (const raw of cert.edges) {
    const parsed = parseIndexedEdge(raw, cert.checkedStates, cert.actions);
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

const checkRefinementInitials = (
  indices: readonly unknown[],
  mapped: readonly string[],
  absInit: ReadonlySet<string>
): boolean =>
  indices.every(
    (idx) =>
      typeof idx === "number" &&
      idx >= 0 &&
      idx < mapped.length &&
      absInit.has(mapped[idx] as string)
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
      typeof fromIdx !== "number" ||
      typeof toIdx !== "number" ||
      fromIdx < 0 ||
      fromIdx >= mapped.length ||
      toIdx < 0 ||
      toIdx >= mapped.length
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

/**
 * Trusted proof-kernel verifier for `kind: "refinement"` certificates
 * (both finite replayable simulation graphs and symbolic SMT certificates).
 */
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
const resolveRelation = (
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

const optionsObjectError = (caller: string, value: unknown) =>
  logicError(`${caller} expects an options object, but found ${show(value)}.`);

const maxStatesError = (caller: string, maxStates: number) =>
  logicError(
    `${caller} exceeded maxStates (${maxStates}) during state-space exploration.`
  );

const stepColumnsError = (caller: string, name: string) =>
  logicError(
    `${caller} step relation "${name}" must have 2 (from, to) or 3 (from, action, to) columns.`
  );

const boolPredicateError = (label: string, value: unknown) =>
  logicError(
    `${label} predicate must return true or false, but returned ${show(value)}.`
  );

const unaryRelationError = (label: string, rel: RelationInfo) =>
  logicError(
    `${label} relation "${rel.name}" must have 1 column, but has ${rel.columns.length}.`
  );

/** Evaluates a state predicate (`(state) -> boolean`, 1-col relation, or constant value). */
const makeStateMatcher = (
  database: LogicDatabase,
  spec: unknown,
  label: string
) =>
  Effect.gen(function* () {
    const rel = resolveRelation(database, spec);
    if (rel !== undefined) {
      if (rel.columns.length !== 1) {
        return yield* unaryRelationError(label, rel);
      }
      const rows = yield* readRelationRows(database, rel);
      const keys = new Set(rows.map((r) => valueKey(r[0])));
      return (state: unknown) => Effect.succeed(keys.has(valueKey(state)));
    }
    if (typeof spec === "function") {
      return (state: unknown) =>
        Effect.gen(function* () {
          const out = yield* call(spec, state);
          if (typeof out !== "boolean") {
            return yield* boolPredicateError(label, out);
          }
          return out;
        });
    }
    return (state: unknown) => Effect.succeed(sameValue(state, spec));
  });

/** Resolves initial states from an array or 1-column relation. */
const readInitialStates = (
  database: LogicDatabase,
  init: unknown,
  caller: string
) =>
  Effect.gen(function* () {
    const rel = resolveRelation(database, init);
    if (rel !== undefined) {
      if (rel.columns.length !== 1) {
        return yield* unaryRelationError(`${caller} initial`, rel);
      }
      const rows = yield* readRelationRows(database, rel);
      return rows.map((r) => r[0]);
    }
    if (Array.isArray(init)) {
      return init;
    }
    return yield* logicError(
      `${caller} expects "init" to be an array of initial states or a 1-column relation, but found ${show(init)}.`
    );
  });

interface TransitionStep {
  readonly action: string;
  readonly to: unknown;
}

/** Builds a successor lookup from a 2- or 3-column database relation. */
const makeRelationSuccessorFn = (
  database: LogicDatabase,
  rel: RelationInfo,
  caller: string
) =>
  Effect.gen(function* () {
    if (rel.columns.length !== 2 && rel.columns.length !== 3) {
      return yield* stepColumnsError(caller, rel.name);
    }
    const rows = yield* readRelationRows(database, rel);
    const byFrom = new Map<string, TransitionStep[]>();
    for (const row of rows) {
      const fromKey = valueKey(row[0]);
      const action = rel.columns.length === 3 ? String(row[1]) : "step";
      const to = rel.columns.length === 3 ? row[2] : row[1];
      let bucket = byFrom.get(fromKey);
      if (bucket === undefined) {
        bucket = [];
        byFrom.set(fromKey, bucket);
      }
      bucket.push({ action, to });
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
const makeSuccessorFn = (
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
    return logicError(
      `${caller} expects "step" to be a function or a 2/3-column relation, but found ${show(step)}.`
    );
  }
  if (actions !== undefined) {
    return Effect.succeed((state: unknown) =>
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
    );
  }
  return Effect.succeed((state: unknown) =>
    Effect.gen(function* () {
      const raw = yield* call(step, state);
      if (!Array.isArray(raw)) {
        return yield* logicError(
          `${caller} step function without "actions" must return an array of transitions, but returned ${show(raw)}.`
        );
      }
      return raw.map(normalizeTransitionItem);
    })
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
    return logicError(
      `${caller} expects "${key}" to be an array of strings, but found ${show(value)}.`
    );
  }
  return Effect.succeed(value);
};

interface ExploredGraph {
  readonly edges: readonly IndexedEdge[];
  readonly initial: readonly number[];
  readonly parents: ReadonlyMap<number, BfsNode>;
  readonly states: readonly unknown[];
}

/** Explores all reachable states via BFS, optionally quotienting by `symmetry`. */
const exploreReachable = (
  initialStates: readonly unknown[],
  successors: (
    state: unknown
  ) => Effect.Effect<readonly TransitionStep[], EvaluationError>,
  symmetry: unknown,
  maxStates: number,
  caller: string
): Effect.Effect<ExploredGraph, EvaluationError> =>
  Effect.gen(function* () {
    const canonicalize = (
      state: unknown
    ): Effect.Effect<unknown, EvaluationError> =>
      typeof symmetry === "function"
        ? call(symmetry, state)
        : Effect.succeed(state);

    const states: unknown[] = [];
    const indexByKey = new Map<string, number>();
    const parents = new Map<number, BfsNode>();
    const queue: number[] = [];
    const initial: number[] = [];
    const edges: IndexedEdge[] = [];
    const edgeDedup = new Set<string>();

    const intern = (
      rawState: unknown,
      parent?: number,
      action?: string
    ): Effect.Effect<number, EvaluationError> =>
      Effect.gen(function* () {
        const canonical = yield* canonicalize(rawState);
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

    for (const rawInit of initialStates) {
      const idx = yield* intern(rawInit);
      if (!initial.includes(idx)) {
        initial.push(idx);
      }
    }

    for (const fromIdx of queue) {
      const fromState = states[fromIdx];
      const nextSteps = yield* successors(fromState);
      for (const step of nextSteps) {
        const toIdx = yield* intern(step.to, fromIdx, step.action);
        const edgeKey = `${fromIdx}|${step.action}|${toIdx}`;
        if (!edgeDedup.has(edgeKey)) {
          edgeDedup.add(edgeKey);
          edges.push({ action: step.action, from: fromIdx, to: toIdx });
        }
      }
    }

    return { edges, initial, parents, states };
  });

const parseMaxStates = (spec: Record<string, unknown>): number =>
  typeof spec.maxStates === "number" && spec.maxStates > 0
    ? Math.floor(spec.maxStates)
    : DEFAULT_MAX_STATES;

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
      if (yield* checkInv(explored.states[i])) {
        continue;
      }
      const path = reconstructPath(explored.parents, i);
      return {
        checkedStates: explored.states.length,
        checkedTransitions: explored.edges.length,
        counterexample: {
          cycle: [],
          cycleActions: [],
          kind: "invariant",
          prefix: path.nodes.map((idx) => explored.states[idx]),
          prefixActions: path.actions,
        },
        holds: false,
        kind: "liveness",
        proved: false,
        ...(symmetryReduced ? { symmetryReduced: true } : {}),
      };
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
  const hasOut = new Set<number>();
  for (const edge of explored.edges) {
    if (edge.from !== edge.to) {
      hasOut.add(edge.from);
    }
  }
  for (let i = 0; i < explored.states.length; i += 1) {
    if (!hasOut.has(i)) {
      const path = reconstructPath(explored.parents, i);
      return {
        checkedStates: explored.states.length,
        checkedTransitions: explored.edges.length,
        counterexample: {
          cycle: [],
          cycleActions: [],
          kind: "deadlock",
          prefix: path.nodes.map((idx) => explored.states[idx]),
          prefixActions: path.actions,
        },
        holds: false,
        kind: "liveness",
        proved: false,
        ...(symmetryReduced ? { symmetryReduced: true } : {}),
      };
    }
  }
  return undefined;
};

const evaluateLtlProperty = (
  database: LogicDatabase,
  explored: ExploredGraph,
  formula: unknown,
  wf: readonly string[],
  sf: readonly string[],
  stuttering: boolean
): Effect.Effect<LtlCheckResult, EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    const parsed = yield* parseNegatedLtl(formula);
    const atomMatches: ReadonlySet<number>[] = [];
    for (const atom of parsed.atoms) {
      const matched = yield* collectMatchingIndices(
        database,
        explored.states,
        atom,
        "proof/liveness formula",
        false
      );
      atomMatches.push(new Set(matched));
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
  });

const runFiniteLivenessCheck = (
  database: LogicDatabase,
  spec: Record<string, unknown>,
  explored: ExploredGraph,
  wf: readonly string[],
  sf: readonly string[],
  stuttering: boolean,
  symmetryReduced: boolean
): Effect.Effect<
  LivenessResult | LtlCheckResult,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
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
      return yield* evaluateLtlProperty(
        database,
        explored,
        spec.formula,
        wf,
        sf,
        stuttering
      );
    }
    const pIndices = yield* collectMatchingIndices(
      database,
      explored.states,
      spec.p,
      "proof/liveness p",
      false
    );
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

/**
 * Evaluates `proof/liveness` in Lion:
 * - Symbolic mode (`vars` + `variant`): unbounded `P ~> Q` via well-founded ranking functions.
 * - General LTL mode (`formula`): arbitrary LTL (`always`, `eventually`, `until`, `weak-until`, `leads-to`, `next`).
 * - Leads-to mode (`p`, `q`, `wf`, `sf`): Tarjan/Emerson-Lei fair-SCC checking.
 * - Safety-only mode (`invariant`, optional `symmetry`, optional `deadlockFree`).
 *
 * Enforces TLC's soundness rule: rejects combining `symmetry` with liveness checking.
 */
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
    if (spec.vars !== undefined && spec.variant !== undefined) {
      return yield* proveSymbolicLiveness(database, spec);
    }
    const symmetryReduced = typeof spec.symmetry === "function";
    const checksLiveness =
      spec.p !== undefined || spec.q !== undefined || isLtlSpec(spec);
    if (symmetryReduced && checksLiveness) {
      return yield* logicError(
        "proof/liveness cannot combine symmetry reduction with temporal liveness checking (symmetry is sound for safety invariants only)."
      );
    }
    const actions = yield* readStringArrayOption(
      spec,
      "actions",
      "proof/liveness"
    );
    const wf =
      (yield* readStringArrayOption(spec, "wf", "proof/liveness")) ?? [];
    const sf =
      (yield* readStringArrayOption(spec, "sf", "proof/liveness")) ?? [];
    const stuttering =
      typeof spec.stuttering === "boolean" ? spec.stuttering : true;
    const initialStates = yield* readInitialStates(
      database,
      spec.init,
      "proof/liveness"
    );
    const successors = yield* makeSuccessorFn(
      database,
      spec.step,
      actions,
      "proof/liveness"
    );
    const explored = yield* exploreReachable(
      initialStates,
      successors,
      spec.symmetry,
      parseMaxStates(spec),
      "proof/liveness"
    );
    return yield* runFiniteLivenessCheck(
      database,
      spec,
      explored,
      wf,
      sf,
      stuttering,
      symmetryReduced
    );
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
      if (rel.columns.length !== 2 && rel.columns.length !== 3) {
        return yield* stepColumnsError("proof/refines abstract", rel.name);
      }
      const rows = yield* readRelationRows(database, rel);
      const allowed = new Set(
        rows.map((r) => {
          const toVal = rel.columns.length === 3 ? r[2] : r[1];
          return `${valueKey(r[0])}=>${valueKey(toVal)}`;
        })
      );
      return (aFrom: unknown, aTo: unknown) =>
        Effect.succeed(allowed.has(`${valueKey(aFrom)}=>${valueKey(aTo)}`));
    }
    if (typeof step !== "function") {
      return yield* logicError(
        `proof/refines expects abstract.step to be a predicate/step function or relation, but found ${show(step)}.`
      );
    }
    if (actions !== undefined) {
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
      Effect.gen(function* () {
        const out = yield* call(step, aFrom, aTo);
        if (typeof out !== "boolean") {
          return yield* boolPredicateError("proof/refines abstract.step", out);
        }
        return out;
      });
  });

/** Builds an abstract initial-state validator `(aState) -> boolean`. */
const makeAbstractInitChecker = (
  database: LogicDatabase,
  init: unknown
): Effect.Effect<
  (aState: unknown) => Effect.Effect<boolean, EvaluationError>,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const rel = resolveRelation(database, init);
    if (rel !== undefined) {
      return yield* makeStateMatcher(
        database,
        init,
        "proof/refines abstract.init"
      );
    }
    if (Array.isArray(init)) {
      const keys = new Set(init.map((s) => valueKey(s)));
      return (aState: unknown) => Effect.succeed(keys.has(valueKey(aState)));
    }
    return yield* makeStateMatcher(
      database,
      init,
      "proof/refines abstract.init"
    );
  });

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

interface RefinementState {
  readonly indexByKey: Map<string, number>;
  readonly mapped: unknown[];
  readonly parents: Map<number, BfsNode>;
  readonly queue: number[];
  readonly states: unknown[];
}

const internRefinementState = (
  state: RefinementState,
  ctx: RefinementContext,
  rawState: unknown,
  parent?: number,
  action?: string
): Effect.Effect<number, EvaluationError> =>
  Effect.gen(function* () {
    const canonical =
      typeof ctx.symmetry === "function"
        ? yield* call(ctx.symmetry, rawState)
        : rawState;
    const key = valueKey(canonical);
    const existing = state.indexByKey.get(key);
    if (existing !== undefined) {
      return existing;
    }
    if (state.states.length >= ctx.maxStates) {
      return yield* maxStatesError("proof/refines", ctx.maxStates);
    }
    const idx = state.states.length;
    state.states.push(canonical);
    state.mapped.push(yield* call(ctx.mapFn, canonical));
    state.indexByKey.set(key, idx);
    state.parents.set(
      idx,
      parent === undefined
        ? {}
        : { ...(action === undefined ? {} : { action }), parent }
    );
    state.queue.push(idx);
    return idx;
  });

const verifyConcreteTransitions = (
  state: RefinementState,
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

    for (const fromIdx of state.queue) {
      const fromState = state.states[fromIdx];
      const aFrom = state.mapped[fromIdx];
      const nextSteps = yield* ctx.concreteSucc(fromState);
      for (const step of nextSteps) {
        const toIdx = yield* internRefinementState(
          state,
          ctx,
          step.to,
          fromIdx,
          step.action
        );
        const edgeKey = `${fromIdx}|${step.action}|${toIdx}`;
        if (seenEdges.has(edgeKey)) {
          continue;
        }
        seenEdges.add(edgeKey);
        const aTo = state.mapped[toIdx];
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
        const path = reconstructPath(state.parents, fromIdx);
        return {
          checkedStates: state.states.length,
          checkedTransitions: stutteringSteps + abstractSteps + 1,
          counterexample: {
            abstractFrom: aFrom,
            abstractTo: aTo,
            action: step.action,
            from: fromState,
            kind: "step",
            to: state.states[toIdx],
            trace: [
              ...path.nodes.map((idx) => state.states[idx]),
              state.states[toIdx],
            ],
          },
          kind: "refinement",
          proved: false,
          refines: false,
        };
      }
    }

    return {
      abstractEdgeKeys: [...abstractEdgeKeys],
      abstractInitKeys,
      abstractSteps,
      checkedStates: state.states.length,
      checkedTransitions: stutteringSteps + abstractSteps,
      edges,
      initialChecked: initialIndices.length,
      initialIndices,
      kind: "refinement",
      mappedKeys: state.mapped.map((m) => valueKey(m)),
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
    const state: RefinementState = {
      indexByKey: new Map(),
      mapped: [],
      parents: new Map(),
      queue: [],
      states: [],
    };
    const initialIndices: number[] = [];
    const abstractInitKeys = new Set<string>();

    for (const rawInit of concreteInit) {
      const idx = yield* internRefinementState(state, ctx, rawInit);
      initialIndices.push(idx);
      const aInit = state.mapped[idx];
      if (!(yield* ctx.checkAbstractInit(aInit))) {
        return {
          checkedStates: state.states.length,
          checkedTransitions: 0,
          counterexample: {
            abstractFrom: aInit,
            from: state.states[idx],
            kind: "init",
            trace: [state.states[idx]],
          },
          kind: "refinement",
          proved: false,
          refines: false,
        };
      }
      abstractInitKeys.add(valueKey(aInit));
    }

    return yield* verifyConcreteTransitions(state, ctx, initialIndices, [
      ...abstractInitKeys,
    ]);
  });

/**
 * Evaluates `proof/refines` in Lion: verifies TLA+ stuttering-invariant
 * refinement `concrete => abstract` under refinement mapping `map(c) -> a`,
 * supporting both explicit finite-state BFS (with replayable certificates)
 * and unbounded symbolic SMT mode (`concrete.vars`).
 */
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
    if (!(isPlainObject(spec.concrete) && isPlainObject(spec.abstract))) {
      return yield* logicError(
        'proof/refines expects "concrete" and "abstract" spec objects.'
      );
    }
    if (typeof spec.map !== "function") {
      return yield* logicError(
        `proof/refines expects "map" to be a refinement mapping function, but found ${show(spec.map)}.`
      );
    }
    if ("vars" in spec.concrete && spec.concrete.vars !== undefined) {
      return yield* proveSymbolicRefinement(
        database,
        spec.concrete,
        spec.abstract,
        spec.map
      );
    }

    const concreteActions = yield* readStringArrayOption(
      spec.concrete,
      "actions",
      "proof/refines concrete"
    );
    const concreteInit = yield* readInitialStates(
      database,
      spec.concrete.init,
      "proof/refines concrete"
    );
    const concreteSucc = yield* makeSuccessorFn(
      database,
      spec.concrete.step,
      concreteActions,
      "proof/refines concrete"
    );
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
