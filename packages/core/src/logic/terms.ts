/**
 * Core logic AST and runtime value classes (`LogicValue`, `LogicVariable`, `Atom`, `DeferredCall`, `LogicForm`, `Unknown`) and structural equality.
 */

import { Effect } from "effect";
import type { Environment } from "@/evaluation/environment";
import { heapLeft, heapParent, heapRight } from "@/modules/graph-kernel";
import {
  compareNumbers,
  decimalDigits,
  Exact,
  fromRational,
  isNumber,
  ratio,
} from "@/numbers/exact";

export interface CustomMerge {
  /** Whether Lion's symbolic solver proved associativity, commutativity, and idempotence. */
  readonly aci: boolean;
  /** Suspended form closed over captured values, for snapshots. */
  readonly closed?: unknown;
  /** The two-argument Lion function that joins two candidate values. */
  readonly fn: unknown;
  /** Canonical text key for comparing merge specifications and caching rules. */
  readonly id: string;
  /** The merge lambda form as written, for descriptions and snapshots. */
  readonly written: unknown;
}

export interface ComputedRelation {
  /** The function that builds it, such as `"graph/shortestPath"`. */
  readonly callee: string;
  /** Returns the rows for some input values, or a message when it cannot. */
  readonly compute: (
    tuples: (relation: string) => readonly (readonly unknown[])[],
    inputs: readonly unknown[]
  ) => readonly (readonly unknown[])[] | string;
  /** Relations whose tuples the computation reads. */
  readonly dependencies: readonly string[];
  /** The call that builds a goal: the callee, then its inputs and columns. */
  readonly form: (args: readonly unknown[]) => unknown[];
  /** How many leading columns are inputs, bound before the goal runs. */
  readonly inputs: number;
}

export interface RelationMetadata {
  /** True when this relation is governed/verified for production analytics. */
  readonly certified?: boolean;
  /** Human-readable business meaning of this relation. */
  readonly description?: string;
  /** Opt-in column names indexed for `db/search` full-text retrieval. */
  readonly fulltext?: readonly string[];
  /** When false, omits this relation's facts from the in-memory `txLog` history. Defaults to true. */
  readonly history?: boolean;
  /** Declared foreign keys mapping column name -> [targetRelation, targetColumn]. */
  readonly references?: Readonly<
    Record<string, readonly [targetRelation: string, targetColumn: string]>
  >;
  /** Alternate domain terms used to discover this relation. */
  readonly synonyms?: readonly string[];
}

export interface RelationInfo extends RelationMetadata {
  readonly columns: readonly string[];
  /** Set for relations computed from other relations instead of declared. */
  readonly computed?: ComputedRelation;
  /** Positions of the key columns; a keyed relation has one row per key. */
  readonly key?: readonly number[];
  /**
   * How the rows of a key combine across columns: a position and the
   * lattice aggregate that joins the values it gets there, such as `min`.
   * Every row a key gets, from a fact or a rule, is a candidate, and the key
   * holds their join; a column that does not merge must agree.
   */
  readonly merge?: readonly (readonly [position: number, kind: MergeKind])[];
  readonly name: string;
}

export interface LambdaInfo {
  readonly body: unknown;
  /** The scope the lambda closes over; undefined when it closes over none. */
  readonly environment: Environment | undefined;
  readonly parameters: readonly string[];
  /** Evaluated return-contract schema when the lambda checks its result. */
  readonly returnCheck?: unknown;
  /** The return-contract schema expression as written, when present. */
  readonly returns?: unknown;
  /**
   * True for a closed expression whose body defines local bindings (such as a
   * closed recursive lambda): `writeCall` keeps the outer `lambda` wrapper
   * even with no arguments so those `define` forms stay lexically scoped.
   */
  readonly scoped?: true;
  /**
   * The parameters as written, when some have contracts: names with
   * schemas; or the one name of a lambda that takes any number of
   * arguments, bound to the list of them.
   */
  readonly written?: readonly unknown[] | string;
}

export interface SchemaInfo {
  /**
   * The shape's form, closed over the values its names had when the schema
   * was declared: what a snapshot writes, and what tells declarations apart.
   * Undefined while the schema is being declared.
   */
  definition: DeferredCall | undefined;
  /**
   * The names of the schemas declared in one form with this one, in the
   * order written. They can name each other, so a snapshot writes them
   * together.
   */
  group: readonly string[];
  readonly name: string;
  /** The evaluated shape: what a value must fit. */
  shape: unknown;
  /**
   * The strings the shape uses as data: those it mentions outside `quote`
   * that named nothing when the schema was declared. What they mean must
   * not change, so nothing can be declared under one of them afterwards.
   */
  strings: ReadonlySet<string>;
}

export interface Built {
  readonly args: readonly unknown[];
  readonly by: LionFunction;
}

export interface Writer {
  /** Writes JSON data. */
  readonly data: (value: unknown) => unknown;
  /**
   * Writes a value with no Lion form, such as a function the environment
   * does not name. `callee` is how the program wrote it, when it called it.
   */
  readonly opaque: (value: unknown, callee?: unknown) => unknown;
  /** Writes a variable; by default its name. */
  readonly variable?: (variable: LogicVariable) => unknown;
}

export type LionFunction = (...args: unknown[]) => unknown;

export type MergeKind = string | CustomMerge;

export type FormName =
  | "not"
  | "was"
  | "and"
  | "or"
  | "="
  | "in"
  | "find"
  | "query"
  | "assuming"
  | "why"
  | "proof/prove"
  | "proof/bounds"
  | "proof/optimize"
  | "proof/sensitivity"
  | "fact"
  | "retract"
  | "where"
  | "rule"
  | "invariant"
  | "exists"
  | "some"
  | "schema/fits?";

export type Goal = Atom | LogicForm | DeferredCall | LogicVariable | boolean;

export type SchemaDescriptor =
  | { readonly kind: "named"; readonly info: SchemaInfo }
  | {
      readonly kind: "combinator";
      readonly args: readonly unknown[];
      readonly by: LionFunction;
      readonly name: string;
    }
  | {
      readonly kind: "predicate";
      readonly fn: LionFunction;
      readonly name: string | undefined;
    }
  | { readonly kind: "tuple"; readonly items: readonly unknown[] }
  | { readonly kind: "record"; readonly fields: Record<string, unknown> }
  | { readonly kind: "literal"; readonly value: unknown };

const NONE: readonly RelationInfo[] = [];

const HELD = new WeakMap<object, readonly RelationInfo[]>();

export const SCALARSET_EQUALITY_ONLY_MSG: string =
  "Scalarset values support equality (=) only, not ordering.";

/** Runs a function that returns a value, or an Effect that makes one. What the Effect can fail with and needs is the caller's to say. */
export const invoke = (
  fn: LionFunction,
  args: readonly unknown[]
): Effect.Effect<unknown> => {
  const result = fn(...args);
  return Effect.isEffect(result)
    ? (result as Effect.Effect<unknown>)
    : Effect.succeed(result);
};

/** `"?x"` is a logic variable name; `"?_"` and `"?_x"` are anonymous. */
export const isLogicVariableName = (name: string): boolean =>
  LOGIC_VARIABLE_PATTERN.test(name);

/** `"number/add"` has the form of a namespaced name: a module in lowercase, a slash, and a name. Such a string is always a name, never data, unless it is inside `quote`. */
export const isNamespacedName = (name: string): boolean =>
  NAMESPACED_NAME_PATTERN.test(name);

/** Canonical string key for a built-in or custom merge kind. */
export const mergeKey = (kind: MergeKind): string =>
  typeof kind === "string" ? kind : kind.id;

/** Human-readable name for a built-in or custom merge kind. */
export const mergeLabel = (kind: MergeKind): string =>
  typeof kind === "string" ? `aggregate/${kind}` : show(kind.written);

const isPlainTerm = (term: unknown) =>
  !(term instanceof LogicValue) || term instanceof LogicVariable;

/** The variables that `exists` lists, or that `some` stands for. */
export const ownVariables = (form: LogicForm): readonly string[] => {
  const [first] = form.parts;
  if (form.form === "exists") {
    return first as readonly string[];
  }
  return form.form === "some" && first instanceof LogicVariable
    ? [first.name]
    : [];
};

/** The relation calls a goal is made of when it is one, or an `and` of them, as a rule's head and what `some` describes are; undefined otherwise. */
export const callsOf = (goal: unknown): readonly Atom[] | undefined => {
  if (goal instanceof Atom) {
    return [goal];
  }
  if (!isForm(goal, "and")) {
    return undefined;
  }
  const calls: Atom[] = [];
  for (const part of goal.parts) {
    const inner = callsOf(part);
    if (inner === undefined) {
      return undefined;
    }
    calls.push(...inner);
  }
  return calls;
};

/** Rewrites a term top-down: `replace` returns a replacement or `undefined` to recurse into `Atom`, `LogicForm`, and `DeferredCall` children. */
export const replaceTerm = (
  term: unknown,
  replace: (value: unknown) => unknown
): unknown => {
  const hit = replace(term);
  if (hit !== undefined) {
    return hit;
  }
  const inner = (part: unknown) => replaceTerm(part, replace);
  if (term instanceof Atom || term instanceof LogicForm) {
    return term.map(inner);
  }
  return term instanceof DeferredCall
    ? new DeferredCall(
        inner(term.fn),
        term.callee,
        term.args.map(inner),
        term.aggregate
      )
    : term;
};

/** A term with some of its variables replaced: `replace` gives the term to put in place of a variable, or undefined to keep it. */
export const replaceVariables = (
  term: unknown,
  replace: (variable: LogicVariable) => unknown
): unknown =>
  replaceTerm(term, (value) =>
    value instanceof LogicVariable ? replace(value) : undefined
  );

export const optionalField = <K extends string, V>(
  key: K,
  value: V | undefined
): Partial<Record<K, V>> =>
  value === undefined ? {} : ({ [key]: value } as Record<K, V>);

/** Encodes `∀ vars. premises => conclusion` as `¬∃ vars. (premises ∧ ¬conclusion)`. */
export const forAllGoal = (
  varNames: readonly string[],
  premises: readonly unknown[],
  conclusion: unknown
): LogicForm =>
  new LogicForm("not", [
    new LogicForm("exists", [
      varNames,
      new LogicForm("and", [...premises, new LogicForm("not", [conclusion])]),
    ]),
  ]);

/** True for a logic form written with one of the given names. */
export const isForm = (
  value: unknown,
  name: FormName,
  other?: FormName,
  third?: FormName,
  fourth?: FormName
): value is LogicForm => {
  if (!(value instanceof LogicForm)) {
    return false;
  }
  const { form } = value;
  return form === name || form === other || form === third || form === fourth;
};

export const isGoal = (value: unknown): value is Goal =>
  typeof value === "boolean" || value instanceof LogicValue;

/** True for a goal that matches the rows of a relation somewhere in it. */
export const isRelational = (value: unknown): boolean =>
  value instanceof Atom ||
  ((isForm(value, "not", "and", "or", "exists") || isForm(value, "was")) &&
    value.parts.some(isRelational));

/** True for a question: a value that the engine answers. A goal with a relation in it, or with variables of its own, as `exists` has, is true when it has a match and false when it has none, and a find is the list of what it found. */
export const isQuestion = (value: unknown): boolean =>
  isForm(value, "find", "exists", "assuming", "why") ||
  isForm(value, "query") ||
  isForm(
    value,
    "proof/prove",
    "proof/bounds",
    "proof/optimize",
    "proof/sensitivity"
  ) ||
  value instanceof Atom ||
  (isForm(value, "not", "and", "or", "was") && value.parts.some(isQuestion));

/** True for a value that is not known until logic variables are bound: a variable, a waiting call, or a goal with no relation in it, which is true or false once its variables are. */
export const isWaiting = (value: unknown): boolean =>
  value instanceof LogicValue && !isQuestion(value);

const functionFlag = () => {
  const set = new WeakSet<object>();
  return {
    has: (value: unknown): boolean =>
      typeof value === "function" && set.has(value),
    mark: <F extends LionFunction>(fn: F): F => {
      set.add(fn);
      return fn;
    },
    set,
  };
};

const functionMeta = <T>() => {
  const map = new WeakMap<object, T>();
  return {
    get: (value: unknown): T | undefined =>
      typeof value === "function" ? map.get(value) : undefined,
    map,
    set: <F extends LionFunction>(fn: F, info: T): F => {
      map.set(fn, info);
      return fn;
    },
  };
};

export const makeRelationValue = <F extends LionFunction>(
  relation: RelationInfo,
  call: F
): F => logicFunction(RELATIONS.set(call, relation));

/** A function that makes a record of some keys from one value for each. A record that waits for a logic variable is a call to one, so the record is a term like any other: its values are the call's arguments. */
export const recordMaker = (keys: readonly string[]): LionFunction =>
  getOrSet(RECORD_MAKERS, JSON.stringify(keys), () =>
    ARGUMENTS_ONLY.mark(
      RECORD_KEYS.set(
        (...values: unknown[]) =>
          Object.fromEntries(keys.map((key, at) => [key, values[at]])),
        keys
      )
    )
  );

/** What a pattern is made of, when a term is one: the values of a record or the items of a list that waits, and for a schema, the arguments of a call that builds one. A value can be matched against such a term part by part, which binds the variables that stand in it. Any other term is a value once its variables are bound. */
export const patternParts = (
  term: unknown,
  asSchema: boolean
): readonly unknown[] | undefined => {
  if (!(term instanceof DeferredCall && typeof term.fn === "function")) {
    return undefined;
  }
  if (RECORD_KEYS.map.has(term.fn) || LIST_MAKERS.set.has(term.fn)) {
    return term.args;
  }
  const ofPattern = asSchema ? SCHEMA_BUILDERS.map.get(term.fn) : undefined;
  const [first, ...others] = term.args;
  const isPattern =
    ofPattern === false ||
    patternParts(first, true) !== undefined ||
    (others.length > 0 && !(first instanceof LogicValue));
  return ofPattern !== undefined && isPattern ? term.args : undefined;
};

/** True for a call that waits to make a list of its arguments. */
export const isListTerm = (term: unknown): boolean =>
  term instanceof DeferredCall && LIST_MAKERS.has(term.fn);

/** Marks functions that read nothing but their arguments, as every function of the standard library does. Lion can then tell what a goal that calls one depends on: the relations among its arguments. Any other function a host adds may read anything, a database included. */
export const readsOnlyArguments = (
  bindings: Readonly<Record<string, unknown>>
) => {
  for (const value of Object.values(bindings)) {
    if (typeof value === "function") {
      ARGUMENTS_ONLY.set.add(value);
    }
  }
};

/** Remembers the name each function is bound to, so a waiting call is written with a name that evaluates to its function. A function keeps its first name. */
export const nameFunctions = (bindings: Readonly<Record<string, unknown>>) => {
  for (const [name, value] of Object.entries(bindings)) {
    if (typeof value === "function" && !FUNCTION_NAMES.has(value)) {
      FUNCTION_NAMES.set(value, name);
    }
  }
};

export const registerLambda = <F extends LionFunction>(
  fn: F,
  info: LambdaInfo
): F => logicFunction(LAMBDAS.set(fn, info));

/** Remembers the call that built a function, so the function is written as that call, and whoever is handed it can see what it was built from. */
export const builtBy = <F extends LionFunction>(
  fn: F,
  by: LionFunction,
  args: readonly unknown[]
): F => BUILT.set(fn, { args, by });

/** True for a call to a lambda that closes over nothing: a `cond`, `match`, `eval`, or lambda that waits. Its body runs as plain Lion once the call does, so it can ask questions of its own. */
export const isWaitingForm = (call: DeferredCall): boolean => {
  const info = lambdaInfo(call.fn);
  return info !== undefined && info.environment === undefined;
};

const lambdaForm = ({ body, parameters, returns, written }: LambdaInfo) =>
  returns === undefined
    ? ["lambda", written ?? parameters, body]
    : ["lambda", written ?? parameters, body, returns];

/** The name a function is written with: a relation's, a schema's, or the first name the function was bound to. */
export const nameOf = (fn: unknown): string | undefined =>
  typeof fn === "function"
    ? (RELATIONS.get(fn)?.name ??
      SCHEMAS.get(fn)?.name ??
      FUNCTION_NAMES.get(fn))
    : undefined;

/** The kind and name of a bound value (logic variable, relation, schema, or named function), if it has one. */
export const namedBinding = (
  value: unknown
): readonly [string, string] | undefined => {
  if (value instanceof LogicVariable) {
    return ["logic variable", `?${value.name}`];
  }
  const name = nameOf(value);
  if (name === undefined) {
    return undefined;
  }
  const kind =
    relationOf(value) === undefined
      ? schemaOf(value) === undefined
        ? "function"
        : "schema"
      : "relation";
  return [kind, name];
};

const writeFunction = (
  fn: LionFunction,
  writer: Writer,
  callee?: unknown
): unknown => {
  const name = nameOf(fn);
  if (name !== undefined) {
    return name;
  }
  const built = BUILT.get(fn);
  if (built !== undefined) {
    return [
      writeFunction(built.by, writer),
      ...built.args.map((arg) => write(arg, writer)),
    ];
  }
  const info = LAMBDAS.get(fn);
  return info !== undefined && info.environment === undefined
    ? lambdaForm(info)
    : writer.opaque(fn, callee);
};

const writeCall = (call: DeferredCall, writer: Writer) => {
  const args = call.args.map((arg) => write(arg, writer));
  const keys = recordKeys(call.fn);
  if (keys !== undefined) {
    return Object.fromEntries(keys.map((key, at) => [key, args[at]]));
  }
  const info = lambdaInfo(call.fn);
  if (info === undefined || info.environment !== undefined) {
    const head =
      typeof call.fn === "function"
        ? writeFunction(call.fn as LionFunction, writer, call.callee)
        : write(call.fn, writer);
    return [head, ...args];
  }
  const kept = info.parameters.flatMap((name, at) =>
    args[at] === name ? [] : [at]
  );
  return kept.length === 0 && !info.scoped
    ? info.body
    : [
        ["lambda", kept.map((at) => info.parameters[at]), info.body],
        ...kept.map((at) => args[at]),
      ];
};

export const isPlainObject = (
  value: unknown
): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** Whether a runtime value is a non-null object or function. */
export const isObjectOrFn = (value: unknown): value is object =>
  typeof value === "function" || (typeof value === "object" && value !== null);

/** Safe own-property lookup with fallback, shared by verified extracted kernels. */
export const ownGet = (o: unknown, k: string, fb: unknown): unknown =>
  Object.hasOwn(o as Record<string, unknown>, k)
    ? (o as Record<string, unknown>)[k]
    : fb;

/** Looks up `key` in a `Map` or `WeakMap`, computing and storing it when absent. */
export const getOrSet = <K, V>(
  map: { get(key: K): V | undefined; set(key: K, value: V): unknown },
  key: K,
  create: () => V
): V => {
  const existing = map.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const value = create();
  map.set(key, value);
  return value;
};

/** Memoizes a pure function over object keys using a `WeakMap`. */
export const memoWeak = <K extends object, V>(
  compute: (key: K) => V
): ((key: K) => V) => {
  const cache = new WeakMap<K, V>();
  return (key: K) => getOrSet(cache, key, () => compute(key));
};

/** Appends `value` to the array stored under `key`, creating it when absent. */
export const pushMap = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
  getOrSet(map, key, () => []).push(value);
};

/** Inserts `value` into the set stored under `key`, creating it when absent. */
export const addMapSet = <K, V>(
  map: { get(key: K): Set<V> | undefined; set(key: K, value: Set<V>): unknown },
  key: K,
  value: V
): void => {
  getOrSet(map, key, () => new Set<V>()).add(value);
};

/** Returns the inner `Map` stored under `key`, creating and storing it when absent. */
export const getMapMap = <K, V1, V2>(
  map: Map<K, Map<V1, V2>>,
  key: K
): Map<V1, V2> => getOrSet(map, key, () => new Map<V1, V2>());

/** Child elements of an array or plain record; undefined for scalars and class instances. */
export const valueChildren = (
  value: unknown
): readonly unknown[] | undefined => {
  if (Array.isArray(value)) {
    return value;
  }
  return isPlainObject(value) ? Object.values(value) : undefined;
};

/** Recursively rewrites every `Unknown` inside arrays and plain records. */
export const rewriteUnknowns = (
  value: unknown,
  replace: (unknown: Unknown) => unknown
): unknown => {
  if (value instanceof Unknown) {
    return replace(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteUnknowns(item, replace));
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, rewriteUnknowns(v, replace)])
    );
  }
  return value;
};

const variableName = (variable: LogicVariable) =>
  `?${variable.anonymous ? "_" : variable.name}`;

/** A variable as people read it: the variables of an `exists` are renamed apart while it is answered, and show with the names the program wrote. */
const shownName = (variable: LogicVariable) =>
  variableName(variable).replace(RENAMED, "");

/** Writes a logic value as the Lion expression that evaluates to it. Every reader shares this one shape: messages and `why`, the keys that tell rules apart, and snapshots. */
const writeLogicForm = (
  item: LogicForm,
  inner: (value: unknown) => unknown
): unknown => {
  if (item.form === "exists") {
    const [names, goal] = item.parts;
    return [
      "exists",
      (names as readonly string[]).map((name) => `?${name}`),
      inner(goal),
    ];
  }
  const [goal, assert] = item.parts;
  if (item.form === "invariant") {
    return ["invariant", inner(goal), { assert }];
  }
  if (item.form === "query") {
    return assert === undefined
      ? ["query", inner(goal)]
      : ["query", inner(goal), assert];
  }
  if (item.form === "where") {
    return { where: inner(goal) };
  }
  return [item.form, ...item.parts.map(inner)];
};

export const write = (item: unknown, writer: Writer): unknown => {
  const inner = (value: unknown) => write(value, writer);
  if (item instanceof LogicVariable) {
    return (writer.variable ?? variableName)(item);
  }
  if (item instanceof DeferredCall) {
    return writeCall(item, writer);
  }
  if (item instanceof Atom) {
    const args = item.args.map(inner);
    return item.relation.computed?.form(args) ?? [item.relation.name, ...args];
  }
  if (item instanceof LogicForm) {
    return writeLogicForm(item, inner);
  }
  if (item instanceof Unknown) {
    const own = { data: writer.data, opaque: writer.opaque };
    return ["some", `?${item.variable}`, write(item.goal, own)];
  }
  if (item instanceof ScalarsetAtom) {
    return [
      "array/at",
      [
        "find",
        "?s",
        ["schema/fits?", "?s", ["schema/scalarset", item.domain, item.size]],
      ],
      item.index,
    ];
  }
  if (typeof item === "function") {
    return writeFunction(item as LionFunction, writer);
  }
  if (isJsonText(item)) {
    return writer.data(item);
  }
  if (item instanceof Exact) {
    return [
      "number/divide",
      fromRational(ratio(item.n)),
      fromRational(ratio(item.d)),
    ];
  }
  if (Array.isArray(item)) {
    return ["array/make", ...item.map(inner)];
  }
  return isPlainObject(item)
    ? Object.fromEntries(
        Object.entries(item).map(([key, value]) => [key, inner(value)])
      )
    : writer.opaque(item);
};

/** Writes JSON data so that it evaluates to itself: lists, records, and strings that would evaluate to something else go inside `quote`. Logic variable names and namespaced names such as "number/add" always do; `isBound` says which other strings are names. */
export const quoted =
  (isBound: (text: string) => boolean = () => false) =>
  (value: unknown): unknown => {
    if (typeof value === "string") {
      return isLogicVariableName(value) || value.includes("/") || isBound(value)
        ? ["quote", value]
        : value;
    }
    return typeof value === "object" && value !== null
      ? ["quote", value]
      : value;
  };

/** Extracts the string value from a bare string or `["quote", string]` Lion form, or undefined otherwise. */
export const unquotedString = (form: unknown): string | undefined => {
  if (typeof form === "string") {
    return form;
  }
  if (
    Array.isArray(form) &&
    form.length === 2 &&
    form[0] === "quote" &&
    typeof form[1] === "string"
  ) {
    return form[1] as string;
  }
  return undefined;
};

/** What a value JSON cannot hold is called where people read it, in angle brackets as a function is: an object by its class, such as `<Map>`, a number by its text, such as `<NaN>`, and anything else by its type, such as `<bigint>` or `<undefined>`. */
const kindOf = (value: unknown): string => {
  if (typeof value === "function") {
    return "function";
  }
  if (typeof value === "number") {
    return String(value);
  }
  if (typeof value === "object" && value !== null) {
    return Object.getPrototypeOf(value)?.constructor?.name ?? "object";
  }
  return typeof value;
};

/** Shows a value to people, in messages and results: data as it is, and a logic value as the Lion expression that evaluates to it. */
export const render = (value: unknown): unknown =>
  isDataOf(value, true, false) ? value : write(value, DISPLAY);

export const show = (value: unknown): string =>
  JSON.stringify(render(value)) ?? String(value);

/** The Lion expression that evaluates to a value. Unlike `render`, data is written so that it stays data: a string that would evaluate to something else, a list, or a record goes inside `quote`. So the string `"value/number?"` reads differently from the function of that name. `isBound` says which other strings are names where the expression is read. */
export const expression = (
  value: unknown,
  isBound?: (text: string) => boolean
): unknown =>
  write(
    value,
    isBound === undefined ? DISPLAY : { ...DISPLAY, data: quoted(isBound) }
  );

/** Writes a goal with the values an answer gave its variables. A variable the answer does not bind, such as one a question inside the goal binds for itself, stays a variable. */
export const instantiate = (
  goal: unknown,
  vars: ReadonlyMap<string, unknown>
): unknown =>
  write(goal, {
    ...DISPLAY,
    variable: (variable) =>
      vars.has(variable.name)
        ? write(vars.get(variable.name), DISPLAY)
        : shownName(variable),
  });

/** True for JSON data, or with `unknowns`, data that may hold unknowns. A number is data whatever its form; with `fractions` false, a fraction no decimal writes, such as 1/3, is not, as JSON text cannot hold it. */
const isDataOf = (
  value: unknown,
  unknowns: boolean,
  fractions: boolean
): boolean => {
  if (value === null) {
    return true;
  }
  switch (typeof value) {
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value);
    default:
      break;
  }
  if (!(Array.isArray(value) || isPlainObject(value))) {
    if (value instanceof Exact) {
      return fractions || decimalDigits(value) !== undefined;
    }
    if (value instanceof ScalarsetAtom) {
      return fractions;
    }
    return value instanceof Unknown && unknowns;
  }
  for (const item of Array.isArray(value) ? value : Object.values(value)) {
    if (!isDataOf(item, unknowns, fractions)) {
      return false;
    }
  }
  return true;
};

/** Facts may only contain data: JSON values, and unknowns anywhere a JSON value can stand. */
export const isGroundValue = (value: unknown): boolean =>
  isDataOf(value, true, true);

/** True for JSON data with no unknown in it. */
export const isJson = (value: unknown): boolean => isDataOf(value, false, true);

/** True for data JSON text can hold as it is: no unknown, and no fraction no decimal writes. */
const isJsonText = (value: unknown): boolean => isDataOf(value, false, false);

/** True for JSON data: what a row holds, and so what a row's value can equal. Anything else among the arguments of a relation call, such as a function, is a schema for the column. */
export const isData = (value: unknown): boolean => {
  if (typeof value !== "object" || value === null) {
    return isGroundValue(value);
  }
  if (!DATA.has(value) && isGroundValue(value)) {
    DATA.add(value);
  }
  return DATA.has(value);
};

/** The value with its records' keys sorted. No JSON text holds a raw control character, so an unknown is a string that starts with one, and a string of the data that starts with one gets another in front. */
const canonical = (value: unknown): unknown => {
  if (typeof value === "string") {
    return value.charCodeAt(0) === 0 ? `\u0000${value}` : value;
  }
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value instanceof Unknown) {
    return `\u0000?${value.key}`;
  }
  if (value instanceof ScalarsetAtom) {
    return `\u0000S${value.domain}\u0000${value.index}`;
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])])
    );
  }
  return value instanceof Exact ? `\u0000#${value.n}/${value.d}` : value;
};

/** A key that is equal for structurally equal data. */
export const valueKey = (value: unknown): string =>
  JSON.stringify(canonical(value)) ?? "undefined";

/** Canonical value key for the tuple elements at the given column positions. */
export const projectKey = (
  positions: readonly number[],
  tuple: readonly unknown[]
): string => valueKey(positions.map((position) => tuple[position]));

/** A key that is equal for variable-binding maps binding the same variables alike. */
export const answerKey = (vars: ReadonlyMap<string, unknown>): string =>
  valueKey([...vars].sort(([a], [b]) => (a < b ? -1 : 1)));

/** A key that is equal for logic values a snapshot would write the same way: JSON data by value, variables apart from strings that look like them, and functions and relations by name. Undefined for a value with no written form, such as a lambda that closes over a scope, so it is never taken for another value. */
export const logicKey = (value: unknown): string | undefined => {
  try {
    return valueKey(write(value, KEYED));
  } catch (error) {
    if (error instanceof Unwritable) {
      return undefined;
    }
    throw error;
  }
};

/** Structural equality for JSON data, identity for everything else. */
export const sameValue = (a: unknown, b: unknown): boolean => {
  if (
    typeof a !== "object" ||
    typeof b !== "object" ||
    a === null ||
    b === null
  ) {
    return a === b || Object.is(a, b);
  }
  return isGroundValue(a) && isGroundValue(b)
    ? valueKey(a) === valueKey(b)
    : Object.is(a, b);
};

const typeRank = (value: unknown): number => {
  if (value === null) {
    return 0;
  }
  switch (typeof value) {
    case "boolean":
      return 1;
    case "number":
      return 2;
    case "string":
      return 3;
    default:
      break;
  }
  if (Array.isArray(value)) {
    return 4;
  }
  if (isPlainObject(value)) {
    return 5;
  }
  if (value instanceof Exact) {
    return 2;
  }
  return value instanceof Unknown ? 6 : value instanceof ScalarsetAtom ? 7 : 8;
};

const compareLists = (a: readonly unknown[], b: readonly unknown[]): number => {
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const order = compareValues(a[index], b[index]);
    if (order !== 0) {
      return order;
    }
  }
  return a.length - b.length;
};

/** A total order on data: null, then booleans, numbers, strings, arrays, records, and unknowns. Arrays compare element by element, records by their sorted entries, and unknowns by how they are written, so sorting never depends on how an answer was found. */
const compareOrderable = (a: boolean | string, b: boolean | string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

const sortedRecordEntries = (record: Record<string, unknown>) =>
  Object.keys(record)
    .sort()
    .map((key) => [key, record[key]]);

export const compareValues = (a: unknown, b: unknown): number => {
  const rank = typeRank(a) - typeRank(b);
  if (rank !== 0) {
    return Math.sign(rank);
  }
  if (isNumber(a) && isNumber(b)) {
    return typeof a === "number" && typeof b === "number"
      ? Math.sign(a - b)
      : compareNumbers(a, b);
  }
  if (typeof a === "boolean" || typeof a === "string") {
    return compareOrderable(a, b as boolean | string);
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return compareLists(a, b);
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    return compareLists(sortedRecordEntries(a), sortedRecordEntries(b));
  }
  return compareOpaque(a, b);
};

/** Variable names a term or goal mentions, in reading order. */
export function termVariables(term: unknown): readonly string[] {
  return term instanceof LogicValue ? term.variables : [];
}

/** True when a logic value hides inside an array or record. */
export const containsNestedLogic = (term: unknown): boolean =>
  valueChildren(term)?.some(
    (item) => item instanceof LogicValue || containsNestedLogic(item)
  ) ?? false;

/** Returns the finite ordered array of opaque `ScalarsetAtom` elements for a scalarset domain and size. */
export const scalarsetAtoms = (
  domain: string,
  size: number
): readonly ScalarsetAtom[] =>
  Array.from({ length: size }, (_, i) => new ScalarsetAtom(domain, i, size));

/** True when `value` is or recursively contains a `ScalarsetAtom`. */
export const containsScalarset = (value: unknown): boolean => {
  if (value instanceof ScalarsetAtom) {
    return true;
  }
  const children = valueChildren(value);
  if (children === undefined) {
    return false;
  }
  return children.some(containsScalarset);
};

const canonicalizeScalarsetRec = (
  value: unknown,
  maps: Map<string, Map<number, number>>
): unknown => {
  if (value instanceof ScalarsetAtom) {
    const table = getOrSet(maps, value.domain, () => new Map());
    let mapped = table.get(value.index);
    if (mapped === undefined) {
      mapped = table.size;
      table.set(value.index, mapped);
    }
    return new ScalarsetAtom(value.domain, mapped, value.size);
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeScalarsetRec(item, maps));
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      out[k] = canonicalizeScalarsetRec(value[k], maps);
    }
    return out;
  }
  return value;
};

/** Canonicalizes every `ScalarsetAtom` in `value` by renaming each domain's atoms in deterministic order of first appearance. */
export const canonicalizeScalarsets = (value: unknown): unknown =>
  canonicalizeScalarsetRec(value, new Map());

const compareOpaque = (a: unknown, b: unknown): number => {
  if (a instanceof ScalarsetAtom && b instanceof ScalarsetAtom) {
    return a.domain === b.domain
      ? Math.sign(a.index - b.index)
      : compareOrderable(a.domain, b.domain);
  }
  return a instanceof Unknown && b instanceof Unknown
    ? compareValues(a.form, b.form)
    : 0;
};

/** Extracts `{ domain, size }` from `schema/scalarset` arguments `[size]` or `[domain, size]`. */
export const scalarsetSpec = (
  args: readonly unknown[]
): { readonly domain: string; readonly size: number } =>
  args.length === 1
    ? { domain: "scalar", size: args[0] as number }
    : { domain: args[0] as string, size: args[1] as number };

export const schemaParts = (term: unknown): readonly unknown[] => {
  if (typeof term === "function") {
    const named = schemaOf(term);
    if (named === undefined) {
      return buildOf(term)?.args ?? NONE;
    }
    return named.definition === undefined ? NONE : [named.definition];
  }
  if (Array.isArray(term)) {
    return term;
  }
  return isPlainObject(term) ? Object.values(term) : NONE;
};

const mention = (
  term: unknown,
  into: RelationInfo[],
  open?: Set<unknown>
): void => {
  const relation = term instanceof Atom ? term.relation : relationOf(term);
  if (relation !== undefined) {
    into.push(relation);
  }
  if (term instanceof LogicValue) {
    for (const part of term.read) {
      mention(part, into, open);
    }
    return;
  }
  if (!isObjectOrFn(term)) {
    return;
  }
  let held = HELD.get(term);
  if (held === undefined) {
    const isOpen = !(open === undefined) && open.has(term);
    const parts = isOpen ? NONE : schemaParts(term);
    if (parts.length === 0) {
      return;
    }
    const found: RelationInfo[] = [];
    const inside = open ?? new Set<unknown>();
    inside.add(term);
    for (const part of parts) {
      mention(part, found, inside);
    }
    held = found;
    if (open === undefined) {
      HELD.set(term, held);
    }
  }
  for (const found of held) {
    into.push(found);
  }
};

/** The relations a term mentions, however deep. */
export const mentioned = (term: unknown): readonly RelationInfo[] => {
  const found: RelationInfo[] = [];
  mention(term, found);
  return found;
};

/** Canonical [logic] message for CALM coordination requirements. */
export const calmCoordinationMsg = (subject: string, detail: string): string =>
  `CALM coordination required (${subject}): ${detail}.`;

/** Canonical [logic] message for quorum consensus failures. */
export const quorumConsensusMsg = (subject: string, detail: string): string =>
  `Quorum consensus error (${subject}): ${detail}.`;

/** Canonical [logic] warning when a query clause introduces a Cartesian product. */
export const cartesianProductWarningMsg = (clauseText: string): string =>
  `Clause ${clauseText} shares no bound variables with prior clauses, causing a Cartesian product.`;

/** Canonical [logic] conflict message for mismatched idempotency keys. */
export const journalIdempotencyMsg = (
  idempotencyKey: string,
  revision: number
): string =>
  `Idempotency key "${idempotencyKey}" was already committed with a different program at revision ${revision}.`;

/** Canonical [logic] error when no reconcile act handler is registered. */
export const reconcileActHandlerMsg = (kind: string, id: string): string =>
  `No act handler registered for kind "${kind}" (act "${id}").`;

/** Canonical [logic] failure when a trajectory invariant returns false. */
export const trajectoryRuleFalseMsg = (name: string): string =>
  `Trajectory rule "${name}" returned false.`;

/** Strips an internal `#<digits>` alpha-rename or length suffix from a logic variable name. */
export const stripRenameSuffix = (name: string): string =>
  name.replace(RENAMED, "");

/** Unwraps named schema references to their underlying shape, stopping cleanly on cycles or undeclared forward refs. */
export const throughNames = (
  schema: unknown,
  seen = new Set<unknown>()
): unknown => {
  const named = schemaOf(schema);
  if (
    named === undefined ||
    (named.definition === undefined && named.shape === undefined) ||
    seen.has(schema)
  ) {
    return schema;
  }
  seen.add(schema);
  return throughNames(named.shape, seen);
};

/** Returns the inner schema of a `schema/optional`, or undefined for any other schema. */
export const optionalInner = (schema: unknown): unknown => {
  const built = buildOf(throughNames(schema));
  return built !== undefined && nameOf(built.by) === "schema/optional"
    ? built.args[0]
    : undefined;
};

/** Classifies any Lion schema value into a canonical 6-variant `SchemaDescriptor` (named, combinator, predicate, tuple, record, literal). */
export const describeSchema = (schema: unknown): SchemaDescriptor => {
  const named = schemaOf(schema);
  if (named !== undefined) {
    return { kind: "named", info: named };
  }
  const built = buildOf(schema);
  if (built !== undefined) {
    const fnName = nameOf(built.by);
    if (fnName !== undefined) {
      return {
        args: built.args,
        by: built.by,
        kind: "combinator",
        name: fnName,
      };
    }
  }
  if (typeof schema === "function") {
    return {
      fn: schema as LionFunction,
      kind: "predicate",
      name: nameOf(schema),
    };
  }
  if (Array.isArray(schema)) {
    return { items: schema, kind: "tuple" };
  }
  if (isPlainObject(schema)) {
    return { fields: schema, kind: "record" };
  }
  return { kind: "literal", value: schema };
};

/** Binary-searches the first index in sorted `items` where `isBefore(items[i])` is false. */
export const lowerBound = <T>(
  items: readonly T[],
  isBefore: (item: T) => boolean
): number => {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (isBefore(items[mid] as T)) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
};

/** Every logic value shows as the Lion expression that evaluates to it. */
export abstract class LogicValue {
  private mentioned: readonly string[] | undefined;

  /** The terms the value is made of, in the order they are written. */
  abstract readonly parts: readonly unknown[];

  /** The parts that can read relations, when the value is answered: all of them, except for what `some` describes. */
  get read(): readonly unknown[] {
    return this.parts;
  }

  /** The logic variables the value mentions, in reading order. */
  get variables(): readonly string[] {
    this.mentioned ??= this.parts.flatMap(termVariables);
    return this.mentioned;
  }

  toJSON(): unknown {
    return render(this);
  }
}

export class LogicVariable extends LogicValue {
  /** The variable name without the leading `?`. */
  readonly name: string;

  constructor(name: string) {
    super();
    this.name = name;
  }

  get anonymous(): boolean {
    return this.name.startsWith("_");
  }

  get parts(): readonly unknown[] {
    return [];
  }

  override get variables(): readonly string[] {
    return [this.name];
  }
}

export class DeferredCall extends LogicValue {
  /** The function to call, or a term that evaluates to one. */
  readonly fn: unknown;

  /** The callee as the program wrote it, shown for a function with no name. */
  readonly callee: unknown;

  readonly args: readonly unknown[];

  /** The kind of an aggregate call, such as `"sum"` or a custom merge. As a whole argument of a rule head it aggregates over the rule's matches; anywhere else it combines a list. */
  readonly aggregate: MergeKind | undefined;

  constructor(
    fn: unknown,
    callee: unknown,
    args: readonly unknown[],
    aggregate?: MergeKind
  ) {
    super();
    this.fn = fn;
    this.callee = callee;
    this.args = args;
    this.aggregate = aggregate;
  }

  get parts(): readonly unknown[] {
    return [this.fn, ...this.args];
  }
}

/** A relation applied to terms, such as `["dep", "?x", "?y"]`. */
export class Atom extends LogicValue {
  readonly relation: RelationInfo;

  readonly args: readonly unknown[];

  /** True when every argument is a variable or a value, with nothing to run. */
  readonly plain: boolean;

  constructor(relation: RelationInfo, args: readonly unknown[]) {
    super();
    this.relation = relation;
    this.args = args;
    this.plain = args.every(isPlainTerm);
  }

  get parts(): readonly unknown[] {
    return this.args;
  }

  map(change: (part: unknown) => unknown): Atom {
    return new Atom(this.relation, this.args.map(change));
  }
}

/** A logic form, held the way it is written: its name, then its parts. - `["not", goal]`: the goal has no match. - `["and", goal, ...]` and `["or", goal, ...]`: all, or any, of the goals. - `["=", term, term]`: the two terms are the same value. - `["in", element, list]`: the element is one of the list's items. - `["find", template, goal]`: the template's value for every match of the goal, as a sorted list. - `["assuming", change, ..., expression]`: what the expression gives in the database as it would be after the changes, each a `fact`, `retract`, or `rule` form held as a logic form of its parts' values. - `["rule", head, goal, ...]` and `["invariant", goal, assert]`: a rule or invariant held rather than added, as a change that `assuming` makes or that a `retract` takes back. - `["exists", names, goal]`: the goal holds for some values of the variables `names` lists, which are its own. Its parts are the names, without the `?`, and the goal. - `["some", variable, goal]`: the unknown value that `variable` stands for in a match of the goal, once the variables the answer binds have their values. See `Unknown`. - `["schema/fits?", value, schema]`: the value fits the schema. */
export class LogicForm extends LogicValue {
  readonly form: FormName;

  readonly parts: readonly unknown[];

  constructor(form: FormName, parts: readonly unknown[]) {
    super();
    this.form = form;
    this.parts = parts;
  }

  /** The variables the form mentions. Those that `exists` lists, and the one `some` stands for, are the form's own, so they are not among them. */
  override get variables(): readonly string[] {
    const own = ownVariables(this);
    return own.length === 0
      ? super.variables
      : super.variables.filter((name) => !own.includes(name));
  }

  /** What `some` describes names an unknown and reads nothing, but the arguments of its relation calls are values, which can ask. */
  override get read(): readonly unknown[] {
    return this.form === "some"
      ? (callsOf(this.parts[1]) ?? []).flatMap((call) => call.args)
      : this.parts;
  }

  map(change: (part: unknown) => unknown): LogicForm {
    return new LogicForm(this.form, this.parts.map(change));
  }
}

/** A value that exists, but that nothing has said what it is: written `["some", "?m", ["mother", "ben", "?m"]]`, the value `?m` stands for in a row `["mother", "ben", ?m]`. A rule whose head says `exists` invents one for each variable it lists, and a program can write one. An unknown is data, as a string is: rows, facts, and answers can hold it, and it is equal to itself and to nothing else, as a constant is. Two unknowns are the same when they are written the same way. The variables of its goal other than `variable` are its own too: `["some", "?f", ["and", ["father", "ann", "?f"], ["mother", "ann", "?m"]]]` is the `?f` of some pair of `?f` and `?m` that the goal describes. */
export class Unknown {
  readonly variable: string;

  /** What the value is known to be part of: a relation call or an `and` of them. */
  readonly goal: unknown;

  /** Equal for unknowns written the same way. */
  readonly key: string;

  private written: unknown;

  constructor(variable: string, goal: unknown) {
    this.variable = variable;
    this.goal = goal;
    this.key = logicKey(this) ?? JSON.stringify(this.form);
  }

  /** How the unknown reads, which is also how it sorts. Worked out when first read: most unknowns are never shown or sorted. */
  get form(): unknown {
    this.written ??= write(this, DISPLAY);
    return this.written;
  }

  toJSON(): unknown {
    return this.form;
  }
}

/** Raised by a writer for a value with no Lion form. */
export class Unwritable extends Error {}

/** An opaque element of a finite `schema/scalarset` domain. Supports equality (`=`) only; ordering and representation inspection are forbidden so symmetry reduction over scalarset domains is sound by construction. */
export class ScalarsetAtom {
  readonly domain: string;

  readonly index: number;

  readonly size: number;

  constructor(domain: string, index: number, size: number) {
    this.domain = domain;
    this.index = index;
    this.size = size;
  }

  toJSON(): unknown {
    return { "$lion/scalarset": [this.domain, this.index, this.size] };
  }
}

/** Generic binary heap ordered by `before(a, b)` (true when `a` has higher priority than `b`). */
export class BinaryHeap<T> {
  private readonly items: T[] = [];

  private readonly before: (a: T, b: T) => boolean;

  constructor(before: (a: T, b: T) => boolean) {
    this.before = before;
  }

  get size() {
    return this.items.length;
  }

  peek(): T | undefined {
    return this.items[0];
  }

  private siftDown(start: number): void {
    const { items } = this;
    let at = start;
    for (;;) {
      const left = heapLeft(at);
      const right = heapRight(at);
      let next = at;
      if (
        left < items.length &&
        this.before(items[left] as T, items[next] as T)
      ) {
        next = left;
      }
      if (
        right < items.length &&
        this.before(items[right] as T, items[next] as T)
      ) {
        next = right;
      }
      if (next === at) {
        break;
      }
      [items[at], items[next]] = [items[next] as T, items[at] as T];
      at = next;
    }
  }

  push(item: T): void {
    const { items } = this;
    items.push(item);
    let at = items.length - 1;
    while (at > 0) {
      const parent = heapParent(at);
      if (!this.before(items[at] as T, items[parent] as T)) {
        break;
      }
      [items[at], items[parent]] = [items[parent] as T, items[at] as T];
      at = parent;
    }
  }

  replaceTop(item: T): void {
    this.items[0] = item;
    this.siftDown(0);
  }

  pop(): T | undefined {
    const { items } = this;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0 && last !== undefined) {
      items[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  toArray(): T[] {
    return [...this.items];
  }
}

const LOGIC_VARIABLE_PATTERN = /^\?[A-Za-z_][\w-]*$/;

const NAMESPACED_NAME_PATTERN = /^[a-z][a-z0-9-]*\/[A-Za-z][\w-]*[?!]?$/;

const LOGIC_FUNCTIONS = functionFlag();

/** Marks a function that takes logic values as they are and builds logic values from them: relations, aggregates, algorithms, and lambdas. Every other function waits until its arguments are known. */
export const logicFunction = LOGIC_FUNCTIONS.mark;

export const isLogicFunction = LOGIC_FUNCTIONS.has;

const RELATIONS = functionMeta<RelationInfo>();

/** The relation a function builds goals for, when it is a relation's value. */
export const relationOf = RELATIONS.get;

const RECORD_KEYS = functionMeta<readonly string[]>();

const RECORD_MAKERS = new Map<string, LionFunction>();

/** The keys of the record a function makes, when it is a record maker. */
export const recordKeys = RECORD_KEYS.get;

const LIST_MAKERS = functionFlag();

/** Marks a function that makes a list of its arguments, as `array/make` does. A call to one that waits is a list term: its items are its arguments. */
export const listMaker = LIST_MAKERS.mark;

const SCHEMA_BUILDERS = functionMeta<boolean>();

/** Marks a function that builds a schema out of the schemas it is given. `ofPattern` marks one that looks at what its schema is made of, as `schema/open` looks at the keys of a record: a call to it that waits is a pattern only when its argument is one. */
export const schemaBuilder = SCHEMA_BUILDERS.set;

const ARGUMENTS_ONLY = functionFlag();

export const isArgumentsOnly = ARGUMENTS_ONLY.has;

const ALLOWED = functionMeta<readonly unknown[]>();

/** Marks a predicate that accepts only some values, and says which, as `value/boolean?` accepts true and false. As a schema it then stands for each of them, as data does for itself. */
export const allowsOnly = ALLOWED.set;

/** The values a predicate accepts, when it says which. */
export const allowedBy = ALLOWED.get;

const FUNCTION_NAMES = new WeakMap<object, string>();

const LAMBDAS = functionMeta<LambdaInfo>();

export const lambdaInfo = LAMBDAS.get;

const SCHEMAS = functionMeta<SchemaInfo>();

export const registerSchema = SCHEMAS.set;

/** The named schema a function checks values against, when it is one. */
export const schemaOf = SCHEMAS.get;

const BUILT = functionMeta<Built>();

export const buildOf = BUILT.get;

const RENAMED = /#\d+$/;

const DISPLAY: Writer = {
  variable: shownName,
  data: quoted(),
  opaque: (value, callee) => {
    const info = lambdaInfo(value);
    if (info !== undefined) {
      return lambdaForm(info);
    }
    return callee ?? `<${kindOf(value)}>`;
  },
};

/** Lists and records known to be JSON data, so each is looked at once. */
const DATA = new WeakSet<object>();

const KEYED: Writer = {
  data: quoted(() => true),
  opaque: () => {
    throw new Unwritable();
  },
};
