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

const toLogicVar = (name: string): string =>
  name.startsWith("?") ? name : `?${name}`;

const wrapConj = (goals: readonly unknown[]): readonly unknown[] =>
  goals.length === 1 ? [goals[0]] : [["and", ...goals]];

/** Fluent builder for pure-JSON Lion expressions, Datalog rules, Datomic views, and proofs. */
export const l = {
  add: (...args: readonly unknown[]): readonly unknown[] => [
    "number/add",
    ...args,
  ],
  and: (...goals: readonly unknown[]): readonly unknown[] => ["and", ...goals],
  asOf: (txId: number, thunk: unknown): readonly unknown[] => [
    "db/as-of",
    txId,
    thunk,
  ],
  assuming: (...args: readonly unknown[]): readonly unknown[] => [
    "assuming",
    ...args,
  ],
  atom: (relation: string, ...args: readonly unknown[]): readonly unknown[] => [
    relation,
    ...args,
  ],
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
  define: (name: string, value: unknown): readonly unknown[] => [
    "define",
    name,
    value,
  ],
  describe: (relation?: string): readonly unknown[] =>
    relation === undefined ? ["db/describe"] : ["db/describe", relation],
  div: (a: unknown, b: unknown): readonly unknown[] => ["number/divide", a, b],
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
  invariant: (
    goal: unknown,
    options?: Readonly<Record<string, unknown>>
  ): readonly unknown[] =>
    options === undefined ? ["invariant", goal] : ["invariant", goal, options],
  lambda: (params: readonly string[], body: unknown): readonly unknown[] => [
    "lambda",
    params,
    body,
  ],
  let: (
    bindings: readonly (readonly [string, unknown])[],
    body: unknown
  ): readonly unknown[] => ["let", bindings, body],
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
  mul: (...args: readonly unknown[]): readonly unknown[] => [
    "number/multiply",
    ...args,
  ],
  neq: (a: unknown, b: unknown): readonly unknown[] => ["!=", a, b],
  not: (goal: unknown): readonly unknown[] => ["not", goal],
  optimize: (
    direction: "min" | "max",
    objective: unknown,
    goal: unknown
  ): readonly unknown[] => ["proof/optimize", direction, objective, goal],
  or: (...goals: readonly unknown[]): readonly unknown[] => ["or", ...goals],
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
  relation: (
    name: string,
    columns: readonly string[],
    options?: Readonly<Record<string, unknown>>
  ): readonly unknown[] =>
    options === undefined
      ? ["relation", name, columns]
      : ["relation", name, columns, options],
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
  since: (txId: number, thunk: unknown): readonly unknown[] => [
    "db/since",
    txId,
    thunk,
  ],
  sub: (a: unknown, b: unknown): readonly unknown[] => [
    "number/subtract",
    a,
    b,
  ],
  valid: (proof: unknown, claim?: unknown): readonly unknown[] =>
    claim === undefined
      ? ["proof/valid?", proof]
      : ["proof/valid?", proof, claim],
  var: toLogicVar,
  was: (goal: unknown): readonly unknown[] => ["was", goal],
  why: (goal: unknown): readonly unknown[] => ["why", goal],
} as const;
