/**
 * Incremental Differential Dataflow (Z-set / multi-stage weight) engine for Lion Datalog maintenance and existential invention.
 */

import { Effect } from "effect";
import { LogicError, logicError } from "@/errors/evaluation";
import { aggregator, isMultiplicitySensitive } from "@/logic/aggregates";
import { tryAsofRule } from "@/logic/asof-join";
import {
  type CompiledRule,
  compilable,
  headsOf,
  isPlainRule,
  type Literal,
  makesValues,
  planLiterals,
} from "@/logic/compile";
import { guarded } from "@/logic/magic";
import { originalName } from "@/logic/magic-kernel";
import {
  addNet,
  aggregateKind,
  aggregateProblem,
  changedEach,
  compareAnswers,
  compareMatches,
  complete,
  type Derivation,
  depthOf,
  derivedRow,
  each,
  ensure,
  type Inventions,
  inventedBy,
  justify,
  keeping,
  keyColumns,
  type LogicEffect,
  MAX_LATTICE_ROUNDS,
  type Match,
  type Model,
  matchValues,
  NO_VARS,
  occurs,
  plainRow,
  plainTuple,
  type Reader,
  type Rows,
  registerRowDeriver,
  rewriteInventedUnknowns,
  rowProblem,
  rowsOf,
  type Sink,
  selectsAlone,
  splitNet,
  startingFacts,
  type Tuple,
  TupleSet,
  tupleOf,
  tupleSetOf,
  type Vars,
} from "@/logic/model";
import {
  keyConflictDerivedMsg,
  keyConflictDiffMsg,
} from "@/logic/query-options";
import { trySelfJoinAggregateRule } from "@/logic/self-join-aggregate";
import { aggregateConvergesMsg, type Stratum } from "@/logic/strata";
import {
  Atom,
  addMapSet,
  answerKey,
  callsOf,
  compareValues,
  getMapMap,
  getOrSet,
  isForm,
  isGroundValue,
  isPlainObject,
  LogicValue,
  LogicVariable,
  type MergeKind,
  memoWeak,
  mentioned,
  ownVariables,
  patternParts,
  pushMap,
  type RelationInfo,
  sameValue,
  show,
  Unknown,
  valueChildren,
  valueKey,
} from "@/logic/terms";
import {
  candidateLevel,
  endOf,
  intersectFrom,
  intersectUntil,
  intervalHoldsAt,
  isHiddenRelation,
  nextStageStart,
  stageOf,
} from "@/logic/weights-kernel";
import { tryWindowTreeRule } from "@/logic/window-segment-tree";
import {
  isNumber,
  type LionNumber,
  product,
  quotient,
  sum,
} from "@/numbers/exact";

export interface Entry {
  /** The level the row is held from, or `NEVER`. */
  from: number;
  readonly key: string;
  /** The least level a candidate has, when `n` is above zero. */
  level: number;
  /** The candidates at higher levels, counted by level. */
  more: Map<number, number> | undefined;
  /** The number of candidates at `level`. */
  n: number;
  /** True while the row is among the rows goals read. */
  placed: boolean;
  /** The level the entry waits to be settled at, or `NEVER`. */
  queued: number;
  readonly relation: string;
  /**
   * The level answers can use the row from: the level it is held from, or
   * the one after when it came beside a row with its key.
   */
  seen: number;
  readonly tuple: Tuple;
  /** The level the row is held until, when a value in it stops being least. */
  until: number;
}

interface Somes<K> {
  delete(key: K): boolean;
  get(key: K): Some | undefined;
  set(key: K, value: Some): unknown;
}

interface Tally {
  /** False once a value is not a number, which a running total cannot hold. */
  exact: boolean;
  n: number;
  total: LionNumber;
  readonly values: Map<string, [unknown, number]>;
}

interface Fold {
  /** The head values, with null where the head combines. */
  readonly key: Tuple;
  /** For each level, the values its candidates give each aggregate. */
  readonly levels: Map<number, Tally[]>;
  readonly relation: string;
  readonly rule: CompiledRule;
  /** The least level whose candidates changed since the rows were worked out. */
  since: number;
  /** Each row it gives: the level it is from, the row, and the row's key. */
  versions: (readonly [number, Tuple, string])[];
}

interface Answer {
  readonly fold: Fold;
  readonly values: readonly unknown[];
}

interface Chase {
  /** The pairs that are held, by the key of each value they join. */
  readonly adjacent: Map<string, Some>;
  /** The rows that ended and gave each row a candidate, by that row. */
  readonly formers: WeakMap<Entry, Some>;
  /** How each unknown a class writes as another is written, by its own key. */
  readonly history: Map<string, History>;
  /** The rows that hold each unknown, however deep, by its own key. */
  readonly holders: Map<string, Some>;
  /** The candidate each row that ended gives the row it became. */
  readonly images: Map<Entry, readonly [Entry, number]>;
  /** The unknowns the group's rules invented, by their own keys. */
  readonly invented: Set<string>;
  /** The answers of rules that invent whose head no row gave, so they did. */
  readonly inventing: Set<Entry>;
  /**
   * The rows with its key each row gave pairs with when it met them, as it
   * came. Whether a key can make two values one depends on which unknowns
   * facts hold, so what two rows gave is taken away as it was given.
   */
  readonly paired: WeakMap<Entry, Set<Entry>>;
  /** Each value a pair joins, by key. */
  readonly values: Map<string, unknown>;
  /** The answers that invent, by what a row must hold to give their head. */
  readonly watching: Map<string, Some>;
}

export interface Support {
  /** What each answer that counts once gives, by its row. */
  readonly answers: Map<Entry, Answer>;
  readonly chase: Chase | undefined;
  /**
   * The rows that hold with another row's key, by relation and key, when
   * some do: the next change checks them against their key again, as it
   * checks the rows it gives.
   */
  clashing: ReadonlyMap<string, ReadonlySet<string>> | undefined;
  /** The level a row that combines is held until, when a better one comes. */
  readonly ends: Map<Entry, number>;
  /** True when a flat rule used a threshold-gated ASOF or Window Segment Tree fast path, so incremental followRows re-derives the stratum cleanly. */
  fastAggregateUsed?: boolean;
  /**
   * True for a group whose rules read nothing of its own: every candidate
   * has the lowest level, so a row keeps a weight and no entry.
   */
  readonly flat: boolean;
  /** The candidates of each row that combines, by relation and head values. */
  readonly folds: Map<string, Fold>;
  /** The rows that ended, by relation. */
  readonly past: Map<string, TupleSet>;
  /**
   * Why the rows that hold break a key, when they do: a question about the
   * group fails with it.
   */
  problem: string | undefined;
  /**
   * The entries that are in no table of rows, by relation and key: a row
   * that waits for its level, and every row of the relations the group
   * keeps for itself.
   */
  readonly waiting: Map<string, Map<string, Entry>>;
}

interface Inventor {
  readonly call: number;
  readonly order: number;
  /** The places of the head that hold nothing the rule invents. */
  readonly positions: readonly number[];
}

interface Run {
  /** The entries whose time is not what their candidates say, by level. */
  readonly dirty: Map<number, Entry[]>;
  /** The groups of candidates whose rows are to be worked out again. */
  readonly folding: Set<Fold>;
  /** True while a group is derived from nothing: nothing was held before. */
  readonly fresh: boolean;
  /** The heads of rules that invent, by the relation they give rows of. */
  readonly inventors: Map<string, Inventor[]>;
  /** The values whose classes are to be worked out again. */
  readonly links: Set<string>;
  readonly model: Model;
  /** How often each row joined the rows that hold, less how often it left. */
  readonly net: Map<string, Map<string, [Tuple, number]>>;
  /** True during the upper-bound (optimistic) pass of well-founded derivation. */
  readonly optimistic: boolean;
  /** The order of each rule among the group's. */
  readonly order: Map<CompiledRule, number>;
  /** The relations the group's rules give rows of, by name. */
  readonly relations: Map<string, RelationInfo>;
  /** Answers that stopped inventing, with the level they invented at. */
  readonly retracting: (readonly [Entry, number])[];
  /** The heads that several rules of the group share. */
  readonly shared: Set<Atom>;
  /** The answers that invent to ask again, by the stage they are held in. */
  readonly steps: Map<number, Set<Entry>>;
  readonly stratum: Stratum;
  readonly support: Support;
}

interface KeyClash {
  readonly a: Tuple;
  readonly b: Tuple;
  readonly info: RelationInfo;
}

interface Place {
  readonly index: number;
  readonly name: string | undefined;
}

interface Batch {
  readonly ids: Map<string, Set<Tuple>>;
  readonly rows: Map<string, TupleSet>;
}

interface Moved {
  /** Each changed relation with the rows it lost beside the ones it has. */
  readonly ever: (name: string) => Rows | undefined;
  readonly gained: Batch;
  readonly lost: Batch;
  /** Each changed relation as it was before the change. */
  readonly was: (name: string) => Rows | undefined;
}

export interface Kept {
  /** The row's candidates by level, lowest first. */
  readonly candidates: readonly (readonly [number, number])[];
  readonly from: number;
  /** The first, in sort order, of the relations of the row's group. */
  readonly group: string;
  readonly key: string;
  readonly relation: string;
  readonly seen: number;
  readonly tuple: Tuple;
  readonly until: number;
}

export interface Use {
  /**
   * True when the goal stands in a question: then a row the relation gains
   * changes what the rule gave, as a row it loses does.
   */
  readonly asked: boolean;
  /** Where the goal stands in `body`. */
  readonly at: number;
  /**
   * The goal, then what the rule's body matches and tests without asking:
   * an answer that another change has ended is still found. Undefined when
   * that cannot be ordered to run, so the goal cannot be followed.
   */
  readonly body: readonly Literal[] | undefined;
  readonly relation: string;
}

interface Reading {
  /** The relations it mentions other than in a relation goal. */
  readonly loose: ReadonlySet<string>;
  readonly uses: readonly Use[];
}

type Some = Entry | Entry[];

type History = readonly (readonly [number, unknown])[];

/** The level of a row that is not held, and the end of one that never ends. */
export const NEVER = Number.POSITIVE_INFINITY;

/** Marks an entry a level is taking up to settle. */
const TAKEN = -1;

/** The names an answer keeps two levels under: the highest level a row its goals matched can be read from, and the lowest level one of them is held until. No variable has these names. */
const FROM = "\u0000from";

const UNTIL = "\u0000until";

/** The relation of the answers of the rule at some place among a group's. */
const TRIGGER = "\u0000trigger^";

/** The relation of the pairs of values a group makes one. */
const EDGE = "\u0000edge";

/** The relation of the answers of rules that share a head and combine their answers: an answer several of them find is one row, and counts once. */
const MATCH = "\u0000match^";

/** The name the rows a search found go by while their answers are counted. */
const REACHED = "\u0000reached";

const isHidden = isHiddenRelation;

/** Where a row keeps its entry: on the row itself, so finding it costs nothing. */
const ENTRY = Symbol("entry");

const entryOn = (tuple: Tuple) =>
  (tuple as { readonly [ENTRY]?: Entry })[ENTRY];

const allOf = <K>(map: Pick<Somes<K>, "get">, key: K) => {
  const had = map.get(key);
  if (had === undefined) {
    return NONE;
  }
  return Array.isArray(had) ? had : [had];
};

const addTo = <K>(map: Somes<K>, key: K, entry: Entry) => {
  const had = allOf(map, key);
  if (!had.includes(entry)) {
    map.set(key, had.length === 0 ? entry : [...had, entry]);
  }
};

const takeFrom = <K>(map: Somes<K>, key: K, entry: Entry) => {
  const rest = allOf(map, key).filter((other) => other !== entry);
  if (rest.length === 0) {
    map.delete(key);
  } else {
    map.set(key, rest.length === 1 ? (rest[0] as Entry) : rest);
  }
};

/** True for a place of a head that holds something the rule invents. */
const holdsSome = (arg: unknown): boolean =>
  isForm(arg, "some") || (patternParts(arg, false)?.some(holdsSome) ?? false);

/** The heads that several rules of a group share. */
const sharedHeads = (rules: readonly CompiledRule[]) => {
  const heads = new Set<Atom>();
  const shared = new Set<Atom>();
  for (const { head } of rules) {
    (heads.has(head) ? shared : heads).add(head);
  }
  return shared;
};

const runOf = (
  model: Model,
  stratum: Stratum,
  support: Support,
  fresh = false,
  optimistic = false
): Run => {
  const relations = new Map<string, RelationInfo>();
  const inventors = new Map<string, Inventor[]>();
  for (const [order, rule] of stratum.rules.entries()) {
    for (const [call, head] of headsOf(rule).entries()) {
      const { name } = head.relation;
      if (!stratum.members.has(name)) {
        continue;
      }
      relations.set(name, head.relation);
      if (rule.invents !== undefined) {
        const positions = head.args.flatMap((arg, at) =>
          holdsSome(arg) ? [] : [at]
        );
        pushMap(inventors, name, { call, order, positions });
      }
    }
  }
  return {
    dirty: new Map(),
    folding: new Set(),
    fresh,
    inventors,
    links: new Set(),
    model,
    net: new Map(),
    optimistic,
    order: new Map(stratum.rules.map((rule, at) => [rule, at])),
    relations,
    retracting: [],
    shared: sharedHeads(stratum.rules),
    steps: new Map(),
    stratum,
    support,
  };
};

/** Adds candidates at a level to an entry, or takes them away. */
const bump = (entry: Entry, level: number, by: number) => {
  if (entry.n === 0 && entry.more === undefined) {
    entry.level = level;
    entry.n = by;
    return;
  }
  if (level === entry.level) {
    entry.n += by;
    if (entry.n === 0) {
      promote(entry);
    }
    return;
  }
  const more = entry.more ?? new Map<number, number>();
  if (level < entry.level) {
    more.set(entry.level, entry.n);
    entry.level = level;
    entry.n = by;
  } else {
    const next = (more.get(level) ?? 0) + by;
    if (next === 0) {
      more.delete(level);
    } else {
      more.set(level, next);
    }
  }
  entry.more = more.size === 0 ? undefined : more;
};

/** The least of some levels, or `NEVER` when there are none. */
const least = (levels: Iterable<number>) => {
  let found = NEVER;
  for (const level of levels) {
    found = Math.min(found, level);
  }
  return found;
};

/** Moves an entry whose least level has no candidate left to its next one. */
const promote = (entry: Entry) => {
  const { more } = entry;
  if (more === undefined) {
    return;
  }
  const next = least(more.keys());
  entry.level = next;
  entry.n = more.get(next) ?? 0;
  more.delete(next);
  entry.more = more.size === 0 ? undefined : more;
};

/** The level an entry's candidates say it is held from. */
const wanted = (entry: Entry) => (entry.n > 0 ? entry.level : NEVER);

/** The parts a value is made of, where a value in it can stand. */
const partsOf = (value: unknown): readonly unknown[] => {
  if (value instanceof Unknown) {
    return [value.goal];
  }
  if (value instanceof LogicValue) {
    return value.parts;
  }
  return valueChildren(value) ?? [];
};

/** The first level at which a value in a value stops being the least member of its class, however deep it stands, or `NEVER`. */
const endIn = (chase: Chase, value: unknown): number => {
  let until =
    value instanceof Unknown
      ? (chase.history.get(value.key)?.[0]?.[0] ?? NEVER)
      : NEVER;
  for (const part of typeof value === "object" ? partsOf(value) : []) {
    until = Math.min(until, endIn(chase, part));
  }
  return until;
};

/** Collects unknown keys in `value`, optionally descending into what unknowns describe. */
const collectUnknowns = (value: unknown, into: Set<string>, deep: boolean) => {
  if (value instanceof Unknown) {
    into.add(value.key);
    if (!deep) {
      return into;
    }
  }
  let children: readonly unknown[];
  if (!deep) {
    children = valueChildren(value) ?? [];
  } else if (typeof value === "object") {
    children = partsOf(value);
  } else {
    children = [];
  }
  for (const part of children) {
    collectUnknowns(part, into, deep);
  }
  return into;
};

/** The level a row is held until: the first at which a value it holds stops being the least member of its class, or at which its group's combined values change, or `NEVER`. */
const ending = ({ support }: Run, entry: Entry) => {
  const { chase, ends } = support;
  const until = ends.size === 0 ? NEVER : (ends.get(entry) ?? NEVER);
  return chase === undefined ||
    chase.history.size === 0 ||
    isHidden(entry.relation)
    ? until
    : Math.min(until, endIn(chase, entry.tuple));
};

/** A view over rows with optional added rows (`extra`) and skipped rows (`excluded`). */
const rowsView = (
  now: Rows,
  extra?: Rows,
  excluded?: ReadonlySet<Tuple>
): Rows => ({
  demand: now.demand,
  *lookup(positions, values) {
    for (const tuple of now.lookup(positions, values)) {
      if (!excluded?.has(tuple)) {
        yield tuple;
      }
    }
    if (extra !== undefined) {
      yield* extra.lookup(positions, values);
    }
  },
});

/** Every row of one of a group's relations: the ones that hold, and the ones that ended. The group reads them here, never as a question about the relation would, which fails while they break a key. */
const everOf = ({ model, support }: Run, name: string): Rows => {
  const past = support.past.get(name);
  return past === undefined || past.size === 0
    ? rowsOf(model, name)
    : rowsView(rowsOf(model, name), past);
};

/** The rows of a keyed relation that have a row's key: it, and any other. */
const withKeyOf = (run: Run, entry: Entry) => {
  const key =
    run.support.chase === undefined
      ? undefined
      : run.relations.get(entry.relation)?.key;
  if (key === undefined) {
    return [];
  }
  return everOf(run, entry.relation).lookup(
    key,
    key.map((position) => entry.tuple[position])
  );
};

/** Other entries sharing `entry`'s key, optionally restricted to placed ones. */
function* keyPeers(run: Run, entry: Entry, placedOnly = true) {
  for (const tuple of withKeyOf(run, entry)) {
    const other = entryOn(tuple);
    if (
      other !== undefined &&
      other !== entry &&
      (!placedOnly || other.placed)
    ) {
      yield other;
    }
  }
}

/** The level answers can use a row from. A row that comes while another row has its key is read from the level after: by then the key has made the two one, so no answer finds both. */
const seenFrom = (run: Run, entry: Entry, from: number) => {
  if (from !== NEVER) {
    for (const other of keyPeers(run, entry)) {
      if (intervalHoldsAt(other.from, other.until, from)) {
        return from + 1;
      }
    }
  }
  return from;
};

/** The time a row should have, by its candidates and what it holds. */
const timeOf = (run: Run, entry: Entry) => {
  const from = wanted(entry);
  const until = ending(run, entry);
  const seen = from < until ? seenFrom(run, entry, from) : from;
  return [from, until, seen] as const;
};

/** The first level at which a row's time is not what it should be. */
const offAt = (
  entry: Entry,
  [from, until, seen]: readonly [number, number, number]
) => {
  const first = from === entry.from ? NEVER : Math.min(from, entry.from);
  const second = until === entry.until ? NEVER : Math.min(until, entry.until);
  const third = seen === entry.seen ? NEVER : Math.min(seen, entry.seen);
  return Math.min(first, second, third);
};

/** Notes an entry whose time is not what its candidates and values say. */
const mark = (run: Run, entry: Entry) => {
  const { chase, ends } = run.support;
  if (chase === undefined && ends.size === 0 && wanted(entry) === entry.from) {
    return;
  }
  const level = offAt(entry, timeOf(run, entry));
  if (level === NEVER || entry.queued === level) {
    return;
  }
  entry.queued = level;
  pushMap(run.dirty, level, entry);
};

const waitingOf = ({ waiting }: Support, relation: string) =>
  getMapMap(waiting, relation);

/** The entry a group has for a row, wherever the row is. */
const entryAt = ({ model, support }: Run, relation: string, key: string) => {
  const held = isHidden(relation)
    ? undefined
    : (model.relations.get(relation)?.get(key) ??
      support.past.get(relation)?.get(key));
  return held === undefined
    ? support.waiting.get(relation)?.get(key)
    : entryOn(held);
};

const syncHolders = (chase: Chase | undefined, entry: Entry, add: boolean) => {
  if (chase !== undefined && !isHidden(entry.relation)) {
    const update = add ? addTo : takeFrom;
    for (const unknown of collectUnknowns(entry.tuple, new Set(), true)) {
      update(chase.holders, unknown, entry);
    }
  }
};

/** The entry of a row, made when the row has none. A row that is not the group's own, as a fact's is not, is copied, since the entry is kept on it. */
const entryOf = (
  run: Run,
  relation: string,
  tuple: Tuple,
  key: string,
  own: boolean
) => {
  const found = entryAt(run, relation, key);
  if (found !== undefined) {
    return found;
  }
  const entry: Entry = {
    from: NEVER,
    key,
    level: 0,
    more: undefined,
    n: 0,
    placed: false,
    queued: NEVER,
    relation,
    seen: NEVER,
    tuple: own ? tuple : [...tuple],
    until: NEVER,
  };
  Object.defineProperty(entry.tuple, ENTRY, { value: entry, writable: true });
  waitingOf(run.support, relation).set(key, entry);
  syncHolders(run.support.chase, entry, true);
  return entry;
};

/** Forgets an entry that nothing gives any more. */
const drop = ({ support }: Run, entry: Entry) => {
  const waiting = support.waiting.get(entry.relation);
  if (waiting?.get(entry.key) === entry) {
    waiting.delete(entry.key);
  }
  const { chase } = support;
  syncHolders(chase, entry, false);
  chase?.inventing?.delete(entry);
  const imaged = chase?.images?.get(entry);
  if (chase !== undefined && imaged !== undefined) {
    takeFrom(chase.formers, imaged[0], entry);
  }
  chase?.images?.delete(entry);
  support.answers.delete(entry);
  support.ends.delete(entry);
};

/** The answer with the time of a row one of its goals matched: undefined when the rows it matched could never all be read at one level. */
const during = (
  vars: Vars,
  { seen, until }: Entry,
  fresh: boolean
): Vars | undefined => {
  const since = (vars.get(FROM) as number | undefined) ?? -1;
  const before = (vars.get(UNTIL) as number | undefined) ?? NEVER;
  const first = intersectFrom(since, seen);
  const last = intersectUntil(before, until);
  if (first >= last) {
    return;
  }
  if (first === since && last === before) {
    return vars;
  }
  const next = fresh ? (vars as Map<string, unknown>) : new Map(vars);
  next.set(FROM, first);
  return last === NEVER ? next : next.set(UNTIL, last);
};

/** The level of the candidate an answer is: above the rows it used. */
const levelOf = (vars: Vars) =>
  candidateLevel(vars.get(FROM) as number | undefined);

/** An answer without the levels kept on it. */
const bare = (vars: Vars): Vars =>
  vars.has(FROM)
    ? new Map([...vars].filter(([name]) => name !== FROM && name !== UNTIL))
    : vars;

/** Notes that a row joined the rows that hold, or left them. */
const moved = (
  run: Run,
  relation: string,
  key: string,
  tuple: Tuple,
  by: number
) => {
  if (!(run.fresh || isHidden(relation))) {
    addNet(run.net, relation, key, tuple, by);
  }
};

/** Two rows of a relation with one key, the one that sorts first first. */
const clashOf = (info: RelationInfo, x: Tuple, y: Tuple): KeyClash =>
  compareValues(x, y) <= 0 ? { a: x, b: y, info } : { a: y, b: x, info };

/** Of two clashes, the one a group tells: the one whose rows sort first, so what it tells does not depend on the order the rows came in. */
const leastClash = (
  x: KeyClash | undefined,
  y: KeyClash | undefined
): KeyClash | undefined => {
  if (x === undefined || y === undefined) {
    return x ?? y;
  }
  const order = compareValues([x.info.name, x.a, x.b], [y.info.name, y.a, y.b]);
  return order <= 0 ? x : y;
};

/** The rows that hold with a row's key, besides it, when it holds. A key that can make two rows one has done so by the time a group's levels are settled, so two rows that still hold with one key are two it cannot. */
const besideOf = (run: Run, relation: string, key: string) => {
  const info = run.relations.get(relation);
  const rows = run.model.relations.get(relation);
  const tuple = rows?.get(key);
  if (info?.key === undefined || rows === undefined || tuple === undefined) {
    return [];
  }
  const values = info.key.map((position) => tuple[position]);
  return [...rows.lookup(info.key, values)].flatMap((other) =>
    other === tuple ? [] : [clashOf(info, tuple, other)]
  );
};

/** Gives a row a candidate at a level, or takes one away. In a group with one level the row's table counts it, and the row joins or leaves at once. Anywhere else the row's entry counts it, and its level is settled later. */
const weigh = (
  run: Run,
  relation: string,
  tuple: Tuple,
  key: string,
  level: number,
  by: number,
  own = true
) => {
  if (!run.support.flat) {
    const entry = entryOf(run, relation, tuple, key, own);
    bump(entry, level, by);
    mark(run, entry);
    return entry;
  }
  const went = tupleSetOf(run.model.relations, relation).weigh(key, tuple, by);
  if (went !== 0) {
    moved(run, relation, key, tuple, went);
  }
  return;
};

/** The pairs of values that differ where two values do, when making each pair one would make the two values one: false when they differ somewhere no unknown stands. */
const pairsOf = (
  a: unknown,
  b: unknown,
  into: (readonly [unknown, unknown])[]
): boolean => {
  if (sameValue(a, b)) {
    return true;
  }
  if (a instanceof Unknown || b instanceof Unknown) {
    into.push([a, b]);
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return (
      a.length === b.length && a.every((item, at) => pairsOf(item, b[at], into))
    );
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every(
        (key) => Object.hasOwn(b, key) && pairsOf(a[key], b[key], into)
      )
    );
  }
  return false;
};

/** The unknowns some rows hold, by their own keys, not looking into what unknowns describe: the ones a fact among them makes given. */
export const unknownsHeld = (rows: Iterable<TupleSet>) => {
  const found = new Set<string>();
  for (const set of rows) {
    for (const tuple of set.values()) {
      for (const value of tuple) {
        if (typeof value === "object" && value !== null) {
          collectUnknowns(value, found, false);
        }
      }
    }
  }
  return found;
};

const containsUnknown = (value: unknown): boolean =>
  value instanceof Unknown ||
  (valueChildren(value)?.some(containsUnknown) ?? false);

/** True when a row holds an unknown, not looking into what unknowns describe. */
export const holdsUnknown = (tuple: Tuple) => tuple.some(containsUnknown);

/** The unknowns any fact holds, by their own keys: they are given, not invented. Found when first asked for, and kept until a fact that holds one is added or taken away. */
const givenOf = (model: Model) => {
  const home = model.base ?? model;
  home.given ??= unknownsHeld(home.facts.values());
  return home.given;
};

/** True for a value a class can write as another: an unknown the group's rules invented, which no fact holds. */
const isFree = (run: Run, value: unknown): value is Unknown =>
  value instanceof Unknown &&
  (run.support.chase?.invented?.has(value.key) ?? false) &&
  !givenOf(run.model).has(value.key);

/** The order the least member of a class is chosen by: a value the group did not invent, else the unknown that nests the fewest unknowns, else the one that sorts first. */
const before = (run: Run, a: unknown, b: unknown) => {
  const [free, other] = [isFree(run, a), isFree(run, b)];
  if (free !== other) {
    return other;
  }
  return ((free ? depthOf(a) - depthOf(b) : 0) || compareValues(a, b)) < 0;
};

/** Gives the pair of two values a candidate at a level, or takes one away. */
const weighPair = (
  run: Run,
  a: unknown,
  b: unknown,
  level: number,
  by: number
) => {
  const pair = valueKey(a) < valueKey(b) ? [a, b] : [b, a];
  weigh(run, EDGE, pair, valueKey(pair), level, by);
};

const tallyOf = (): Tally => ({
  exact: true,
  n: 0,
  total: 0,
  values: new Map(),
});

/** Adds what a candidate gives each aggregate of its group, or takes it away. */
const tally = (
  run: Run,
  { fold, values }: Answer,
  level: number,
  by: number
) => {
  const tallies = getOrSet(fold.levels, level, () => values.map(tallyOf));
  for (const [at, value] of values.entries()) {
    const kept = tallies[at] as Tally;
    const key = valueKey(value);
    const [, had] = kept.values.get(key) ?? [value, 0];
    if (had + by === 0) {
      kept.values.delete(key);
    } else {
      kept.values.set(key, [value, had + by]);
    }
    kept.n += by;
    kept.exact &&= isNumber(value);
    if (kept.exact) {
      kept.total = sum(kept.total, product(by, value as LionNumber));
    }
  }
  if ((tallies[0]?.n ?? 0) === 0) {
    fold.levels.delete(level);
  }
  fold.since = Math.min(fold.since, level);
  run.folding.add(fold);
};

/** An answer as a row: the values of its variables, by name. */
const answerRow = (vars: Vars): Tuple =>
  [...bare(vars)].sort(([a], [b]) => (a < b ? -1 : 1)).flat();

const foldName = (relation: string, key: Tuple) =>
  `${relation}\u0000${valueKey(key)}`;

/** Counts an answer of a rule that combines as a candidate of its group: the answers that share the head values the rule does not combine. An answer that several rules with one head find is a row of its own, so it counts once. */
const combine = (run: Run, rule: CompiledRule, vars: Vars, by: number) =>
  Effect.map(matchValues(run.model, rule, vars), ({ key, values }) => {
    const { support } = run;
    const relation = rule.head.relation.name;
    const fold = getOrSet(support.folds, foldName(relation, key), () => ({
      key,
      levels: new Map(),
      relation,
      rule,
      since: NEVER,
      versions: [],
    }));
    const answer = { fold, values };
    const level = levelOf(vars);
    if (!run.shared.has(rule.head)) {
      tally(run, answer, level, by);
      return;
    }
    const order = run.stratum.rules.findIndex(
      (other) => other.head === rule.head
    );
    const tuple = answerRow(vars);
    const row = weigh(
      run,
      `${MATCH}${order}`,
      tuple,
      valueKey(tuple),
      level,
      by
    ) as Entry;
    const had = support.answers.get(row);
    if (by > 0) {
      if (had !== undefined && row.placed) {
        tally(run, had, row.from, -1);
        tally(run, answer, row.from, 1);
      }
      support.answers.set(row, answer);
    }
  });

/** The values some candidates give an aggregate, each as often as it is given. */
const given = (kind: MergeKind, { values: counted }: Tally) => {
  const repeats = isMultiplicitySensitive(kind);
  const values: unknown[] = [];
  for (const [value, times] of counted.values()) {
    for (let left = repeats ? times : 1; left > 0; left -= 1) {
      values.push(value);
    }
  }
  return values;
};

/** Evaluates an aggregate at a level: for the lowest level (`first`), uses running totals for `count`, `sum`, and `mean` of exact numbers and folds sorted values otherwise; for higher levels, joins new values onto `current`. */
const evalAggregate = (
  rule: CompiledRule,
  kind: MergeKind,
  kept: Tally,
  first: boolean,
  current?: unknown
) => {
  if (first) {
    if (kind === "count") {
      return kept.n;
    }
    if (kept.exact && kind === "sum") {
      return kept.total;
    }
    if (kept.exact && kind === "mean" && kept.n > 0) {
      return quotient(kept.total, kept.n);
    }
  }
  const raw = given(kind, kept);
  const values = first ? raw.sort(compareValues) : [current, ...raw];
  const problem = aggregateProblem(rule, kind, values);
  if (problem !== undefined) {
    throw new LogicError({ message: problem });
  }
  const { fold, join } = aggregator(kind);
  return !first && join !== undefined
    ? raw.reduce(join, current)
    : fold(values);
};

/** What a group's candidates up to a level combine to, as a row, and under `running` what each aggregate gave: the candidates of the level join what the lower levels gave, when there are lower ones. */
const rowAt = (
  fold: Fold,
  level: number,
  running: unknown[],
  first: boolean
): Tuple => {
  const { key, rule } = fold;
  const tuple = [...key];
  for (const [at, position] of rule.aggregates.entries()) {
    const kind = aggregateKind(rule, position);
    const kept = (fold.levels.get(level) as Tally[])[at] as Tally;
    running[at] = evalAggregate(rule, kind, kept, first, running[at]);
    tuple[position] = running[at];
  }
  const problem = rowProblem(rule, tuple);
  if (problem !== undefined) {
    throw problem;
  }
  return tuple;
};

/** Says how long each row a group gives is held: until the level of the row that comes after it. The rows before `from` are as they were. */
const endVersions = (run: Run, fold: Fold, from: number) => {
  const { ends } = run.support;
  for (const [at, [, , key]] of fold.versions.entries()) {
    const entry = at < from ? undefined : entryAt(run, fold.relation, key);
    const until = fold.versions[at + 1]?.[0];
    if (entry === undefined) {
      continue;
    }
    if (until === undefined) {
      ends.delete(entry);
    } else {
      ends.set(entry, until);
    }
    mark(run, entry);
  }
};

/** Works out the rows a group of candidates gives: one from each level at which what its candidates up to there combine to changes, held until the next. Only the levels from the first that changed are worked out again. Rows it gave before and gives no more lose its candidate. Throws what an aggregate cannot combine. */
const refold = (run: Run, fold: Fold) => {
  const { support } = run;
  const { key, relation, rule, since } = fold;
  fold.since = NEVER;
  const versions = fold.versions.filter(([level]) => level < since);
  const before = new Map(
    fold.versions
      .slice(versions.length)
      .map((version) => [`${version[0]} ${version[2]}`, version])
  );
  const from = Math.max(0, versions.length - 1);
  let last = versions.at(-1)?.[1];
  const running = rule.aggregates.map((position) => last?.[position]);
  const levels = [...fold.levels.keys()].filter((level) => level >= since);
  for (const level of levels.sort((a, b) => a - b)) {
    const row = rowAt(fold, level, running, last === undefined);
    if (sameValue(last, row)) {
      continue;
    }
    last = row;
    const rowKey = valueKey(row);
    const name = `${level} ${rowKey}`;
    const had = before.get(name);
    before.delete(name);
    if (had === undefined) {
      weigh(run, relation, row, rowKey, level, 1);
    }
    versions.push(had ?? [level, row, rowKey]);
  }
  for (const [level, tuple, rowKey] of before.values()) {
    const entry = entryAt(run, relation, rowKey);
    if (entry !== undefined) {
      support.ends.delete(entry);
    }
    weigh(run, relation, tuple, rowKey, level, -1);
  }
  fold.versions = versions;
  if (!support.flat) {
    endVersions(run, fold, from);
  }
  if (versions.length === 0) {
    support.folds.delete(foldName(relation, key));
  }
};

/** What names the answers of a rule that invents: what a row must hold. */
const watchKey = ({ call, order, positions }: Inventor, tuple: Tuple) =>
  `${order}\u0000${call}\u0000${valueKey(positions.map((at) => tuple[at]))}`;

/** The rule whose answers a row of a relation the group keeps for itself is. */
const ruleOf = ({ stratum }: Run, { relation }: Entry) =>
  stratum.rules[Number(relation.slice(TRIGGER.length))] as CompiledRule;

/** What an unknown says exists, as relation goals its own variables are free in. */
const saidBy = (unknown: unknown) => callsOf((unknown as Unknown).goal) ?? [];

/** The rows the head of a rule that invents says exist for an answer, with the unknowns the answer names in them: what its first unknown describes, with each unknown in place of its variable. */
const headRows = (run: Run, asking: Entry) =>
  Effect.gen(function* () {
    const rule = ruleOf(run, asking);
    const own = new Map(
      (rule.invents?.names ?? []).map((name, at) => [name, asking.tuple[at]])
    );
    const rows: (readonly [string, Tuple])[] = [];
    for (const call of saidBy(asking.tuple[0])) {
      const tuple = yield* tupleOf(run.model, call.args, own);
      rows.push([call.relation.name, yield* derivedRow(rule, tuple)]);
    }
    return rows;
  });

/** Counts an answer of a rule that invents as a candidate of the row that names what it would invent: answers that name the same unknowns are one row, and invent them once. The row is asked again whenever a row comes or goes that could give its head. */
const triggerKey = (named: readonly Unknown[]) =>
  named.map((unknown) => unknown.key).join("\u0000");

const trigger = (run: Run, rule: CompiledRule, vars: Vars, by: number) =>
  Effect.gen(function* () {
    const chase = run.support.chase as Chase;
    const order = run.order.get(rule) ?? 0;
    const named = yield* inventedBy(run.model, rule, vars);
    const key = triggerKey(named);
    const relation = `${TRIGGER}${order}`;
    const known = entryAt(run, relation, key) !== undefined;
    const entry = weigh(run, relation, named, key, levelOf(vars), by) as Entry;
    if (known) {
      return;
    }
    for (const [call, [name, tuple]] of (yield* headRows(
      run,
      entry
    )).entries()) {
      const inventor = run.inventors
        .get(name)
        ?.find((one) => one.order === order && one.call === call);
      if (inventor !== undefined) {
        addTo(chase.watching, watchKey(inventor, tuple), entry);
      }
    }
  });

/** Counts the pairs an equality rule's answer makes one. */
const equate = (run: Run, rule: CompiledRule, vars: Vars, by: number) =>
  Effect.map(tupleOf(run.model, rule.head.args, vars), ([left, right]) => {
    const pairs: (readonly [unknown, unknown])[] = [];
    for (const [a, b] of pairsOf(left, right, pairs) ? pairs : []) {
      weighPair(run, a, b, levelOf(vars), by);
    }
  });

/** A sink that counts each answer of a rule as a candidate: of the row its head gives, of what it would invent, or of the pairs its head makes one. */
const give = (run: Run, rule: CompiledRule, by: number): Sink => {
  const { model } = run;
  const relation = rule.head.relation.name;
  const row = (tuple: Tuple, vars: Vars) => {
    weigh(run, relation, tuple, valueKey(tuple), levelOf(vars), by);
  };
  const one = (vars: Vars) => {
    if (rule.equates) {
      return equate(run, rule, vars, by);
    }
    if (rule.invents !== undefined) {
      return trigger(run, rule, vars, by);
    }
    if (rule.aggregates.length > 0) {
      return combine(run, rule, vars, by);
    }
    return Effect.flatMap(tupleOf(model, rule.head.args, vars), (made) =>
      Effect.map(derivedRow(rule, made), (tuple) => {
        row(tuple, vars);
      })
    );
  };
  const plain = isPlainRule(rule);
  return (answers) =>
    Effect.gen(function* () {
      for (const vars of answers) {
        const tuple = plain ? plainRow(rule, vars) : undefined;
        if (tuple === undefined) {
          yield* one(vars);
        } else {
          row(tuple, vars);
        }
      }
    });
};

const placesOf = (body: readonly Literal[], planned: readonly Literal[]) =>
  placesMap(body)(planned);

const batchOf = (
  rows: Iterable<readonly [name: string, tuple: Tuple, key?: string]>
): Batch => {
  const batch: Batch = { ids: new Map(), rows: new Map() };
  for (const [name, tuple, key] of rows) {
    const set = tupleSetOf(batch.rows, name);
    const ids = getOrSet(batch.ids, name, () => new Set());
    if (set.addKeyed(key ?? valueKey(tuple), tuple)) {
      ids.add(tuple);
    }
  }
  return batch;
};

/** What the goals of a body read while its answers are counted: a goal of the group being followed gives the answer the time of the row it matched. With a batch, the goal at `delta` reads only the batch's rows, and an answer is dropped when a goal that stood before it in the rule matched a row of the batch: that goal finds the answer on its own turn, so every answer that uses the batch is found once. */
const readerOf = (
  run: Run,
  body: readonly Literal[],
  planned: readonly Literal[] = body,
  batch?: Batch,
  delta = -1
): Reader => {
  const places = placesOf(body, planned);
  const changedAt = delta < 0 ? -1 : planned.indexOf(body[delta] as Literal);
  const owns = places.map(({ name }) =>
    name !== undefined && run.stratum.members.has(name) ? name : undefined
  );
  const rows: Reader["rows"] = (at) => {
    if (at === changedAt) {
      return batch?.rows?.get((places[at] as Place).name ?? "");
    }
    const name = owns[at];
    return name === undefined ? undefined : everOf(run, name);
  };
  const twice =
    places.filter(({ name }) => batch?.rows?.has(name ?? "")).length > 1;
  if (!(twice || owns.some((name) => name !== undefined))) {
    return { rows };
  }
  return {
    meet: (at, tuple, vars, fresh) => {
      const { index, name } = places[at] as Place;
      if (index < delta && batch?.ids?.get(name ?? "")?.has(tuple)) {
        return;
      }
      const entry = owns[at] === undefined ? undefined : entryOn(tuple);
      return entry === undefined ? vars : during(vars, entry, fresh);
    },
    rows,
  };
};

/** Gives a sink every answer of a rule that uses a row of a batch, once: the body runs from each goal that reads a relation of the batch. */
const using = (run: Run, rule: CompiledRule, batch: Batch, sink: Sink) =>
  changedEach(
    run.model,
    rule.body,
    batch.rows,
    sink,
    (planned, _at, _changes, index) =>
      readerOf(run, rule.body, planned, batch, index),
    run.optimistic
  );

/** Counts the answers that use some rows of the group, for every rule. */
const count = (run: Run, entries: readonly Entry[], by: number) =>
  Effect.suspend(() => {
    const batch = batchOf(
      entries.flatMap(({ key, relation, tuple }): [string, Tuple, string][] =>
        isHidden(relation) ? [] : [[relation, tuple, key]]
      )
    );
    return batch.rows.size === 0
      ? Effect.void
      : Effect.forEach(
          run.stratum.rules,
          (rule) => using(run, rule, batch, give(run, rule, by)),
          { discard: true }
        );
  });

/** The rows of a relation a row is among: the ones that hold, or that ended. */
const homeOf = ({ model, support }: Run, entry: Entry) =>
  tupleSetOf(
    entry.until === NEVER ? model.relations : support.past,
    entry.relation
  );

/** True when two rows were both held at some level. */
const together = (a: Entry, b: Entry) =>
  Math.max(a.from, b.from) < Math.min(a.until, b.until);

/** Notes that two rows with one key gave pairs when they met, or, as they part, takes the note away and says whether they had. */
const met = (
  chase: Chase | undefined,
  entry: Entry,
  other: Entry,
  by: number
) => {
  if (chase === undefined || by > 0) {
    if (chase !== undefined) {
      addMapSet(chase.paired, entry, other);
    }
    return chase !== undefined;
  }
  return (
    (chase.paired.get(entry)?.delete(other) ||
      chase.paired.get(other)?.delete(entry)) ??
    false
  );
};

/** Counts what a row of a keyed relation and each other row with its key make one: the values where the two differ. Two rows that cannot be made one both hold, and the group's key is broken while they do. Two rows that part take away what they gave when they met, though the unknowns facts hold have changed since. */
const pairUp = (run: Run, entry: Entry, by: number) => {
  for (const other of keyPeers(run, entry)) {
    if (!together(entry, other)) {
      continue;
    }
    const pairs: (readonly [unknown, unknown])[] = [];
    const one =
      pairsOf(entry.tuple, other.tuple, pairs) &&
      (by < 0 ||
        pairs.every(
          ([a, b]) =>
            (isFree(run, a) && !occurs(a, b)) ||
            (isFree(run, b) && !occurs(b, a))
        )) &&
      met(run.support.chase, entry, other, by);
    if (!one) {
      continue;
    }
    const level = Math.max(entry.from, other.from) + 1;
    for (const [a, b] of pairs) {
      weighPair(run, a, b, level, by);
    }
  }
};

/** Pairs again the rows that hold some unknowns with the rows that have their key. A key makes an unknown one with another value only where no fact holds it, so when a fact that holds it comes or goes, two rows that met give the pairs they would give if they met now. */
const repair = (run: Run, unknowns: Iterable<string>) => {
  const holders = run.support.chase?.holders ?? new Map<string, Some>();
  const seen = new Set<Entry>();
  for (const key of unknowns) {
    for (const holder of allOf(holders, key)) {
      if (holder.placed && !seen.has(holder)) {
        seen.add(holder);
        pairUp(run, holder, -1);
        pairUp(run, holder, 1);
      }
    }
  }
};

/** Notes the rows with a row's key: when they can be read depends on it. */
const beside = (run: Run, entry: Entry) => {
  for (const other of keyPeers(run, entry, false)) {
    mark(run, other);
  }
};

/** Asks the answers that invent again whose head a row could give. */
const watched = (run: Run, entry: Entry, level: number) => {
  const chase = run.support.chase;
  if (chase === undefined) {
    return;
  }
  for (const inventor of run.inventors.get(entry.relation) ?? []) {
    const key = watchKey(inventor, entry.tuple);
    for (const asking of allOf(chase.watching, key)) {
      if (asking.n === 0 && !asking.placed) {
        takeFrom(chase.watching, key, asking);
      } else if (asking.placed && stageOf(asking.from) >= stageOf(level)) {
        addMapSet(run.steps, stageOf(asking.from), asking);
      }
    }
  }
};

/** A pair's two values, by key. */
const endsOf = (entry: Entry) =>
  entry.tuple.map((value) => [valueKey(value), value] as const);

/** The first level of the stage after the one an answer is held in. */
const afterStage = (asking: Entry) => nextStageStart(asking.from);

const setEdgePlaced = (run: Run, entry: Entry, placed: boolean) => {
  const chase = run.support.chase;
  for (const [key, value] of endsOf(entry)) {
    if (placed) {
      addTo(chase?.adjacent as Map<string, Some>, key, entry);
      chase?.values?.set(key, value);
    } else {
      takeFrom(chase?.adjacent as Map<string, Some>, key, entry);
    }
    run.links.add(key);
  }
};

/** Puts a row among (or takes it from) the rows goals read. */
const setPlaced = (run: Run, entry: Entry, level: number, placed: boolean) => {
  const delta = placed ? 1 : -1;
  const hidden = isHidden(entry.relation);
  if (entry.relation === EDGE) {
    setEdgePlaced(run, entry, placed);
  } else if (entry.relation.startsWith(MATCH)) {
    const answer = run.support.answers.get(entry);
    if (answer !== undefined) {
      tally(run, answer, entry.from, delta);
    }
  } else if (hidden) {
    if (placed) {
      addMapSet(run.steps, stageOf(entry.from), entry);
    } else if (run.support.chase?.inventing?.delete(entry)) {
      run.retracting.push([entry, afterStage(entry)]);
    }
  } else {
    pairUp(run, entry, delta);
    if (placed) {
      run.support.waiting.get(entry.relation)?.delete(entry.key);
      homeOf(run, entry).addKeyed(entry.key, entry.tuple);
    } else {
      homeOf(run, entry).deleteKeyed(entry.key);
      waitingOf(run.support, entry.relation).set(entry.key, entry);
    }
    if (entry.until === NEVER) {
      moved(run, entry.relation, entry.key, entry.tuple, delta);
    }
    watched(run, entry, level);
  }
  entry.placed = placed;
  if (!hidden) {
    beside(run, entry);
  }
};

/** The value an unknown is written as at a level, when it is another. */
const leastAt = (chase: Chase, unknown: Unknown, level: number) => {
  let found: unknown;
  for (const [at, least] of chase.history.get(unknown.key) ?? []) {
    if (at > level) {
      break;
    }
    found = least;
  }
  return found;
};

/** A value as it is written at a level: every value in it as the least member of its class, also inside what an unknown describes. */
const written = (chase: Chase, value: unknown, level: number): unknown =>
  rewriteInventedUnknowns(
    value,
    (unknown) => leastAt(chase, unknown, level),
    chase.invented,
    false
  );

/** Gives the row a row became when it ended its candidate, and takes back the one it gave before, when that is another row or another level. */
const image = (run: Run, entry: Entry) => {
  const chase = run.support.chase;
  if (chase === undefined || isHidden(entry.relation)) {
    return;
  }
  const ends = entry.from <= entry.until && entry.until !== NEVER;
  const tuple = ends
    ? (written(chase, entry.tuple, entry.until) as Tuple)
    : undefined;
  const key = tuple === undefined ? undefined : valueKey(tuple);
  const had = chase.images.get(entry);
  if (had !== undefined) {
    if (had[1] === entry.until && had[0].key === key) {
      return;
    }
    chase.images.delete(entry);
    takeFrom(chase.formers, had[0], entry);
    bump(had[0], had[1], -1);
    mark(run, had[0]);
  }
  if (tuple !== undefined && key !== undefined) {
    const { relation, until } = entry;
    const became = weigh(run, relation, tuple, key, until, 1) as Entry;
    chase.images.set(entry, [became, until]);
    addTo(chase.formers, became, entry);
  }
};

/** The values some values are joined to by pairs that hold, and those pairs. */
const joinedTo = (chase: Chase, keys: Iterable<string>) => {
  const members = new Map<string, unknown>();
  const edges = new Set<Entry>();
  const pending = [...keys];
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    if (members.has(key)) {
      continue;
    }
    members.set(key, chase.values.get(key));
    for (const edge of allOf(chase.adjacent, key)) {
      edges.add(edge);
      pending.push(...endsOf(edge).map(([end]) => end));
    }
  }
  return { edges, members };
};

/** How each of some values is written over time, by the unknown's own key: the pairs that hold are taken in the order of their levels, each makes two classes one from its level on, and a class is written as its least member. A pair of two values no class can write another way makes nothing one. */
const historiesOf = (
  run: Run,
  members: ReadonlyMap<string, unknown>,
  edges: ReadonlySet<Entry>
) => {
  const classOf = new Map<string, { least: unknown; keys: string[] }>();
  for (const [key, value] of members) {
    classOf.set(key, { keys: [key], least: value });
  }
  const next = new Map<string, (readonly [number, unknown])[]>();
  for (const edge of [...edges].sort((a, b) => a.from - b.from)) {
    const [[first, a], [second, b]] = endsOf(edge) as [
      readonly [string, unknown],
      readonly [string, unknown],
    ];
    const [left, right] = [classOf.get(first), classOf.get(second)];
    const joins = isFree(run, a) || isFree(run, b);
    if (left === undefined || right === undefined || left === right || !joins) {
      continue;
    }
    const [winner, loser] = before(run, left.least, right.least)
      ? [left, right]
      : [right, left];
    for (const key of loser.keys) {
      classOf.set(key, winner);
      winner.keys.push(key);
      const value = members.get(key);
      if (isFree(run, value) && !occurs(value, winner.least)) {
        const history = (next.get(value.key) ?? []).filter(
          ([level]) => level !== edge.from
        );
        next.set(value.key, [...history, [edge.from, winner.least]]);
      }
    }
  }
  return next;
};

const sameHistory = (old: History | undefined, now: History | undefined) =>
  old?.length === now?.length &&
  (old ?? []).every(
    ([level, least], at) =>
      now?.[at]?.[0] === level && sameValue(now[at]?.[1], least)
  );

/** Works out again how the values some pairs join are written, and notes every row that holds a value whose writing changed. Every value has its new writing before any row is looked at, since a row is written through the whole class. */
const relink = (run: Run) => {
  const chase = run.support.chase;
  if (chase === undefined || run.links.size === 0) {
    return;
  }
  const { edges, members } = joinedTo(chase, run.links);
  run.links.clear();
  const next = historiesOf(run, members, edges);
  const changed = [...members.values()].flatMap((value) =>
    value instanceof Unknown &&
    !sameHistory(chase.history.get(value.key), next.get(value.key))
      ? [value.key]
      : []
  );
  for (const key of changed) {
    const now = next.get(key);
    if (now === undefined) {
      chase.history.delete(key);
    } else {
      chase.history.set(key, now);
    }
  }
  for (const key of changed) {
    for (const holder of allOf(chase.holders, key)) {
      image(run, holder);
      mark(run, holder);
    }
  }
};

/** The rows of a level whose time is not what their candidates and values say, each with the time it should have as far as the level tells. A row that is off only higher up waits for that level. */
const movingAt = (run: Run, level: number, entries: readonly Entry[]) => {
  const moving: (readonly [Entry, number, number, number])[] = [];
  for (const entry of entries) {
    entry.queued = TAKEN;
  }
  for (const entry of entries) {
    if (entry.queued !== TAKEN) {
      continue;
    }
    entry.queued = NEVER;
    const time = timeOf(run, entry);
    if (offAt(entry, time) > level) {
      mark(run, entry);
    } else {
      const [from, until, seen] = time;
      const held = from <= level;
      moving.push([entry, held ? from : NEVER, until, held ? seen : NEVER]);
    }
  }
  return moving;
};

/** Gives each moving row the time it should have, and puts it among the rows goals read when that time is not empty. */
const join = (
  run: Run,
  level: number,
  moving: readonly (readonly [Entry, number, number, number])[]
) => {
  const joining: Entry[] = [];
  for (const [entry, from, until, seen] of moving) {
    entry.from = from;
    entry.until = until;
    entry.seen = seen;
    image(run, entry);
    if (from < until) {
      setPlaced(run, entry, level, true);
      joining.push(entry);
    }
  }
  return joining;
};

const weighHeadRows = (run: Run, asking: Entry, level: number, by: number) =>
  Effect.map(headRows(run, asking), (rows) => {
    for (const [relation, tuple] of rows) {
      weigh(run, relation, tuple, valueKey(tuple), level, by);
    }
  });

/** Takes back what answers that stopped inventing invented. */
const retract = (run: Run) =>
  Effect.forEach(
    run.retracting.splice(0),
    ([asking, level]) => weighHeadRows(run, asking, level, -1),
    { discard: true }
  );

/** Settles one level. A row whose time is not what its candidates and values say leaves the rows goals read, and takes its answers' candidates with it; it then joins again for the time it should have, and gives its answers' candidates, all at higher levels. */
const settleLevel = (run: Run, level: number, entries: readonly Entry[]) =>
  Effect.gen(function* () {
    const moving = movingAt(run, level, entries);
    const leaving = moving.flatMap(([entry]) => (entry.placed ? [entry] : []));
    yield* count(run, leaving, -1);
    for (const entry of leaving) {
      setPlaced(run, entry, level, false);
    }
    yield* retract(run);
    const joining = join(run, level, moving);
    yield* count(run, joining, 1);
    relink(run);
    for (const [entry] of moving) {
      mark(run, entry);
      if (entry.from === NEVER && entry.n === 0) {
        drop(run, entry);
      }
    }
  });

/** True when a row held at the end of a stage gives the head of an answer. */
const givenBy = (run: Run, asking: Entry, last: number) =>
  Effect.suspend(() => {
    const check = saidBy(asking.tuple[0]);
    let holds = false;
    return each(
      run.model,
      check,
      () =>
        Effect.sync(() => {
          holds = true;
        }),
      NO_VARS,
      {
        meet: (_, tuple, vars) => {
          const found = entryOn(tuple);
          return found === undefined ||
            (found.placed && found.from <= last && found.until > last)
            ? vars
            : undefined;
        },
        rows: (at) => everOf(run, (check[at] as Atom).relation.name),
      }
    ).pipe(Effect.map(() => holds));
  });

/** Asks the answers of rules that invent that are first held in a stage, at its end: one invents when no row held by then gives its head, and each row of its head is then a candidate at the first level of the next stage. The unknowns it names are the group's own from then on. */
const step = (run: Run, stage: number, asked: ReadonlySet<Entry>) =>
  Effect.gen(function* () {
    const chase = run.support.chase as Chase;
    for (const asking of asked) {
      const due = asking.placed && stageOf(asking.from) === stage;
      const holds = due && (yield* givenBy(run, asking, endOf(stage)));
      if (!due || holds !== chase.inventing.has(asking)) {
        continue;
      }
      const by = holds ? -1 : 1;
      yield* weighHeadRows(run, asking, afterStage(asking), by);
      if (holds) {
        chase.inventing.delete(asking);
        continue;
      }
      chase.inventing.add(asking);
      for (const unknown of asking.tuple) {
        chase.invented.add((unknown as Unknown).key);
      }
    }
  });

/** Why a group whose aggregates recurse cannot go on to a level. */
const improving = ({ stratum }: Run, level: number) => {
  const combines = stratum.rules.some((rule) => rule.aggregates.length > 0);
  if (!combines || level === NEVER || level <= MAX_LATTICE_ROUNDS) {
    return;
  }
  const names = [
    ...new Set(stratum.rules.map((rule) => `"${rule.head.relation.name}"`)),
  ];
  return aggregateConvergesMsg(names.join(" and "), MAX_LATTICE_ROUNDS);
};

/** Settles every level that has something to settle, lowest first, and asks the rules that invent at the end of each stage. The rows of a group of candidates that changed are worked out before the next level is chosen. */
const settle = (run: Run) =>
  Effect.gen(function* () {
    const { dirty, folding, steps } = run;
    while (folding.size > 0 || dirty.size > 0 || steps.size > 0) {
      yield* Effect.try({
        catch: (error) => error as LogicError,
        try: () => {
          for (const fold of [...folding]) {
            folding.delete(fold);
            refold(run, fold);
          }
        },
      });
      const level = least(dirty.keys());
      const stage = least(steps.keys());
      const problem = improving(run, level);
      if (problem !== undefined) {
        return yield* logicError(problem);
      }
      if (stage !== NEVER && endOf(stage) < level) {
        const asked = steps.get(stage) ?? new Set<Entry>();
        steps.delete(stage);
        yield* step(run, stage, asked);
        continue;
      }
      const entries = dirty.get(level) ?? [];
      dirty.delete(level);
      yield* settleLevel(run, level, entries);
    }
  });

/** The rows a run checks against their key once it ends: every row of the group's keyed relations when it derived them from nothing, and otherwise the rows a change gave and the rows that stood beside another row with their key before it, since only those can stand beside one now. */
const checked = (run: Run): Iterable<readonly [string, string]> =>
  run.fresh
    ? [...run.stratum.members].flatMap((relation) =>
        run.relations.get(relation)?.key === undefined
          ? []
          : [...(run.model.relations.get(relation)?.keyed() ?? [])].map(
              ([key]) => [relation, key] as const
            )
      )
    : [
        ...[...run.net].flatMap(([relation, rows]) =>
          [...rows]
            .filter(([, [, net]]) => net > 0)
            .map(([key]) => [relation, key] as const)
        ),
        ...[...(run.support.clashing ?? [])].flatMap(([relation, keys]) =>
          [...keys].map((key) => [relation, key] as const)
        ),
      ];

/** The rules of a group that give a relation rows, as their heads say. */
const givingTo = (run: Run, relation: string) =>
  run.stratum.rules.filter(
    (rule) =>
      !rule.equates &&
      headsOf(rule).some((head) => head.relation.name === relation)
  );

const ruleGivers = (
  run: Run,
  rule: CompiledRule,
  relation: string,
  tuple: Tuple
) =>
  Effect.map(
    Effect.forEach(
      headsOf(rule).filter((head) => head.relation.name === relation),
      (head) => givers(run, rule, head, tuple)
    ),
    (all) => all.flat()
  );

/** The rules of a group with an answer that gives a row now. */
const answeredBy = (run: Run, relation: string, tuple: Tuple) =>
  Effect.gen(function* () {
    const found = new Set<CompiledRule>();
    for (const rule of givingTo(run, relation)) {
      if (
        (yield* ruleGivers(run, rule, relation, tuple)).some(
          ([, level]) => level !== NEVER
        )
      ) {
        found.add(rule);
      }
    }
    return found;
  });

/** The rows that ended and became a row, when a key or an equality rule made a value in them one with another: each gives it a candidate. */
const formersOf = (run: Run, relation: string, tuple: Tuple) => {
  const { chase } = run.support;
  const entry = entryAt(run, relation, valueKey(tuple));
  return chase === undefined || entry === undefined
    ? NONE
    : allOf(chase.formers, entry);
};

/** The rules that give a row now: each with an answer that gives it, and each that gives a row which became it. Worked out from the rows there are, so a group derived from nothing and one that followed changes say the same. */
const giversOf = (
  run: Run,
  relation: string,
  tuple: Tuple,
  seen: Set<Entry> = new Set()
): LogicEffect<Set<CompiledRule>> =>
  Effect.gen(function* () {
    const found = yield* answeredBy(run, relation, tuple);
    for (const ended of formersOf(run, relation, tuple)) {
      if (!seen.has(ended)) {
        seen.add(ended);
        for (const rule of yield* giversOf(run, relation, ended.tuple, seen)) {
          found.add(rule);
        }
      }
    }
    return found;
  });

/** Of some rules, the one whose written form sorts first. */
const leastRule = (rules: Iterable<CompiledRule>) =>
  [...rules].sort((x, y) => compareValues(x.source, y.source))[0];

/** What a group says of two rows with one key. Where the relation combines its rows, they are two combinations whose other columns differ. Otherwise one was derived: the one a rule gives, or the one that sorts later when rules give both; and of the rules that give it, the message names the one whose written form sorts first. */
const tell = (run: Run, { a, b, info }: KeyClash) =>
  Effect.gen(function* () {
    const shown = originalName(info.name);
    const columns = JSON.stringify(keyColumns(info));
    const rules = givingTo(run, info.name);
    if (rules.some((rule) => rule.aggregates.length > 0)) {
      return keyConflictDiffMsg(
        shown,
        columns,
        show([shown, ...b]),
        show([shown, ...a])
      );
    }
    const byB = yield* giversOf(run, info.name, b);
    const byA = byB.size > 0 ? byB : yield* giversOf(run, info.name, a);
    const [derived, held, by] =
      byB.size === 0 && byA.size > 0 ? [a, b, byA] : [b, a, byB];
    return keyConflictDerivedMsg(
      shown,
      columns,
      show(leastRule(by)?.source),
      show([shown, ...derived]),
      show([shown, ...held])
    );
  });

/** The least of the clashes among the rows that hold, as far as a run can find them, and every row in one, by relation and key. */
const clashesOf = (run: Run) => {
  let least: KeyClash | undefined;
  const clashing = new Map<string, Set<string>>();
  for (const [relation, key] of checked(run)) {
    for (const clash of besideOf(run, relation, key)) {
      least = leastClash(least, clash);
      getOrSet(clashing, relation, () => new Set())
        .add(valueKey(clash.a))
        .add(valueKey(clash.b));
    }
  }
  return { clashing, least };
};

const finish = (run: Run) => {
  const { clashing, least } = clashesOf(run);
  run.support.clashing = clashing.size === 0 ? undefined : clashing;
  if (least === undefined) {
    run.support.problem = undefined;
    return Effect.succeed(splitNet(run.net));
  }
  return Effect.map(tell(run, least), (problem) => {
    run.support.problem = problem;
    return splitNet(run.net);
  });
};

/** Gives each fact of a group whose rows have levels an entry, held from the lowest level. The rows are the group's own copies, since an entry is kept on its row and a fact's row is the database's. */
const startFrom = (run: Run) => {
  for (const name of run.stratum.members) {
    const rows = new TupleSet();
    for (const [key, tuple] of rowsOf(run.model, name).keyed()) {
      const entry = entryOf(run, name, tuple, key, false);
      entry.from = 0;
      entry.seen = 0;
      entry.n = 1;
      entry.placed = true;
      run.support.waiting.get(name)?.delete(key);
      rows.addKeyed(key, entry.tuple);
    }
    run.model.relations.set(name, rows);
  }
};

const chaseOf = (): Chase => ({
  adjacent: new Map(),
  formers: new WeakMap(),
  history: new Map(),
  holders: new Map(),
  images: new Map(),
  invented: new Set(),
  inventing: new Set(),
  paired: new WeakMap(),
  values: new Map(),
  watching: new Map(),
});

/** True for a group whose rules read nothing of its own, invent nothing, make no values one, and share no head that combines: every candidate has the lowest level, and counts as it comes. */
const isFlat = ({ members, rules }: Stratum) => {
  const shared = sharedHeads(rules);
  return rules.every(
    (rule) =>
      !(
        makesValues(rule) ||
        (shared.has(rule.head) && rule.aggregates.length > 0) ||
        rule.body.some(
          (literal) =>
            literal instanceof Atom && members.has(literal.relation.name)
        )
      )
  );
};

/** Attempts threshold-gated partitioned sort-merge ASOF join, fanout-16 Window Segment Tree, or single-pass SelfJoinAggregate execution for a flat rule. Returns true if handled. */
const tryFastRule = (run: Run, rule: CompiledRule): LogicEffect<boolean> => {
  if (!run.support.flat || run.optimistic) {
    return Effect.succeed(false);
  }
  const getRows = (name: string) => rowsOf(run.model, name);
  const asofMatches = tryAsofRule(rule, getRows);
  if (asofMatches !== undefined) {
    run.support.fastAggregateUsed = true;
    const sink = give(run, rule, 1);
    return Effect.as(sink(asofMatches), true);
  }
  const winRows = tryWindowTreeRule(rule, getRows);
  if (winRows !== undefined) {
    run.support.fastAggregateUsed = true;
    const relName = rule.head.relation.name;
    for (const row of winRows) {
      const problem = rowProblem(rule, row);
      if (problem !== undefined) {
        throw problem;
      }
      weigh(run, relName, row, valueKey(row), 0, 1);
    }
    return Effect.succeed(true);
  }
  const sjaPlan = rule.selfJoinAggregate;
  if (
    sjaPlan !== undefined &&
    rule.body.length === 3 &&
    rule.body[0] instanceof Atom
  ) {
    return Effect.flatMap(
      ensure(run.model, (rule.body[0] as Atom).relation),
      () => {
        const sjaRows = trySelfJoinAggregateRule(
          sjaPlan,
          rule.body.length,
          getRows
        );
        if (sjaRows === undefined) {
          return Effect.succeed(false);
        }
        run.support.fastAggregateUsed = true;
        const relName = rule.head.relation.name;
        for (const row of sjaRows) {
          const problem = rowProblem(rule, row);
          if (problem !== undefined) {
            return Effect.fail(problem);
          }
          weigh(run, relName, row, valueKey(row), 0, 1);
        }
        return Effect.succeed(true);
      }
    );
  }
  return Effect.succeed(false);
};

/** Re-derives a stratum that used ASOF or Window Segment Tree fast paths and computes exact gained/lost tuple deltas for incremental maintenance and `assuming`. */
const rederiveFastStratum = (
  model: Model,
  stratum: Stratum
): LogicEffect<{
  gained: Map<string, TupleSet>;
  lost: Map<string, TupleSet>;
}> =>
  Effect.gen(function* () {
    const before = new Map([] as readonly (readonly [string, TupleSet])[]);
    for (const name of stratum.members) {
      const prev = model.relations.get(name) ?? new TupleSet();
      before.set(name, prev.clone());
      const facts = startingFacts(model, name);
      model.relations.set(
        name,
        facts === undefined ? new TupleSet() : facts.clone()
      );
    }
    yield* deriveRows(model, stratum);
    const outGained = new Map([] as readonly (readonly [string, TupleSet])[]);
    const outLost = new Map([] as readonly (readonly [string, TupleSet])[]);
    for (const name of stratum.members) {
      const prev = before.get(name) ?? new TupleSet();
      const next = model.relations.get(name) ?? new TupleSet();
      const g = new TupleSet();
      const l = new TupleSet();
      for (const t of next.values()) {
        if (!prev.has(t)) {
          g.add(t);
        }
      }
      for (const t of prev.values()) {
        if (!next.has(t)) {
          l.add(t);
        }
      }
      if (g.size > 0) {
        outGained.set(name, g);
      }
      if (l.size > 0) {
        outLost.set(name, l);
      }
    }
    return { gained: outGained, lost: outLost };
  });

/** Derives a group from nothing, on top of its facts: every answer of every rule is a candidate, and the levels are settled lowest first. Rows that break a key are kept, with why, as following a change keeps them. */
export const deriveRows = (
  model: Model,
  stratum: Stratum,
  optimistic = false
) =>
  Effect.gen(function* () {
    const support: Support = {
      answers: new Map(),
      chase: stratum.rules.some(makesValues) ? chaseOf() : undefined,
      clashing: undefined,
      ends: new Map(),
      flat: isFlat(stratum),
      folds: new Map(),
      past: new Map(),
      problem: undefined,
      waiting: new Map(),
    };
    for (const name of stratum.members) {
      model.support.set(name, support);
    }
    const run = runOf(model, stratum, support, true, optimistic);
    if (!support.flat) {
      startFrom(run);
    }
    for (const rule of stratum.rules) {
      if (yield* tryFastRule(run, rule)) {
        continue;
      }
      yield* each(
        model,
        rule.body,
        give(run, rule, 1),
        NO_VARS,
        readerOf(run, rule.body),
        optimistic
      );
    }
    yield* settle(run);
    return yield* finish(run);
  });

/** The rows a relation gained or lost, when it did. */
const rowsIn = (rows: ReadonlyMap<string, TupleSet>, name: string) => {
  const found = rows.get(name);
  return found === undefined || found.size === 0 ? undefined : found;
};

const movedOf = (
  model: Model,
  stratum: Stratum,
  gained: ReadonlyMap<string, TupleSet>,
  lost: ReadonlyMap<string, TupleSet>
): Moved => {
  const read = readOutside(stratum);
  const outside = function* (rows: ReadonlyMap<string, TupleSet>) {
    for (const name of read) {
      const now = rowsOf(model, name);
      for (const tuple of rows.get(name)?.values() ?? []) {
        yield [name, now.stored(tuple) ?? tuple] as const;
      }
    }
  };
  const plus = batchOf(outside(gained));
  const minus = batchOf(outside(lost));
  const views = new Map<string, Rows | undefined>();
  return {
    ever: (name) => {
      const taken = minus.rows.get(name);
      return taken === undefined
        ? undefined
        : rowsView(rowsOf(model, name), taken);
    },
    gained: plus,
    lost: minus,
    was: (name) => {
      if (!views.has(name)) {
        const added = plus.ids.get(name);
        const taken = minus.rows.get(name);
        views.set(
          name,
          added === undefined && taken === undefined
            ? undefined
            : rowsView(rowsOf(model, name), taken, added)
        );
      }
      return views.get(name);
    },
  };
};

/** The places of a head that name its row: the ones that neither combine, nor compute, nor ask, nor invent, so their values are known before the body runs and do not change with what is asked. */
const namedBy = (rule: CompiledRule, head: Atom = rule.head) =>
  head.args.flatMap((arg, position) =>
    rule.aggregates.includes(position) || holdsSome(arg) || !isPattern(arg)
      ? []
      : [position]
  );

/** True for a head value that names a row: a variable, a value, or a record or list made of those. A value the head computes, or asks a question for, is worked out once the body has run, so it cannot stand in a goal before. */
const isPattern = (arg: unknown): boolean =>
  arg instanceof LogicVariable ||
  (patternParts(arg, false)?.every(isPattern) ?? isGroundValue(arg));

/** Runs an effect while clearing `model.view` (and optional cleanup) on exit. */
const withView = <A>(
  model: Model,
  effect: LogicEffect<A>,
  cleanup?: () => void
): LogicEffect<A> =>
  effect.pipe(
    Effect.ensuring(
      Effect.sync(() => {
        cleanup?.();
        model.view = undefined;
      })
    )
  );

/** Gives a sink the answers of a rule that give one of its heads some named rows: the rule's body behind a goal that holds the names, read as `view` says the relations around the group are. */
const naming = (
  run: Run,
  rule: CompiledRule,
  head: Atom,
  names: TupleSet,
  sinks: readonly (readonly [Model["view"], Sink])[]
) =>
  Effect.suspend(() => {
    const { model } = run;
    const positions = namedBy(rule, head);
    const { columns } = head.relation;
    const goal = new Atom(
      {
        columns: positions.map((position) => columns[position] as string),
        name: REACHED,
      },
      positions.map((position) => head.args[position])
    );
    const body = guarded(rule.body, goal);
    const reader = readerOf(run, rule.body, body);
    model.relations.set(REACHED, names);
    return withView(
      model,
      Effect.forEach(
        sinks,
        ([view, sink]) => {
          model.view = view;
          return each(model, body, sink, NO_VARS, reader);
        },
        { discard: true }
      ),
      () => {
        model.relations.delete(REACHED);
      }
    );
  });

/** What names the rows a change to what a rule asks about reaches: each use of a changed relation finds the answers that could have used a changed row, and each answer names a row by the head values that ask nothing. */
const reached = (
  run: Run,
  uses: readonly Use[],
  moved: Moved,
  args: readonly unknown[]
) =>
  Effect.gen(function* () {
    const { model } = run;
    const names = new TupleSet();
    const name: Sink = (answers) =>
      Effect.gen(function* () {
        for (const vars of answers) {
          names.add(
            plainTuple(args, vars) ?? (yield* tupleOf(model, args, vars))
          );
        }
      });
    model.view = moved.ever;
    for (const { at, body, relation } of uses) {
      for (const batch of [moved.lost, moved.gained]) {
        const rows = batch.rows.get(relation);
        yield* rows === undefined || body === undefined
          ? Effect.void
          : each(model, body, name, NO_VARS, {
              rows: (position) => (position === at ? rows : undefined),
            });
      }
    }
    return names;
  });

/** Counts the answers of a rule that a change to what it asks about reaches. Every answer that gave a row the change reaches, as things were, is taken away, and every answer that gives one, as things are, is added: an answer the change left alone is taken away and added. */
const asked = (
  run: Run,
  rule: CompiledRule,
  uses: readonly Use[],
  moved: Moved
) =>
  withView(
    run.model,
    Effect.gen(function* () {
      const args = namedBy(rule).map((position) => rule.head.args[position]);
      const names = yield* reached(run, uses, moved, args);
      if (names.size > 0) {
        yield* naming(run, rule, rule.head, names, [
          [moved.was, give(run, rule, -1)],
          [undefined, give(run, rule, 1)],
        ]);
      }
    })
  );

/** Counts what a change to the relations a group reads does to its candidates: the answers that used a row a relation lost, as things were, are taken away, and the answers that use a row a relation gained, as things are, are added. A rule that asks about a changed relation counts the answers the change reaches both ways itself. */
const outside = (run: Run, moved: Moved) =>
  withView(
    run.model,
    Effect.gen(function* () {
      const { model, stratum } = run;
      const changes = (name: string) =>
        moved.lost.rows.has(name) || moved.gained.rows.has(name);
      for (const rule of stratum.rules) {
        const uses = readingOf(rule).uses.filter((use) =>
          changes(use.relation)
        );
        if (uses.some((use) => use.asked)) {
          yield* asked(run, rule, uses, moved);
          continue;
        }
        for (const [batch, by] of [
          [moved.lost, -1],
          [moved.gained, 1],
        ] as const) {
          model.view = by < 0 ? moved.was : undefined;
          yield* using(run, rule, batch, give(run, rule, by));
        }
      }
    })
  );

/** Follows a change through a group: the facts it gained and lost are candidates added and taken away, what the relations it reads gained and lost changes the candidates its rules give, and the levels are settled lowest first. Returns what each relation of the group gained and lost; why the rows that hold then break a key, when they do, the group keeps. `regiven` are the unknowns of facts that came or went: whether a fact holds them is not what it was, so every class of values is worked out again, and the rows that hold them are paired again with the rows that have their key. */
export const followRows = (
  model: Model,
  stratum: Stratum,
  gained: ReadonlyMap<string, TupleSet>,
  lost: ReadonlyMap<string, TupleSet>,
  regiven: ReadonlySet<string> = new Set()
): LogicEffect<{
  gained: Map<string, TupleSet>;
  lost: Map<string, TupleSet>;
}> =>
  Effect.gen(function* () {
    const [first] = stratum.members;
    const support = model.support.get(first ?? "") as Support;
    if (support.fastAggregateUsed === true) {
      return yield* rederiveFastStratum(model, stratum);
    }
    const run = runOf(model, stratum, support);
    for (const key of regiven.size > 0
      ? (support.chase?.values?.keys() ?? [])
      : []) {
      run.links.add(key);
    }
    relink(run);
    repair(run, regiven);
    for (const name of stratum.members) {
      for (const [rows, by] of [
        [rowsIn(lost, name), -1],
        [rowsIn(gained, name), 1],
      ] as const) {
        for (const tuple of rows?.values() ?? []) {
          weigh(run, name, tuple, valueKey(tuple), 0, by, false);
        }
      }
    }
    yield* outside(run, movedOf(model, stratum, gained, lost));
    yield* settle(run);
    return yield* finish(run);
  });

/** Says how the rows of a group that made values one came about, as the rules give them from the rows there are, and keeps it until the group changes. */
const retold = (run: Run, name: string) => {
  const { model, stratum, support } = run;
  if (model.told.has(name)) {
    return Effect.succeed(model.told.get(name));
  }
  const chase = support.chase as Chase;
  const equal = new Map(
    [...chase.history].map(([key, history]) => [key, history.at(-1)?.[1]])
  );
  const inventions: Inventions = { equal, invented: new Set(chase.invented) };
  return Effect.map(
    justify(model, stratum.rules, run.relations, inventions),
    () => model.told.get(name)
  );
};

const answersNaming = (
  run: Run,
  rule: CompiledRule,
  head: Atom,
  tuple: Tuple
) => {
  const found: Vars[] = [];
  const names = new TupleSet();
  names.add(namedBy(rule, head).map((position) => tuple[position]));
  return naming(run, rule, head, names, [[undefined, keeping(found)]]).pipe(
    Effect.as(found)
  );
};

/** The answers of a rule that give one of its heads a row, each with the row's level. */
const givers = (run: Run, rule: CompiledRule, head: Atom, tuple: Tuple) =>
  Effect.gen(function* () {
    const { model } = run;
    const found = yield* answersNaming(run, rule, head, tuple);
    const key = valueKey(tuple);
    const giving: (readonly [Vars, number])[] = [];
    for (const vars of found) {
      const row = yield* tupleOf(model, head.args, vars);
      if (valueKey(row) !== key) {
        continue;
      }
      let level = levelOf(vars);
      if (rule.invents !== undefined) {
        const named = yield* inventedBy(model, rule, vars);
        const asking = entryAt(
          run,
          `${TRIGGER}${run.order.get(rule) ?? 0}`,
          triggerKey(named)
        );
        level =
          asking !== undefined && run.support.chase?.inventing?.has(asking)
            ? afterStage(asking)
            : NEVER;
      }
      giving.push([bare(vars), level]);
    }
    return giving;
  });

/** How a row a rule gave came about: of its candidates at the level it is held from, the least answer of the first rule that has one. */
const givenFrom = (
  run: Run,
  rules: readonly CompiledRule[],
  name: string,
  tuple: Tuple
) =>
  Effect.gen(function* () {
    const level = run.support.flat
      ? 0
      : (entryAt(run, name, valueKey(tuple))?.from ?? NEVER);
    for (const rule of rules) {
      const first = (yield* ruleGivers(run, rule, name, tuple)).flatMap(
        ([vars, at]) => (at === level ? [vars] : [])
      );
      const [vars] = first.sort((a, b) => compareAnswers(rule, a, b));
      if (vars !== undefined) {
        return { rule, vars };
      }
    }
    return;
  });

/** How a row that combines came about: every answer of its group, or for a row one answer picked, the least answer that gave its value. */
const combinedFrom = (run: Run, rules: readonly CompiledRule[], tuple: Tuple) =>
  Effect.gen(function* () {
    const { model } = run;
    const [pattern] = rules;
    const group = valueKey(
      tuple.map((value, at) =>
        pattern?.aggregates?.includes(at) ? null : value
      )
    );
    const matches: (readonly [Match, readonly unknown[]])[] = [];
    const seen = new Map<Atom, Set<string>>();
    for (const rule of rules) {
      const found = yield* answersNaming(run, rule, rule.head, tuple);
      const once = getOrSet(seen, rule.head, () => new Set<string>());
      for (const answer of found) {
        const vars = bare(answer);
        const id = answerKey(vars);
        const { key, values } = yield* matchValues(model, rule, vars);
        if (valueKey(key) === group && !once.has(id)) {
          once.add(id);
          matches.push([{ rule, vars }, values]);
        }
      }
    }
    const [first] = matches;
    if (first === undefined) {
      return;
    }
    const { rule } = first[0];
    const position = rule.aggregates[0] ?? 0;
    const picked = selectsAlone(rule)
      ? matches
          .filter(([, [value]]) => sameValue(value, tuple[position]))
          .map(([match]) => match)
          .sort(compareMatches(model.rules))[0]
      : undefined;
    return picked ?? { matches: matches.map(([match]) => match), rule };
  });

/** How a row came about, for `why`: the answer that gave it, or for a row that combines, the answers it combines. Nothing for a fact, and for a row no rule gives. It is found when asked, from the candidates the row has: of the ones at the level the row is held from, the least answer of the first rule tells it, which is the one deriving from nothing finds first. */
export const derivationOf = (
  model: Model,
  name: string,
  tuple: Tuple
): LogicEffect<Derivation | undefined> =>
  Effect.gen(function* () {
    yield* complete(model, name);
    const stratum = model.strata.get(name);
    const support = model.support.get(name);
    if (
      stratum === undefined ||
      support === undefined ||
      startingFacts(model, name)?.has(tuple)
    ) {
      return;
    }
    const run = runOf(model, stratum, support);
    if ((support.chase?.history?.size ?? 0) > 0) {
      const told = (yield* retold(run, name))?.get(valueKey(tuple));
      if (told !== undefined) {
        return told;
      }
    }
    const rules = givingTo(run, name);
    return rules.some((rule) => rule.aggregates.length > 0)
      ? yield* combinedFrom(run, rules, tuple)
      : yield* givenFrom(run, rules, name, tuple);
  });

/** What a model keeps of each row its rules gave, for tests and tools: the level the row is held from, the level it is held until, the level it can be read from, and its candidates by level. A row of a group with one level has the lowest. The rows of the relations a group keeps for itself are told too. */
export const keptBy = (model: Model) => {
  const out: Kept[] = [];
  const seen = new Set<Support>();
  const say = (group: string, entry: Entry) => {
    if (entry.n > 0) {
      const more = [...(entry.more ?? [])].sort(([a], [b]) => a - b);
      const { from, key, relation, tuple, until } = entry;
      const candidates = [[entry.level, entry.n] as const, ...more];
      out.push({
        candidates,
        from,
        group,
        key,
        relation,
        seen: entry.seen,
        tuple,
        until,
      });
    }
  };
  for (const [member, support] of model.support) {
    const stratum = model.strata.get(member);
    if (seen.has(support) || stratum === undefined) {
      continue;
    }
    seen.add(support);
    const [group = member] = [...stratum.members].sort();
    for (const relation of stratum.members) {
      const rows = model.relations.get(relation);
      const past = support.past.get(relation);
      for (const [key, tuple] of [
        ...(rows?.keyed() ?? []),
        ...(past?.keyed() ?? []),
      ]) {
        const entry = entryOn(tuple);
        if (entry === undefined) {
          const candidates = [[0, rows?.weightOf(key) ?? 0] as const];
          const flat = { from: 0, seen: 0, until: NEVER };
          out.push({ ...flat, candidates, group, key, relation, tuple });
        } else {
          say(group, entry);
        }
      }
    }
    for (const entries of support.waiting.values()) {
      for (const entry of entries.values()) {
        say(group, entry);
      }
    }
  }
  return out;
};

/** The terms of a rule that can read relations: its body and its heads. */
export const termsOf = (rule: CompiledRule) => [
  ...rule.body,
  ...headsOf(rule).flatMap(({ args }) => args),
];

/** A variable of its own, which fits any value. */
const anything = () => {
  fresh += 1;
  return new LogicVariable(`_any${fresh}`);
};

const asks = (term: unknown) => mentioned(term).length > 0;

/** A relation goal of a rule's body as a changed row is matched against it: an argument that asks a question fits any value, since what it asks may have changed too. */
const relaxed = (goal: Atom) =>
  goal.args.some(asks)
    ? new Atom(
        goal.relation,
        goal.args.map((arg) => (asks(arg) ? anything() : arg))
      )
    : goal;

/** A relation goal that stands inside a question, as a goal of a body: its values and the variables the rule's body can bind stay, and everything else fits any value. `own` are the variables an `exists` around it keeps to itself. */
const lifted = (goal: Atom, own: ReadonlySet<string>) =>
  new Atom(
    goal.relation,
    goal.args.map((arg) => {
      if (arg instanceof LogicVariable) {
        return arg.anonymous || own.has(arg.name) ? anything() : arg;
      }
      return arg instanceof LogicValue || asks(arg) ? anything() : arg;
    })
  );

/** The relation goals that stand in a term, however deep, each lifted. */
const goalsIn = (
  term: unknown,
  own: ReadonlySet<string> = new Set()
): Atom[] => {
  if (!(term instanceof LogicValue)) {
    return [];
  }
  const inner = isForm(term, "exists", "forall", "some")
    ? new Set([...own, ...ownVariables(term)])
    : own;
  const below = term.read.flatMap((part) => goalsIn(part, inner));
  return term instanceof Atom ? [lifted(term, own), ...below] : below;
};

/** A goal in front of some literals, ordered so each can run. */
const ordered = (goal: Atom, rest: readonly Literal[]) =>
  compilable(() =>
    goal.plain
      ? [goal, ...planLiterals(rest, goal.variables)]
      : planLiterals([goal, ...rest])
  );

const use = (goal: Atom, rest: readonly Literal[], asked: boolean): Use => {
  const body =
    ordered(goal, rest) ??
    ordered(
      goal,
      rest.filter((literal) => literal instanceof Atom)
    );
  return {
    asked,
    at: body?.indexOf(goal) ?? 0,
    body,
    relation: goal.relation.name,
  };
};

const NONE: readonly Entry[] = [];

const placesMap = memoWeak((body: readonly Literal[]) =>
  memoWeak((planned: readonly Literal[]): readonly Place[] =>
    planned.map((literal) => ({
      index: body.indexOf(literal),
      name: literal instanceof Atom ? literal.relation.name : undefined,
    }))
  )
);

/** The relations a group's rules read and do not derive, by name. */
const readOutside = memoWeak(
  (stratum: Stratum): ReadonlySet<string> =>
    new Set(
      stratum.rules
        .flatMap((rule) => readingOf(rule).uses.map((use) => use.relation))
        .filter((name) => !stratum.members.has(name))
    )
);

let fresh = 0;

export const readingOf: (rule: CompiledRule) => Reading = memoWeak((rule) => {
  const plain = new Map<Literal, Literal>();
  for (const literal of rule.body) {
    if (literal instanceof Atom) {
      plain.set(literal, relaxed(literal));
    } else if (!asks(literal)) {
      plain.set(literal, literal);
    }
  }
  const skeleton = [...plain.values()];
  const uses: Use[] = [];
  const goals = new Map<string, number>();
  const count = (goal: Atom) =>
    goals.set(goal.relation.name, (goals.get(goal.relation.name) ?? 0) + 1);
  const questions = (term: unknown) => {
    for (const goal of goalsIn(term)) {
      count(goal);
      uses.push(use(goal, skeleton, true));
    }
  };
  for (const literal of rule.body) {
    const goal = literal instanceof Atom ? plain.get(literal) : undefined;
    if (goal instanceof Atom) {
      count(goal);
      const rest = skeleton.filter((other) => other !== goal);
      uses.push(use(goal, rest, false));
      (literal as Atom).args.map(questions);
    } else {
      questions(literal);
    }
  }
  headsOf(rule)
    .flatMap(({ args }) => args)
    .map(questions);
  const loose = new Set<string>();
  for (const { name } of termsOf(rule).flatMap(mentioned)) {
    goals.set(name, (goals.get(name) ?? 0) - 1);
    if ((goals.get(name) ?? 0) < 0) {
      loose.add(name);
    }
  }
  return { loose, uses };
});

const _rowDeriverRegistered = registerRowDeriver(deriveRows);
