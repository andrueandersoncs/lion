/**
 * General Linear Temporal Logic (LTL / TLA+) model checking over finite
 * labeled transition systems with Weak Fairness (`WF`) and Strong Fairness (`SF`).
 *
 * Supported formula constructors:
 * - `["always", P]` (`[]P`)
 * - `["eventually", P]` (`<>P`)
 * - `["leads-to", P, Q]` (`[](P => <>Q)`)
 * - `["until", P, Q]` (`P U Q`)
 * - `["weak-until", P, Q]` (`P W Q`)
 * - `["next", P]` (`X P`)
 * - `["and", ...]`, `["or", ...]`, `["not", P]`, `["implies", A, B]`
 * - Atomic state predicates (function, relation, string/number/boolean literal)
 *
 * Algorithm: negates `φ` to Negation Normal Form (NNF), builds a Generalized
 * Büchi Automaton (GBA) via tableau expansion, forms the synchronous product
 * with the transition system, and runs Tarjan + Emerson-Lei fair-SCC elimination
 * enforcing BOTH all GBA acceptance sets AND all `WF`/`SF` fairness constraints.
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import {
  dualOp,
  dualTemporalOp,
  isValidProductEdgeIndices,
} from "@/logic/ltl-kernel";
import { stronglyConnected } from "@/logic/strata";
import { isPlainObject, show } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export type NnfFormula =
  | { readonly kind: "true" }
  | { readonly kind: "false" }
  | { readonly id: number; readonly kind: "atom"; readonly neg: boolean }
  | {
      readonly kind: "and";
      readonly left: NnfFormula;
      readonly right: NnfFormula;
    }
  | {
      readonly kind: "or";
      readonly left: NnfFormula;
      readonly right: NnfFormula;
    }
  | { readonly kind: "next"; readonly sub: NnfFormula }
  | {
      readonly kind: "until";
      readonly left: NnfFormula;
      readonly right: NnfFormula;
    }
  | {
      readonly kind: "release";
      readonly left: NnfFormula;
      readonly right: NnfFormula;
    };

export interface ParsedLtl {
  readonly atoms: readonly unknown[];
  readonly nnfNegated: NnfFormula;
}

const nnfKey = (f: NnfFormula): string => {
  switch (f.kind) {
    case "true":
      return "T";
    case "false":
      return "F";
    case "atom":
      return f.neg ? `!a${f.id}` : `a${f.id}`;
    case "next":
      return `X(${nnfKey(f.sub)})`;
    case "and":
      return `(${nnfKey(f.left)}&${nnfKey(f.right)})`;
    case "or":
      return `(${nnfKey(f.left)}|${nnfKey(f.right)})`;
    case "until":
      return `(${nnfKey(f.left)}U${nnfKey(f.right)})`;
    default:
      return `(${nnfKey(f.left)}R${nnfKey(f.right)})`;
  }
};

const foldBinary = (
  op: "and" | "or",
  items: readonly NnfFormula[]
): NnfFormula =>
  items
    .slice(1)
    .reduce(
      (acc, cur) => ({ kind: op, left: acc, right: cur }),
      items[0] as NnfFormula
    );

const parseListConnective = (
  op: "and" | "or",
  items: readonly unknown[],
  neg: boolean,
  atoms: unknown[]
): Effect.Effect<NnfFormula, EvaluationError> =>
  Effect.gen(function* () {
    const parts: NnfFormula[] = [];
    for (const item of items) {
      parts.push(yield* parseNnf(item, neg, atoms));
    }
    return foldBinary(dualOp(op, neg), parts);
  });

const parseTemporalUnary = (
  head: "always" | "eventually" | "next" | "not",
  arg: unknown,
  neg: boolean,
  atoms: unknown[]
): Effect.Effect<NnfFormula, EvaluationError> =>
  Effect.gen(function* () {
    if (head === "not") {
      return yield* parseNnf(arg, !neg, atoms);
    }
    const sub = yield* parseNnf(arg, neg, atoms);
    if (head === "next") {
      return { kind: "next", sub };
    }
    const isUntil = head === "always" ? neg : !neg;
    return isUntil
      ? { kind: "until", left: { kind: "true" }, right: sub }
      : { kind: "release", left: { kind: "false" }, right: sub };
  });

const parseTemporalBinary = (
  head: "implies" | "leads-to" | "until" | "weak-until",
  a: unknown,
  b: unknown,
  neg: boolean,
  atoms: unknown[]
): Effect.Effect<NnfFormula, EvaluationError> =>
  Effect.gen(function* () {
    if (head === "implies") {
      return yield* parseNnf(["or", ["not", a], b], neg, atoms);
    }
    if (head === "leads-to") {
      return yield* parseNnf(
        ["always", ["implies", a, ["eventually", b]]],
        neg,
        atoms
      );
    }
    if (head === "weak-until") {
      return yield* parseNnf(
        ["or", ["until", a, b], ["always", a]],
        neg,
        atoms
      );
    }
    const left = yield* parseNnf(a, neg, atoms);
    const right = yield* parseNnf(b, neg, atoms);
    return { kind: dualTemporalOp("until", neg), left, right };
  });

const UNARY_LTL_OPS = new Set(["always", "eventually", "next", "not"]);
const BINARY_LTL_OPS = new Set(["implies", "leads-to", "until", "weak-until"]);

const parseNnf = (
  raw: unknown,
  neg: boolean,
  atoms: unknown[]
): Effect.Effect<NnfFormula, EvaluationError> => {
  if (typeof raw === "boolean") {
    const val = neg ? !raw : raw;
    return Effect.succeed({ kind: val ? "true" : "false" } as const);
  }
  if (!Array.isArray(raw) || raw.length === 0 || typeof raw[0] !== "string") {
    const id = atoms.length;
    atoms.push(raw);
    return Effect.succeed({ id, kind: "atom", neg } as const);
  }
  const head = raw[0];
  if ((head === "and" || head === "or") && raw.length >= 2) {
    return parseListConnective(head, raw.slice(1), neg, atoms);
  }
  if (UNARY_LTL_OPS.has(head) && raw.length === 2) {
    return parseTemporalUnary(
      head as "always" | "eventually" | "next" | "not",
      raw[1],
      neg,
      atoms
    );
  }
  if (BINARY_LTL_OPS.has(head) && raw.length === 3) {
    return parseTemporalBinary(
      head as "implies" | "leads-to" | "until" | "weak-until",
      raw[1],
      raw[2],
      neg,
      atoms
    );
  }
  return logicError(
    `proof/liveness unsupported temporal formula ${show(raw)}.`
  );
};

/** Parses an LTL formula into its negated NNF and collected atomic predicates. */
export const parseNegatedLtl = (
  formula: unknown
): Effect.Effect<ParsedLtl, EvaluationError> =>
  Effect.gen(function* () {
    const atoms: unknown[] = [];
    const nnfNegated = yield* parseNnf(formula, true, atoms);
    return { atoms, nnfNegated };
  });

interface GbaNode {
  readonly id: number;
  readonly incoming: Set<number>;
  readonly next: Map<string, NnfFormula>;
  readonly now: Map<string, NnfFormula>;
}

interface Gba {
  readonly acceptSets: readonly ReadonlySet<number>[];
  readonly initial: readonly number[];
  readonly nodes: readonly GbaNode[];
  readonly transitions: ReadonlyMap<number, readonly number[]>;
}

const collectUntilSubformulas = (
  f: NnfFormula,
  out: Map<string, Extract<NnfFormula, { readonly kind: "until" }>>
): void => {
  if (f.kind === "until") {
    out.set(nnfKey(f), f);
  }
  if (f.kind === "next") {
    collectUntilSubformulas(f.sub, out);
  } else if (
    f.kind === "and" ||
    f.kind === "or" ||
    f.kind === "until" ||
    f.kind === "release"
  ) {
    collectUntilSubformulas(f.left, out);
    collectUntilSubformulas(f.right, out);
  }
};

const contradictsNow = (
  f: NnfFormula,
  now: ReadonlyMap<string, NnfFormula>
): boolean => {
  if (f.kind === "false") {
    return true;
  }
  if (f.kind === "atom") {
    const opp = f.neg ? `a${f.id}` : `!a${f.id}`;
    return now.has(opp);
  }
  return false;
};

interface TableauWork {
  readonly incoming: Set<number>;
  readonly newForms: NnfFormula[];
  readonly next: Map<string, NnfFormula>;
  readonly now: Map<string, NnfFormula>;
}

const cloneWork = (w: TableauWork): TableauWork => ({
  incoming: new Set(w.incoming),
  newForms: [...w.newForms],
  next: new Map(w.next),
  now: new Map(w.now),
});

const mapsEqual = (
  a: ReadonlyMap<string, unknown>,
  b: ReadonlyMap<string, unknown>
): boolean => {
  if (a.size !== b.size) {
    return false;
  }
  for (const k of a.keys()) {
    if (!b.has(k)) {
      return false;
    }
  }
  return true;
};

const splitBinaryWork = (
  base: TableauWork,
  f: Extract<NnfFormula, { readonly kind: "or" | "release" | "until" }>
): [TableauWork, TableauWork] => {
  const b1 = cloneWork(base);
  const b2 = cloneWork(base);
  if (f.kind === "or") {
    b1.newForms.push(f.left);
    b2.newForms.push(f.right);
  } else if (f.kind === "until") {
    b1.newForms.push(f.left);
    b1.next.set(nnfKey(f), f);
    b2.newForms.push(f.right);
  } else {
    b1.newForms.push(f.right);
    b1.next.set(nnfKey(f), f);
    b2.newForms.push(f.left, f.right);
  }
  return [b1, b2];
};

const finalizeTableauNode = (
  cur: TableauWork,
  nodes: GbaNode[],
  stack: TableauWork[]
): void => {
  const existing = nodes.find(
    (n) => mapsEqual(n.now, cur.now) && mapsEqual(n.next, cur.next)
  );
  if (existing !== undefined) {
    for (const inc of cur.incoming) {
      existing.incoming.add(inc);
    }
    return;
  }
  const id = nodes.length;
  nodes.push({ id, incoming: cur.incoming, next: cur.next, now: cur.now });
  stack.push({
    incoming: new Set([id]),
    newForms: [...cur.next.values()],
    next: new Map(),
    now: new Map(),
  });
};

const stepTableauWork = (cur: TableauWork, stack: TableauWork[]): void => {
  const f = cur.newForms.pop() as NnfFormula;
  const key = nnfKey(f);
  if (cur.now.has(key)) {
    stack.push(cur);
    return;
  }
  if (contradictsNow(f, cur.now)) {
    return;
  }
  cur.now.set(key, f);
  if (f.kind === "true" || f.kind === "atom") {
    stack.push(cur);
  } else if (f.kind === "and") {
    cur.newForms.push(f.left, f.right);
    stack.push(cur);
  } else if (f.kind === "next") {
    cur.next.set(nnfKey(f.sub), f.sub);
    stack.push(cur);
  } else if (f.kind === "or" || f.kind === "until" || f.kind === "release") {
    const [b1, b2] = splitBinaryWork(cur, f);
    stack.push(b2, b1);
  }
};

const buildGbaAcceptSets = (
  root: NnfFormula,
  nodes: readonly GbaNode[]
): readonly ReadonlySet<number>[] => {
  const untils = new Map<
    string,
    Extract<NnfFormula, { readonly kind: "until" }>
  >();
  collectUntilSubformulas(root, untils);
  const acceptSets: Set<number>[] = [];
  for (const [uKey, uForm] of untils) {
    const rKey = nnfKey(uForm.right);
    const set = new Set<number>();
    for (const node of nodes) {
      if (!node.now.has(uKey) || node.now.has(rKey)) {
        set.add(node.id);
      }
    }
    acceptSets.push(set);
  }
  return acceptSets;
};

const expandTableau = (root: NnfFormula): Gba => {
  const nodes: GbaNode[] = [];
  const stack: TableauWork[] = [
    {
      incoming: new Set([-1]),
      newForms: [root],
      next: new Map(),
      now: new Map(),
    },
  ];
  const MAX_GBA_NODES = 256;

  while (stack.length > 0 && nodes.length < MAX_GBA_NODES) {
    const cur = stack.pop() as TableauWork;
    if (cur.newForms.length === 0) {
      finalizeTableauNode(cur, nodes, stack);
    } else {
      stepTableauWork(cur, stack);
    }
  }

  const initial: number[] = [];
  const transitions = new Map<number, number[]>();
  for (const node of nodes) {
    for (const src of node.incoming) {
      if (src === -1) {
        initial.push(node.id);
      } else {
        const list = transitions.get(src) ?? [];
        list.push(node.id);
        transitions.set(src, list);
      }
    }
  }
  return {
    acceptSets: buildGbaAcceptSets(root, nodes),
    initial,
    nodes,
    transitions,
  };
};

const gbaNodeMatchesState = (
  node: GbaNode,
  atomMatches: readonly ReadonlySet<number>[],
  stateIdx: number
): boolean => {
  for (const f of node.now.values()) {
    if (f.kind !== "atom") {
      continue;
    }
    const holds = atomMatches[f.id]?.has(stateIdx) === true;
    if (f.neg ? holds : !holds) {
      return false;
    }
  }
  return true;
};

export interface LtlEdge {
  readonly action: string;
  readonly from: number;
  readonly to: number;
}

export interface LtlCheckInput {
  readonly atomMatches: readonly ReadonlySet<number>[];
  readonly edges: readonly LtlEdge[];
  readonly initial: readonly number[];
  readonly nnfNegated: NnfFormula;
  readonly sf: readonly string[];
  readonly states: readonly unknown[];
  readonly stuttering: boolean;
  readonly wf: readonly string[];
}

export interface LtlCertificate {
  readonly acceptSets: readonly (readonly number[])[];
  readonly actions: readonly string[];
  readonly checkedStates: number;
  readonly checkedTransitions: number;
  readonly edges: readonly (readonly [number, number, number])[];
  readonly enabledByAction?: Readonly<Record<string, readonly number[]>>;
  readonly initial: readonly number[];
  readonly kind: "ltl";
  readonly origState?: readonly number[];
  readonly productStates: number;
  readonly proved: true;
  readonly sf: readonly string[];
  readonly stuttering: boolean;
  readonly wf: readonly string[];
}

export interface LtlLasso {
  readonly cycle: readonly unknown[];
  readonly cycleActions: readonly string[];
  readonly kind: "lasso";
  readonly prefix: readonly unknown[];
  readonly prefixActions: readonly string[];
}

export type LtlCheckResult =
  | (LtlCertificate & { readonly holds: true })
  | {
      readonly checkedStates: number;
      readonly checkedTransitions: number;
      readonly counterexample: LtlLasso;
      readonly holds: false;
      readonly kind: "ltl";
      readonly proved: false;
    };

interface ProductGraph {
  readonly acceptSets: readonly ReadonlySet<number>[];
  readonly adj: Map<number, { readonly action: string; readonly to: number }[]>;
  readonly edges: {
    readonly action: string;
    readonly from: number;
    readonly to: number;
  }[];
  readonly initial: number[];
  readonly origState: number[];
  readonly size: number;
}

const buildSystemAdj = (input: LtlCheckInput): Map<number, LtlEdge[]> => {
  const sysAdj = new Map<number, LtlEdge[]>();
  for (const e of input.edges) {
    const list = sysAdj.get(e.from) ?? [];
    list.push(e);
    sysAdj.set(e.from, list);
  }
  if (!input.stuttering) {
    return sysAdj;
  }
  for (let s = 0; s < input.states.length; s += 1) {
    const list = sysAdj.get(s) ?? [];
    if (!list.some((e) => e.to === s)) {
      list.push({ action: "stutter", from: s, to: s });
    }
    sysAdj.set(s, list);
  }
  return sysAdj;
};

const liftAcceptSets = (
  gba: Gba,
  gbaOf: readonly number[]
): readonly ReadonlySet<number>[] =>
  gba.acceptSets.map((gbaSet) => {
    const pSet = new Set<number>();
    for (let pid = 0; pid < gbaOf.length; pid += 1) {
      if (gbaSet.has(gbaOf[pid] as number)) {
        pSet.add(pid);
      }
    }
    return pSet;
  });

const buildProductGraph = (input: LtlCheckInput, gba: Gba): ProductGraph => {
  const sysAdj = buildSystemAdj(input);
  const pairToId = new Map<string, number>();
  const origState: number[] = [];
  const gbaOf: number[] = [];
  const queue: number[] = [];
  const initial: number[] = [];

  const intern = (s: number, q: number): number => {
    const key = `${s}|${q}`;
    const existing = pairToId.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const id = origState.length;
    pairToId.set(key, id);
    origState.push(s);
    gbaOf.push(q);
    queue.push(id);
    return id;
  };

  for (const s0 of input.initial) {
    for (const q0 of gba.initial) {
      const node = gba.nodes[q0];
      if (
        node !== undefined &&
        gbaNodeMatchesState(node, input.atomMatches, s0)
      ) {
        initial.push(intern(s0, q0));
      }
    }
  }

  const edges: {
    readonly action: string;
    readonly from: number;
    readonly to: number;
  }[] = [];
  const adj = new Map<
    number,
    { readonly action: string; readonly to: number }[]
  >();
  for (const pid of queue) {
    const s = origState[pid] as number;
    const q = gbaOf[pid] as number;
    const nextQs = gba.transitions.get(q) ?? [];
    const out: { readonly action: string; readonly to: number }[] = [];
    for (const e of sysAdj.get(s) ?? []) {
      for (const nq of nextQs) {
        const node = gba.nodes[nq];
        if (
          node !== undefined &&
          gbaNodeMatchesState(node, input.atomMatches, e.to)
        ) {
          const toId = intern(e.to, nq);
          edges.push({ action: e.action, from: pid, to: toId });
          out.push({ action: e.action, to: toId });
        }
      }
    }
    adj.set(pid, out);
  }

  return {
    acceptSets: liftAcceptSets(gba, gbaOf),
    adj,
    edges,
    initial,
    origState,
    size: origState.length,
  };
};

/** True when `members` has at least one cycle (size > 1 or an internal self-loop). */
export const isNonTrivialScc = (
  members: ReadonlySet<number>,
  adj: ReadonlyMap<number, readonly { readonly to: number }[]>
): boolean => {
  if (members.size > 1) {
    return true;
  }
  for (const u of members) {
    if ((adj.get(u) ?? []).some((e) => e.to === u)) {
      return true;
    }
  }
  return false;
};

const actionsTakenInScc = (
  members: ReadonlySet<number>,
  adj: ReadonlyMap<
    number,
    readonly { readonly action: string; readonly to: number }[]
  >,
  origState: readonly number[]
): Set<string> => {
  const taken = new Set<string>();
  for (const u of members) {
    for (const e of adj.get(u) ?? []) {
      if (members.has(e.to) && origState[u] !== origState[e.to]) {
        taken.add(e.action);
      }
    }
  }
  return taken;
};

/** Checks whether SCC `members` violates any `WF(a)` or `SF(a)` constraint. */
export const findFairnessViolation = (
  members: ReadonlySet<number>,
  taken: ReadonlySet<string>,
  enabledByAction: ReadonlyMap<string, ReadonlySet<number>>,
  wf: readonly string[],
  sf: readonly string[]
): { readonly action: string; readonly rule: "sf" | "wf" } | undefined => {
  const wfFail = wf.find((a) => {
    const en = enabledByAction.get(a);
    return (
      !taken.has(a) && en !== undefined && [...members].every((u) => en.has(u))
    );
  });
  if (wfFail !== undefined) {
    return { action: wfFail, rule: "wf" };
  }
  const sfFail = sf.find((a) => {
    const en = enabledByAction.get(a);
    return (
      !taken.has(a) && en !== undefined && [...members].some((u) => en.has(u))
    );
  });
  return sfFail === undefined ? undefined : { action: sfFail, rule: "sf" };
};

interface ProductFairEnv {
  readonly acceptSets: readonly ReadonlySet<number>[];
  readonly adj: ReadonlyMap<
    number,
    readonly { readonly action: string; readonly to: number }[]
  >;
  readonly enabledByAction: ReadonlyMap<string, ReadonlySet<number>>;
  readonly origState: readonly number[];
  readonly sf: readonly string[];
  readonly wf: readonly string[];
}

const findProductFairAcceptingScc = (
  subset: ReadonlySet<number>,
  env: ProductFairEnv
): ReadonlySet<number> | undefined => {
  if (subset.size === 0) {
    return undefined;
  }
  const sccs = stronglyConnected([...subset].map(String), (id) =>
    (env.adj.get(Number(id)) ?? [])
      .filter((e) => subset.has(e.to))
      .map((e) => String(e.to))
  );
  for (const raw of sccs) {
    const members = new Set(raw.map(Number));
    const missesAccept = env.acceptSets.some(
      (acc) => ![...members].some((u) => acc.has(u))
    );
    if (!isNonTrivialScc(members, env.adj) || missesAccept) {
      continue;
    }
    const taken = actionsTakenInScc(members, env.adj, env.origState);
    const issue = findFairnessViolation(
      members,
      taken,
      env.enabledByAction,
      env.wf,
      env.sf
    );
    if (issue === undefined) {
      return members;
    }
    if (issue.rule === "sf") {
      const en = env.enabledByAction.get(issue.action) as ReadonlySet<number>;
      const pruned = new Set([...members].filter((u) => !en.has(u)));
      const sub = findProductFairAcceptingScc(pruned, env);
      if (sub !== undefined) {
        return sub;
      }
    }
  }
  return undefined;
};

export interface BfsNode {
  readonly action?: string;
  readonly parent?: number;
}

/** Computes reachable node indices and shortest BFS parent pointers from `seeds`. */
export const bfsParents = (
  seeds: readonly number[],
  adj: ReadonlyMap<
    number,
    readonly { readonly action: string; readonly to: number }[]
  >,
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
    for (const e of adj.get(u) ?? []) {
      if ((allowed === undefined || allowed.has(e.to)) && !seen.has(e.to)) {
        seen.set(e.to, { action: e.action, parent: u });
        queue.push(e.to);
      }
    }
  }
  return seen;
};

/** Reconstructs the state path and action labels from BFS parent pointers. */
export const reconstructPath = (
  parents: ReadonlyMap<number, BfsNode>,
  target: number
): { readonly actions: string[]; readonly nodes: number[] } => {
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

const buildProductLasso = (
  scc: ReadonlySet<number>,
  product: ProductGraph,
  states: readonly unknown[]
): LtlLasso => {
  const entry = scc.values().next().value as number;
  const fromInit = bfsParents(product.initial, product.adj);
  const pre = reconstructPath(fromInit, entry);

  // Build cycle starting at entry that visits a representative of each accept set
  const cycleNodes: number[] = [entry];
  const cycleActions: string[] = [];
  let cur = entry;
  for (const acc of product.acceptSets) {
    const target = [...scc].find((u) => acc.has(u));
    if (target !== undefined && target !== cur) {
      const seg = reconstructPath(bfsParents([cur], product.adj, scc), target);
      cycleNodes.push(...seg.nodes.slice(1));
      cycleActions.push(...seg.actions);
      cur = target;
    }
  }
  const backEdge = (product.adj.get(cur) ?? []).find(
    (e) => e.to === entry && scc.has(e.to)
  );
  if (backEdge === undefined) {
    const firstHop = (product.adj.get(cur) ?? []).find((e) => scc.has(e.to));
    if (firstHop !== undefined) {
      const seg = reconstructPath(
        bfsParents([firstHop.to], product.adj, scc),
        entry
      );
      cycleNodes.push(firstHop.to, ...seg.nodes.slice(1));
      cycleActions.push(firstHop.action, ...seg.actions);
    }
  } else {
    cycleNodes.push(entry);
    cycleActions.push(backEdge.action);
  }
  return {
    cycle: cycleNodes.map((pid) => states[product.origState[pid] as number]),
    cycleActions,
    kind: "lasso",
    prefix: pre.nodes.map((pid) => states[product.origState[pid] as number]),
    prefixActions: pre.actions,
  };
};

const computeEnabledProductSets = (
  inputEdges: readonly LtlEdge[],
  product: ProductGraph
): Map<string, Set<number>> => {
  const sysEnabled = new Map<string, Set<number>>();
  for (const e of inputEdges) {
    if (e.from === e.to) {
      continue;
    }
    const set = sysEnabled.get(e.action) ?? new Set<number>();
    set.add(e.from);
    sysEnabled.set(e.action, set);
  }
  const map = new Map<string, Set<number>>();
  for (const [action, sysSet] of sysEnabled) {
    const pSet = new Set<number>();
    for (let pid = 0; pid < product.size; pid += 1) {
      if (sysSet.has(product.origState[pid] as number)) {
        pSet.add(pid);
      }
    }
    if (pSet.size > 0) {
      map.set(action, pSet);
    }
  }
  return map;
};

/** Checks an arbitrary LTL formula over a finite transition system under WF/SF. */
export const checkGeneralLtl = (input: LtlCheckInput): LtlCheckResult => {
  const gba = expandTableau(input.nnfNegated);
  const product = buildProductGraph(input, gba);
  const allNodes = new Set(Array.from({ length: product.size }, (_, i) => i));
  const enabledByAction = computeEnabledProductSets(input.edges, product);
  const badScc = findProductFairAcceptingScc(allNodes, {
    acceptSets: product.acceptSets,
    adj: product.adj,
    enabledByAction,
    origState: product.origState,
    sf: input.sf,
    wf: input.wf,
  });
  if (badScc !== undefined) {
    return {
      checkedStates: input.states.length,
      checkedTransitions: input.edges.length,
      counterexample: buildProductLasso(badScc, product, input.states),
      holds: false,
      kind: "ltl",
      proved: false,
    };
  }
  const actionList = [...new Set(product.edges.map((e) => e.action))];
  const actionIdx = new Map(actionList.map((a, i) => [a, i]));
  const enabledObj: Record<string, readonly number[]> = {};
  for (const [action, set] of enabledByAction) {
    enabledObj[action] = [...set];
  }
  return {
    acceptSets: product.acceptSets.map((s) => [...s]),
    actions: actionList,
    checkedStates: input.states.length,
    checkedTransitions: input.edges.length,
    edges: product.edges.map((e) => [
      e.from,
      actionIdx.get(e.action) ?? 0,
      e.to,
    ]),
    enabledByAction: enabledObj,
    holds: true,
    initial: product.initial,
    kind: "ltl",
    origState: product.origState,
    productStates: product.size,
    proved: true,
    sf: input.sf,
    stuttering: input.stuttering,
    wf: input.wf,
  };
};

const isLtlCertHeader = (cert: Record<string, unknown>): boolean =>
  cert.kind === "ltl" &&
  cert.proved === true &&
  typeof cert.productStates === "number" &&
  Number.isInteger(cert.productStates) &&
  cert.productStates >= 0 &&
  Array.isArray(cert.actions) &&
  Array.isArray(cert.edges) &&
  Array.isArray(cert.initial) &&
  Array.isArray(cert.acceptSets) &&
  Array.isArray(cert.wf) &&
  Array.isArray(cert.sf);

const parseLtlCertEdge = (
  raw: unknown,
  n: number,
  actions: readonly string[]
):
  | { readonly action: string; readonly from: number; readonly to: number }
  | undefined => {
  if (!Array.isArray(raw) || raw.length !== 3) {
    return undefined;
  }
  const [from, actIdx, to] = raw;
  if (
    typeof from !== "number" ||
    typeof actIdx !== "number" ||
    typeof to !== "number" ||
    !isValidProductEdgeIndices(from, actIdx, to, n, actions.length)
  ) {
    return undefined;
  }
  return { action: actions[actIdx] as string, from, to };
};

const hydrateEnabledMap = (
  cert: Record<string, unknown>,
  fallback: Map<string, Set<number>>
): Map<string, Set<number>> => {
  if (!isPlainObject(cert.enabledByAction)) {
    return fallback;
  }
  const map = new Map<string, Set<number>>();
  for (const [action, list] of Object.entries(cert.enabledByAction)) {
    if (Array.isArray(list)) {
      map.set(
        action,
        new Set(list.filter((x): x is number => typeof x === "number"))
      );
    }
  }
  return map;
};

/** Trusted kernel verifier for `kind: "ltl"` certificates. */
export const checkLtlCertificate = (cert: Record<string, unknown>): boolean => {
  if (!isLtlCertHeader(cert)) {
    return false;
  }
  const n = cert.productStates as number;
  const rawActions = cert.actions as readonly unknown[];
  const actions = rawActions.filter((a): a is string => typeof a === "string");
  if (actions.length !== rawActions.length) {
    return false;
  }
  const adj = new Map<
    number,
    { readonly action: string; readonly to: number }[]
  >();
  const fallbackEnabled = new Map<string, Set<number>>();
  const origState =
    Array.isArray(cert.origState) && cert.origState.length === n
      ? cert.origState.filter((x): x is number => typeof x === "number")
      : Array.from({ length: n }, (_, i) => i);
  if (origState.length !== n) {
    return false;
  }
  for (const raw of cert.edges as readonly unknown[]) {
    const parsed = parseLtlCertEdge(raw, n, actions);
    if (parsed === undefined) {
      return false;
    }
    const list = adj.get(parsed.from) ?? [];
    list.push({ action: parsed.action, to: parsed.to });
    adj.set(parsed.from, list);
    if (origState[parsed.from] !== origState[parsed.to]) {
      const set = fallbackEnabled.get(parsed.action) ?? new Set<number>();
      set.add(parsed.from);
      fallbackEnabled.set(parsed.action, set);
    }
  }
  const acceptSets: Set<number>[] = [];
  for (const rawSet of cert.acceptSets as readonly unknown[]) {
    if (!Array.isArray(rawSet)) {
      return false;
    }
    acceptSets.push(
      new Set(rawSet.filter((x): x is number => typeof x === "number"))
    );
  }
  const wf = (cert.wf as readonly unknown[]).filter(
    (a): a is string => typeof a === "string"
  );
  const sf = (cert.sf as readonly unknown[]).filter(
    (a): a is string => typeof a === "string"
  );
  const enabledByAction = hydrateEnabledMap(cert, fallbackEnabled);
  return (
    findProductFairAcceptingScc(
      new Set(Array.from({ length: n }, (_, i) => i)),
      { acceptSets, adj, enabledByAction, origState, sf, wf }
    ) === undefined
  );
};

export const isLtlSpec = (spec: Record<string, unknown>): boolean =>
  isPlainObject(spec) && "formula" in spec && spec.formula !== undefined;
