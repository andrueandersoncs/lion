/**
 * Fluent typed Lion JSON DSL builder (`l.*`) producing canonical JSON S-expressions.
 */

export type LionDslExpr =
  | string
  | number
  | boolean
  | null
  | readonly unknown[]
  | { readonly [key: string]: unknown };

export type StripLogicPrefix<S extends string> = S extends `?${infer Rest}`
  ? Rest
  : S;

export type LogicVar<Name extends string = string> = `?${Name}`;

export type ExtractLogicVars<T> = T extends `?${infer Name}`
  ? Name extends "_"
    ? never
    : Name
  : T extends readonly ["not", ...unknown[]]
    ? never
    : T extends readonly [infer Head, ...infer Tail]
      ? ExtractLogicVars<Head> | ExtractLogicVars<Tail>
      : T extends readonly (infer Elem)[]
        ? ExtractLogicVars<Elem>
        : T extends Readonly<Record<string, unknown>>
          ? ExtractLogicVars<T[keyof T]>
          : never;

export type QueryRow<G> = [ExtractLogicVars<G>] extends [never]
  ? Record<string, unknown>
  : { readonly [K in ExtractLogicVars<G>]: unknown };

export type TupleOfLength<
  Cols extends readonly unknown[],
  Acc extends readonly unknown[] = [],
> = Cols extends readonly [unknown, ...infer Rest]
  ? TupleOfLength<Rest, readonly [...Acc, unknown]>
  : Acc;

export interface TypedRelation<
  Name extends string,
  Cols extends readonly string[],
> {
  readonly columns: Cols;
  readonly decl: readonly unknown[];
  readonly name: Name;
  <const Args extends TupleOfLength<Cols>>(
    ...args: Args
  ): readonly [Name, ...Args];
}

const toLogicVar = <const Name extends string>(
  name: Name
): LogicVar<StripLogicPrefix<Name>> =>
  (name.startsWith("?") ? name : `?${name}`) as LogicVar<
    StripLogicPrefix<Name>
  >;

const wrapConj = (goals: readonly unknown[]): readonly unknown[] =>
  goals.length === 1 ? [goals[0]] : [["and", ...goals]];

/** Fluent builder for pure-JSON Lion expressions, Datalog rules, Datomic views, and proofs. */
export const l = {
  add: (...args: readonly unknown[]): readonly unknown[] => [
    "number/add",
    ...args,
  ],
  allOf: (...schemas: readonly unknown[]): readonly unknown[] => [
    "schema/allOf",
    ...schemas,
  ],
  and: <const Goals extends readonly unknown[]>(
    ...goals: Goals
  ): readonly ["and", ...Goals] => ["and", ...goals],
  anyOf: (...schemas: readonly unknown[]): readonly unknown[] => [
    "schema/anyOf",
    ...schemas,
  ],
  array: (...items: readonly unknown[]): readonly unknown[] => [
    "array/make",
    ...items,
  ],
  asOf: (txId: number, thunk: unknown): readonly unknown[] => [
    "db/as-of",
    txId,
    thunk,
  ],
  assuming: (...args: readonly unknown[]): readonly unknown[] => [
    "assuming",
    ...args,
  ],
  atom: <const Name extends string, const Args extends readonly unknown[]>(
    relation: Name,
    ...args: Args
  ): readonly [Name, ...Args] => [relation, ...args],
  begin: (...forms: readonly unknown[]): readonly unknown[] => [
    "begin",
    ...forms,
  ],
  bounds: (objective: unknown, goal: unknown): readonly unknown[] => [
    "proof/bounds",
    objective,
    goal,
  ],
  call: (fn: string, ...args: readonly unknown[]): readonly unknown[] => [
    fn,
    ...args,
  ],
  concat: (...parts: readonly unknown[]): readonly unknown[] => [
    "string/concat",
    ...parts,
  ],
  cond: (
    ...branches: readonly (readonly [unknown, unknown])[]
  ): readonly unknown[] => ["cond", ...branches],
  count: (expr: unknown): readonly unknown[] => ["aggregate/count", expr],
  define: (
    name: string,
    value: unknown,
    options?: Readonly<Record<string, unknown>>
  ): readonly unknown[] =>
    options === undefined
      ? ["define", name, value]
      : ["define", name, value, options],
  delay: (expr: unknown): readonly unknown[] => ["delay", expr],
  describe: (relation?: string): readonly unknown[] =>
    relation === undefined ? ["db/describe"] : ["db/describe", relation],
  div: (a: unknown, b: unknown): readonly unknown[] => ["number/divide", a, b],
  else: (value: unknown): readonly ["else", unknown] => ["else", value],
  eq: (a: unknown, b: unknown): readonly unknown[] => ["=", a, b],
  exists: (
    vars: readonly string[],
    ...goals: readonly unknown[]
  ): readonly unknown[] => ["exists", vars.map(toLogicVar), ...wrapConj(goals)],
  fact: (...atoms: readonly unknown[]): readonly unknown[] => [
    "fact",
    ...atoms,
  ],
  find: (
    template: unknown,
    ...goals: readonly unknown[]
  ): readonly unknown[] => ["find", template, ...wrapConj(goals)],
  gt: (a: unknown, b: unknown): readonly unknown[] => [
    "number/greaterThan",
    a,
    b,
  ],
  gte: (a: unknown, b: unknown): readonly unknown[] => [
    "number/greaterThanOrEqualTo",
    a,
    b,
  ],
  import: (specifier: string): readonly ["import", string] => [
    "import",
    specifier,
  ],
  in: <const Elem, const List>(
    element: Elem,
    list: List
  ): readonly ["in", Elem, List] => ["in", element, list],
  invariant: (
    goal: unknown,
    options?: Readonly<Record<string, unknown>>
  ): readonly unknown[] =>
    options === undefined ? ["invariant", goal] : ["invariant", goal, options],
  lambda: (
    params: readonly (string | readonly [string, unknown])[] | string,
    body: unknown,
    returns?: unknown
  ): readonly unknown[] =>
    returns === undefined
      ? ["lambda", params, body]
      : ["lambda", params, body, returns],
  let: (
    bindings: readonly (readonly [string, unknown])[],
    body: unknown
  ): readonly unknown[] => [
    ["lambda", bindings.map(([name]) => name), body],
    ...bindings.map(([, value]) => value),
  ],
  liveness: (spec: Readonly<Record<string, unknown>>): readonly unknown[] => [
    "proof/liveness",
    spec,
  ],
  lt: (a: unknown, b: unknown): readonly unknown[] => ["number/lessThan", a, b],
  lte: (a: unknown, b: unknown): readonly unknown[] => [
    "number/lessThanOrEqualTo",
    a,
    b,
  ],
  match: (value: unknown, ...cases: readonly unknown[]): readonly unknown[] => [
    "match",
    value,
    ...cases,
  ],
  max: (expr: unknown): readonly unknown[] => ["aggregate/max", expr],
  min: (expr: unknown): readonly unknown[] => ["aggregate/min", expr],
  mul: (...args: readonly unknown[]): readonly unknown[] => [
    "number/multiply",
    ...args,
  ],
  neq: (a: unknown, b: unknown): readonly unknown[] => ["!=", a, b],
  not: (goal: unknown): readonly ["not", unknown] => ["not", goal],
  open: (shape: Readonly<Record<string, unknown>>): readonly unknown[] => [
    "schema/open",
    shape,
  ],
  optimize: (
    direction: "min" | "max",
    objective: unknown,
    goal: unknown
  ): readonly unknown[] => ["proof/optimize", direction, objective, goal],
  or: <const Goals extends readonly unknown[]>(
    ...goals: Goals
  ): readonly ["or", ...Goals] => ["or", ...goals],
  prove: (goalOrSpec: unknown, options?: unknown): readonly unknown[] =>
    options === undefined
      ? ["proof/prove", goalOrSpec]
      : ["proof/prove", goalOrSpec, options],
  pull: (
    relation: string,
    key: unknown,
    pattern?: unknown
  ): readonly unknown[] =>
    pattern === undefined
      ? ["db/pull", relation, key]
      : ["db/pull", relation, key, pattern],
  query: (
    goal: unknown,
    options?: Readonly<Record<string, unknown>>
  ): readonly unknown[] =>
    options === undefined ? ["query", goal] : ["query", goal, options],
  quote: (value: unknown): readonly unknown[] => ["quote", value],
  rel: <const Name extends string, const Cols extends readonly string[]>(
    name: Name,
    columns: Cols,
    options?: Readonly<Record<string, unknown>>
  ): TypedRelation<Name, Cols> => {
    const decl =
      options === undefined
        ? (["relation", name, columns] as const)
        : (["relation", name, columns, options] as const);
    const builder = <const Args extends TupleOfLength<Cols>>(
      ...args: Args
    ): readonly [Name, ...Args] => [name, ...args];
    return Object.defineProperties(builder, {
      columns: { configurable: true, enumerable: true, value: columns },
      decl: { configurable: true, enumerable: true, value: decl },
      name: { configurable: true, enumerable: true, value: name },
    }) as TypedRelation<Name, Cols>;
  },
  relation: (
    name: string,
    columns: readonly string[],
    options?: Readonly<Record<string, unknown>>
  ): readonly unknown[] =>
    options === undefined
      ? ["relation", name, columns]
      : ["relation", name, columns, options],
  retract: (...atoms: readonly unknown[]): readonly unknown[] => [
    "retract",
    ...atoms,
  ],
  rule: (head: unknown, ...body: readonly unknown[]): readonly unknown[] => [
    "rule",
    head,
    ...body,
  ],
  schema: (name: string, shape: unknown): readonly unknown[] => [
    "schema",
    name,
    shape,
  ],
  sensitivity: (goal: unknown): readonly unknown[] => [
    "proof/sensitivity",
    goal,
  ],
  set: (name: string, value: unknown): readonly unknown[] => [
    "set!",
    name,
    value,
  ],
  since: (txId: number, thunk: unknown): readonly unknown[] => [
    "db/since",
    txId,
    thunk,
  ],
  snapshot: (): readonly ["snapshot"] => ["snapshot"],
  some: (variable: string, goal: unknown): readonly unknown[] => [
    "some",
    toLogicVar(variable),
    goal,
  ],
  sub: (a: unknown, b: unknown): readonly unknown[] => [
    "number/subtract",
    a,
    b,
  ],
  sum: (expr: unknown): readonly unknown[] => ["aggregate/sum", expr],
  valid: (proof: unknown, claim?: unknown): readonly unknown[] =>
    claim === undefined
      ? ["proof/valid?", proof]
      : ["proof/valid?", proof, claim],
  var: toLogicVar,
  was: (goal: unknown): readonly unknown[] => ["was", goal],
  why: (goal: unknown): readonly unknown[] => ["why", goal],
} as const;
