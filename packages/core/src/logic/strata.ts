/**
 * The dependency graph of a logic program: relation reads, opacity, Tarjan's iterative SCC, equality homes, and well-founded stratification.
 */

import {
  type CompiledRule,
  columnOf,
  headsOf,
  type Literal,
  originOf,
  valueOrigins,
} from "@/logic/compile";
import {
  Atom,
  buildOf,
  isArgumentsOnly,
  isForm,
  isObjectOrFn,
  isPlainObject,
  LogicValue,
  lambdaInfo,
  memoWeak,
  mentioned,
  pushMap,
  type RelationInfo,
  relationOf,
  schemaOf,
  schemaParts,
} from "@/logic/terms";

export { mentioned } from "@/logic/terms";

export interface Flow {
  readonly arg: unknown;
  readonly from: string;
  readonly made: boolean;
  readonly rule: CompiledRule;
  /** The relation of the column the value comes from. */
  readonly source: string;
  readonly to: string;
}

interface Frame {
  next: number;
  readonly node: string;
  readonly targets: readonly string[];
}

export interface Stratum {
  readonly members: ReadonlySet<string>;
  readonly rules: readonly CompiledRule[];
  /** True when the stratum contains recursion through `not` (3-valued WFS). */
  readonly wellFounded: boolean;
}

const OPAQUE = new WeakMap<object, boolean>();

/** Computes the updated Tarjan lowlink value as the minimum of current lowlink and candidate index. */
const minTarjanLow = (current: number, candidate: number): number =>
  Math.min(current, candidate);

const isInspectableData = (term: object): boolean =>
  term instanceof LogicValue ||
  typeof term === "function" ||
  Array.isArray(term) ||
  isPlainObject(term);

const isSeen = (fn: object): boolean => {
  const lambda = lambdaInfo(fn);
  return (
    relationOf(fn) !== undefined ||
    schemaOf(fn) !== undefined ||
    buildOf(fn) !== undefined ||
    (lambda === undefined ? isArgumentsOnly(fn) : !lambda.environment)
  );
};

const holdsOpaque = (term: unknown, open: Set<unknown>): boolean => {
  if (!isObjectOrFn(term)) {
    return false;
  }
  const known = OPAQUE.get(term);
  if (known !== undefined || open.has(term)) {
    return known === true;
  }
  if (typeof term === "function" && !isSeen(term)) {
    return true;
  }
  const isData = isInspectableData(term);
  open.add(term);
  const parts = term instanceof LogicValue ? term.parts : schemaParts(term);
  const opaque = !isData || parts.some((part) => holdsOpaque(part, open));
  open.delete(term);
  if (opaque || open.size === 0) {
    OPAQUE.set(term, opaque);
  }
  return opaque;
};

/** True when a term holds something whose reads Lion cannot see. */
export const isOpaque = (term: unknown): boolean =>
  holdsOpaque(term, new Set());

/** The relations a body reads: the ones its relation goals match, and the ones it asks about. */
export const reads = (
  body: readonly Literal[],
  values: readonly unknown[] = []
): RelationInfo[] => [...body, ...values].flatMap(mentioned);

/** The relations a body asks about, under `not`, in a find, or as a value. */
export const asked = (
  body: readonly Literal[],
  values: readonly unknown[] = []
): RelationInfo[] =>
  [
    ...body.flatMap((literal) =>
      literal instanceof Atom ? literal.args : [literal]
    ),
    ...values,
  ].flatMap(mentioned);

const purePositiveIn = (
  term: unknown,
  members: ReadonlySet<string>
): boolean => {
  if (term instanceof Atom) {
    return !term.args.flatMap(mentioned).some((r) => members.has(r.name));
  }
  if (isForm(term, "and", "or")) {
    return term.parts.every((part) => purePositiveIn(part, members));
  }
  if (isForm(term, "exists")) {
    return purePositiveIn(term.parts[1], members);
  }
  return !mentioned(term).some((r) => members.has(r.name));
};

/** The relations a rule asks about in a way that cannot go through recursion. */
export const forbiddenQuestions = (
  body: readonly Literal[],
  values: readonly unknown[],
  members: ReadonlySet<string>
): readonly RelationInfo[] =>
  [
    ...body.flatMap((literal) => {
      if (literal instanceof Atom) {
        return literal.args;
      }
      if (isForm(literal, "not") && purePositiveIn(literal.parts[0], members)) {
        return [];
      }
      return [literal];
    }),
    ...values,
  ]
    .flatMap(mentioned)
    .filter((r) => members.has(r.name));

/** True when any rule in `rules` negates a member of `members`. */
export const hasRecursiveNegation = (
  rules: readonly CompiledRule[],
  members: ReadonlySet<string>
): boolean =>
  rules.some((rule) =>
    rule.body.some(
      (literal) =>
        isForm(literal, "not") &&
        mentioned(literal.parts[0]).some((r) => members.has(r.name))
    )
  );

/** All nodes reachable from `seeds` along `adj` (optionally including `seeds`). */
export const reachableFrom = (
  seeds: Iterable<string>,
  adj: ReadonlyMap<string, Iterable<string>>,
  includeSeeds = true
): Set<string> => {
  const seen = new Set<string>(includeSeeds ? seeds : []);
  const pending = [...seeds];
  while (pending.length > 0) {
    const node = pending.pop() as string;
    for (const next of adj.get(node) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        pending.push(next);
      }
    }
  }
  return seen;
};

const computeFlowsOf = (rule: CompiledRule): readonly Flow[] => {
  const origins = valueOrigins(rule.body);
  return headsOf(rule).flatMap((head) =>
    head.args.flatMap((arg, position) => {
      if (rule.aggregates.includes(position)) {
        return [];
      }
      const orig = originOf(arg, origins);
      const to = columnOf(head.relation.name, position);
      return [...orig.columns].map((entry) => ({
        arg,
        from: entry[0],
        made: orig.made,
        rule,
        source: entry[1],
        to,
      }));
    })
  );
};

const inventorsReaching = (
  rules: readonly CompiledRule[],
  equality: CompiledRule
): string[] => {
  const origins = valueOrigins(equality.body);
  const equated = new Set(
    equality.head.args.flatMap((arg) => [
      ...originOf(arg, origins).columns.keys(),
    ])
  );
  const next = new Map<string, string[]>();
  for (const rule of rules) {
    const flows = rule.equates ? [] : flowsOf(rule);
    for (const flow of flows) {
      pushMap(next, flow.from, flow.to);
    }
  }
  const reaches = (start: string) =>
    [...reachableFrom([start], next)].some((col) => equated.has(col));
  return rules.flatMap((rule) => {
    const inv = rule.invents;
    if (inv === undefined) {
      return [];
    }
    if (
      inv.heads.some((head) =>
        head.args.some(
          (arg, position) =>
            isForm(arg, "some") &&
            reaches(columnOf(head.relation.name, position))
        )
      )
    ) {
      return headsOf(rule).map((head) => head.relation.name);
    }
    return [];
  });
};

const addEqualityEdges = (
  rules: readonly CompiledRule[],
  edges: ReadonlyMap<string, Set<string>>
): void => {
  for (const rule of rules.filter((r) => r.equates)) {
    const read = reads(rule.body).map((r) => r.name);
    for (const inventor of new Set(inventorsReaching(rules, rule))) {
      const invEdges = edges.get(inventor);
      if (invEdges !== undefined) {
        for (const name of read) {
          if (name !== inventor) {
            invEdges.add(name);
          }
        }
      }
    }
  }
};

const computeDependencyEdges = (
  rules: readonly CompiledRule[]
): ReadonlyMap<string, ReadonlySet<string>> => {
  const edges = new Map<string, Set<string>>();
  const add = (
    head: Atom,
    body: readonly Literal[],
    heads?: readonly Atom[]
  ) => {
    const targets = edges.get(head.relation.name) ?? new Set<string>();
    for (const rel of reads(body, head.args)) {
      targets.add(rel.name);
      if (rel.computed !== undefined) {
        edges.set(rel.name, new Set(rel.computed.dependencies));
      }
    }
    for (const other of heads ?? []) {
      if (other.relation.name !== head.relation.name) {
        targets.add(other.relation.name);
      }
    }
    return edges.set(head.relation.name, targets);
  };
  for (const rule of rules) {
    if (rule.equates) {
      continue;
    }
    if (rule.invents === undefined) {
      add(rule.head, rule.body);
    } else {
      for (const head of rule.invents.heads) {
        add(head, rule.body, rule.invents.heads);
      }
    }
  }
  addEqualityEdges(rules, edges);
  return edges;
};

/** Tarjan's algorithm, iterative so deep graphs cannot overflow the stack. */
export const stronglyConnected = (
  nodes: Iterable<string>,
  targets: (node: string) => readonly string[]
): string[][] => {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const work: Frame[] = [];
  const components: string[][] = [];
  const open = (node: string) => {
    low.set(node, index.size);
    index.set(node, index.size);
    stack.push(node);
    onStack.add(node);
    return work.push({ next: 0, node, targets: targets(node) });
  };
  const lower = (node: string, value: number | undefined) =>
    low.set(node, minTarjanLow(low.get(node) ?? 0, value ?? 0));
  const close = (frame: Frame) => {
    const node = frame.node;
    work.pop();
    const caller = work.at(-1);
    if (caller !== undefined) {
      lower(caller.node, low.get(node));
    }
    if (low.get(node) !== index.get(node)) {
      return;
    }
    const component: string[] = [];
    while (stack.length > 0) {
      const member = stack.pop() as string;
      onStack.delete(member);
      component.push(member);
      if (member === node) {
        break;
      }
    }
    return components.push(component);
  };
  for (const root of nodes) {
    if (!index.has(root)) {
      open(root);
    }
    while (work.length > 0) {
      const frame = work.at(-1) as Frame;
      const curNext = frame.next;
      const target = frame.targets[curNext];
      frame.next = curNext + 1;
      if (target === undefined) {
        close(frame);
      } else if (!index.has(target)) {
        open(target);
      } else if (onStack.has(target)) {
        lower(frame.node, index.get(target));
      }
    }
  }
  return components;
};

/** Where an equality rule runs: with the relations of a rule that invents an unknown it can meet. */
export const equalityHome = (
  rule: CompiledRule,
  rules: readonly CompiledRule[]
): string | undefined => inventorsReaching(rules, rule)[0];

/** Groups relations into strongly connected components, ordered so every component comes after the components it depends on. */
export const components = (rules: readonly CompiledRule[]): Set<string>[] => {
  const edges = dependencyEdges(rules);
  return stronglyConnected(edges.keys(), (name) => [
    ...(edges.get(name) ?? []),
  ]).map((component) => new Set(component));
};

const computeStrataOf = (
  rules: readonly CompiledRule[]
): ReadonlyMap<string, Stratum> => {
  const strata = new Map<
    string,
    {
      readonly members: ReadonlySet<string>;
      readonly rules: CompiledRule[];
      wellFounded: boolean;
    }
  >();
  for (const members of components(rules)) {
    const stratum = { members, rules: [], wellFounded: false };
    for (const name of members) {
      strata.set(name, stratum);
    }
  }
  for (const rule of rules) {
    const home = rule.equates
      ? equalityHome(rule, rules)
      : rule.head.relation.name;
    if (home !== undefined) {
      const target = strata.get(home);
      if (target !== undefined) {
        target.rules.push(rule);
      }
    }
  }
  for (const [name, stratum] of strata) {
    if (stratum.rules.length === 0) {
      strata.delete(name);
    } else if (!stratum.wellFounded) {
      stratum.wellFounded = hasRecursiveNegation(
        stratum.rules,
        stratum.members
      );
    }
  }
  return strata;
};

/** Canonical [recursion] error when a non-lattice aggregate crosses recursion. */
export const aggregateThroughRecursionMsg = (
  shownRule: string,
  aggLabel: string,
  dependency: string,
  head: string,
  latticeNames: string,
  isCustom: boolean
): string => {
  const label = isCustom ? aggLabel : `aggregate/${aggLabel}`;
  return `Rule ${shownRule} aggregates with ${label} over "${dependency}", which depends on "${head}". Only ${latticeNames}, or a solver-certified associative, commutative, idempotent merge lambda, can go through recursion.`;
};

/** Canonical [recursion] error when a plain relation participates in an aggregate cycle. */
export const aggregateCycleMsg = (
  plain: string,
  head: string,
  latticeNames: string
): string =>
  `"${plain}" and "${head}" depend on each other, so "${plain}" must aggregate too. Every relation in a recursive cycle through an aggregate must aggregate with ${latticeNames}.`;

/** Canonical [recursion] error when a computed relation depends on itself. */
export const computedNotRecursiveMsg = (
  call: string,
  othersList: string
): string =>
  `${call} reads relations that depend on its own results, through ${othersList}. A computed relation cannot be part of a recursive cycle.`;

/** Canonical [recursion] error when a question depends on a recursive relation. */
export const questionThroughRecursionMsg = (
  shownRule: string,
  dep: string,
  head: string
): string =>
  questionWhileDerivingMsg(
    `${dep}${" (in rule "}${shownRule}${' depending on "'}${head}${'")'}`
  );

/** Canonical [recursion] error when a relation is queried through recursion. */
export const questionWhileDerivingMsg = (name: string): string =>
  `"${name}" cannot be queried recursively: a question, such as a find or a goal used as a value, cannot go through recursion.`;

/** Canonical [recursion] error when a recursive rule invents or computes a new value in its head. */
export const newValueInRecursionMsg = (
  shownRule: string,
  action: string,
  _isInvent: boolean,
  latticeNamesOr: string
): string =>
  `Rule ${shownRule} introduces a new value (${action}) in its head while recursing, which may never finish; compute or invent it outside recursion, or aggregate with ${latticeNamesOr}.`;

/** Canonical [recursion] label describing invented/computed value in a recursive head. */
export const makingRecursionActionLabel = (
  isSome: boolean,
  detail: string
): string => (isSome ? `some ${detail}` : `computed${detail}`);

/** Canonical [recursion] error when a lattice aggregate fails to converge within MAX_LATTICE_ROUNDS. */
export const aggregateConvergesMsg = (
  namesList: string,
  maxRounds: number
): string =>
  `${namesList} kept improving after ${maxRounds} rounds, so evaluation stopped. A cycle can improve a value forever, such as a negative-weight cycle under aggregate/min.`;

/** The values a rule puts in the columns of its head, and where each comes from. */
export const flowsOf: (rule: CompiledRule) => readonly Flow[] =
  memoWeak(computeFlowsOf);

/** Which relations each relation reads, through rules and computations. */
export const dependencyEdges: (
  rules: readonly CompiledRule[]
) => ReadonlyMap<string, ReadonlySet<string>> = memoWeak(
  computeDependencyEdges
);

/** The stratum of each relation that rules derive, by relation name. */
export const strataOf: (
  rules: readonly CompiledRule[]
) => ReadonlyMap<string, Stratum> = memoWeak(computeStrataOf);
