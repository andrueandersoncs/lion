// Generated from specs/lion-meta-eval.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified metacircular Pure Lion Core evaluator written in Lion, proved in Lion, and extracted to TypeScript.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] Integer literals self-evaluate: metaEval(x, {}) = x for all integers x (proved: true, proof/valid?: true)
 * - [prove] Lexical define & shadowing: inner define overrides outer binding for all integers a, b (proved: true, proof/valid?: true)
 * - [prove] Arithmetic soundness: metaEval(['number/add', a, b], {}) = a + b and subtract = a - b for all integers (proved: true, proof/valid?: true)
 * - [prove] Closure beta-reduction soundness: ((lambda (x) (+ x k)) a) = a + k for all integers a, k (proved: true, proof/valid?: true)
 * - [prove] Curried lexical closure capture: (((lambda (x) (lambda (y) (+ x y))) a) b) = a + b for all integers a, b (proved: true, proof/valid?: true)
 * - [prove] quote suppresses evaluation and cond selects the first true branch (proved: true, proof/valid?: true)
 */

import { isPlainObject, sameValue } from "@/logic/terms";

export type MetaEnv = Readonly<Record<string, unknown>>;

/** Evaluates core numeric binary/unary primitives. */
const evalArithOp = (head: string, args: readonly unknown[]): unknown => {
  const a =
    (args as unknown as readonly unknown[]).at(0 as unknown as number) ?? 0;
  const b =
    (args as unknown as readonly unknown[]).at(1 as unknown as number) ?? 0;
  if (head === "number/add") {
    return (args as unknown as readonly unknown[]).reduce<unknown>(
      (acc: unknown, v: unknown) =>
        (acc as unknown as number) + (v as unknown as number),
      0
    );
  }
  if (head === "number/multiply") {
    return (args as unknown as readonly unknown[]).reduce<unknown>(
      (acc: unknown, v: unknown) =>
        (acc as unknown as number) * (v as unknown as number),
      1
    );
  }
  if (head === "number/subtract") {
    return (a as unknown as number) - (b as unknown as number);
  }
  if (head === "number/divide") {
    return (a as unknown as number) / (b as unknown as number);
  }
  if (head === "number/remainder") {
    return (a as unknown as number) % (b as unknown as number);
  }
  if (head === "number/absolute") {
    return Math.abs(a as unknown as number);
  }
  if (head === "number/floor") {
    return Math.floor(a as unknown as number);
  }
  return null;
};

/** Evaluates numeric and value comparison primitives. */
const evalCmpOp = (head: string, args: readonly unknown[]): unknown => {
  const a =
    (args as unknown as readonly unknown[]).at(0 as unknown as number) ?? null;
  const b =
    (args as unknown as readonly unknown[]).at(1 as unknown as number) ?? null;
  if (
    head === "=" ||
    head === "value/equals?" ||
    head === "number/equals?" ||
    head === "string/equals?"
  ) {
    return sameValue(a, b);
  }
  if (head === "number/lessThan") {
    return (a as unknown as number) < (b as unknown as number);
  }
  if (head === "number/lessThanOrEqualTo") {
    return (a as unknown as number) <= (b as unknown as number);
  }
  if (head === "number/greaterThan") {
    return (a as unknown as number) > (b as unknown as number);
  }
  if (head === "number/greaterThanOrEqualTo") {
    return (a as unknown as number) >= (b as unknown as number);
  }
  if (head === "not" || head === "boolean/not") {
    return !a;
  }
  return null;
};

/** Evaluates core array, string, and object primitives. */
const evalDataOp = (head: string, args: readonly unknown[]): unknown => {
  const a =
    (args as unknown as readonly unknown[]).at(0 as unknown as number) ?? null;
  const b =
    (args as unknown as readonly unknown[]).at(1 as unknown as number) ?? null;
  const c =
    (args as unknown as readonly unknown[]).at(2 as unknown as number) ?? null;
  if (head === "array/make") {
    return args;
  }
  if (head === "array/length") {
    return (a as unknown as readonly unknown[]).length;
  }
  if (head === "array/at") {
    return (a as unknown as readonly unknown[]).at(b as unknown as number) ?? c;
  }
  if (head === "string/concat") {
    return (args as unknown as readonly unknown[]).join(
      "" as unknown as string
    );
  }
  if (head === "string/length") {
    return (a as unknown as string).length;
  }
  if (head === "object/get") {
    return Object.hasOwn(
      a as unknown as Record<string, unknown>,
      b as unknown as string
    )
      ? (a as unknown as Record<string, unknown>)[b as unknown as string]
      : c;
  }
  if (head === "object/has?") {
    return Object.hasOwn(
      a as unknown as Record<string, unknown>,
      b as unknown as string
    );
  }
  if (head === "object/keys") {
    return Object.keys(a as unknown as Record<string, unknown>);
  }
  return null;
};

const BUILTIN_GROUP_TABLE: Readonly<Record<string, string>> = {
  "array/at": "data",
  "array/length": "data",
  "array/make": "data",
  "number/absolute": "arith",
  "number/add": "arith",
  "number/divide": "arith",
  "number/floor": "arith",
  "number/multiply": "arith",
  "number/remainder": "arith",
  "number/subtract": "arith",
  "object/get": "data",
  "object/has?": "data",
  "object/keys": "data",
  "string/concat": "data",
  "string/length": "data",
};

/** Maps a builtin operator name to its dispatch group in O(1). */
const builtinGroup = (head: string): string =>
  BUILTIN_GROUP_TABLE[head as unknown as string] ?? "cmp";

/** Dispatches a Pure Lion Core builtin call. */
const evalBuiltin = (head: string, args: readonly unknown[]): unknown => {
  const grp = builtinGroup(head);
  if (grp === "arith") {
    return evalArithOp(head, args);
  }
  if (grp === "data") {
    return evalDataOp(head, args);
  }
  return evalCmpOp(head, args);
};

/** Extends an environment with parameter-argument bindings in a tail-recursive loop. */
const bindParams = (
  __init_env: unknown,
  params: unknown,
  vals: readonly unknown[],
  __init_idx: number
): MetaEnv => {
  let env = __init_env;
  let idx = __init_idx;
  while (true) {
    if (
      (idx as unknown as number) >=
      ((params as unknown as readonly unknown[]).length as unknown as number)
    ) {
      return {
        ...(env as unknown as Record<string, unknown>),
      } as unknown as MetaEnv;
    }
    const __next_env = {
      ...(env as unknown as Record<string, unknown>),
      [((params as unknown as readonly unknown[]).at(
        idx as unknown as number
      ) ?? "") as unknown as string]:
        (vals as unknown as readonly unknown[]).at(idx as unknown as number) ??
        null,
    };
    const __next_idx = (idx as unknown as number) + (1 as unknown as number);
    env = __next_env;
    idx = __next_idx;
  }
};

/** Evaluates a sequence of forms in a `begin` block with lexical `define` bindings. */
const evalBeginForms = (
  forms: readonly unknown[],
  __init_idx: number,
  __init_env: MetaEnv
): unknown => {
  let idx = __init_idx;
  let env = __init_env;
  while (true) {
    if (
      (idx as unknown as number) >=
      ((forms as unknown as readonly unknown[]).length as unknown as number)
    ) {
      return null;
    }
    const form =
      (forms as unknown as readonly unknown[]).at(idx as unknown as number) ??
      null;
    const isLast =
      (idx as unknown as number) + (1 as unknown as number) ===
      (forms as unknown as readonly unknown[]).length;
    if (
      Array.isArray(form) &&
      (form as unknown as readonly unknown[]).length === 3 &&
      ((form as unknown as readonly unknown[]).at(0 as unknown as number) ??
        null) === "define"
    ) {
      const defName =
        (form as unknown as readonly unknown[]).at(1 as unknown as number) ??
        "";
      const defVal = metaEval(
        (form as unknown as readonly unknown[]).at(2 as unknown as number) ??
          null,
        env
      );
      if (isLast) {
        return defVal;
      }
      const __next_idx = (idx as unknown as number) + (1 as unknown as number);
      const __next_env = {
        ...(env as unknown as Record<string, unknown>),
        [defName as unknown as string]: defVal,
      };
      idx = __next_idx;
      env = __next_env;
      continue;
    }
    if (isLast) {
      return metaEval(form, env);
    }
    const __next_idx = (idx as unknown as number) + (1 as unknown as number);
    idx = __next_idx;
  }
};

/** Evaluates `cond` clauses sequentially with short-circuiting. */
const evalCondClauses = (
  clauses: readonly unknown[],
  __init_idx: number,
  env: MetaEnv
): unknown => {
  let idx = __init_idx;
  while (true) {
    if (
      (idx as unknown as number) >=
      ((clauses as unknown as readonly unknown[]).length as unknown as number)
    ) {
      return null;
    }
    const clause =
      (clauses as unknown as readonly unknown[]).at(idx as unknown as number) ??
      null;
    const testExpr =
      (clause as unknown as readonly unknown[]).at(0 as unknown as number) ??
      null;
    const bodyExpr =
      (clause as unknown as readonly unknown[]).at(1 as unknown as number) ??
      null;
    if (testExpr === "else") {
      return metaEval(bodyExpr, env);
    }
    if (metaEval(testExpr, env) === true) {
      return metaEval(bodyExpr, env);
    }
    const __next_idx = (idx as unknown as number) + (1 as unknown as number);
    idx = __next_idx;
  }
};

/** Evaluates `and` / `or` with short-circuit boolean semantics. */
const evalShortCircuit = (
  args: readonly unknown[],
  __init_idx: number,
  env: MetaEnv,
  stopOn: boolean
): boolean => {
  let idx = __init_idx;
  while (true) {
    if (
      (idx as unknown as number) >=
      ((args as unknown as readonly unknown[]).length as unknown as number)
    ) {
      return !stopOn as unknown as boolean;
    }
    const v = metaEval(
      (args as unknown as readonly unknown[]).at(idx as unknown as number) ??
        null,
      env
    );
    if (v === stopOn) {
      return stopOn as unknown as boolean;
    }
    const __next_idx = (idx as unknown as number) + (1 as unknown as number);
    idx = __next_idx;
  }
};

/** Evaluates every field value of a Lion JSON record expression. */
const evalRecord = (rec: Record<string, unknown>, env: MetaEnv): unknown =>
  (
    Object.keys(
      rec as unknown as Record<string, unknown>
    ) as unknown as readonly unknown[]
  ).reduce<unknown>(
    (acc: unknown, k: unknown) => ({
      ...(acc as unknown as Record<string, unknown>),
      [k as unknown as string]: metaEval(
        Object.hasOwn(
          rec as unknown as Record<string, unknown>,
          k as unknown as string
        )
          ? (rec as unknown as Record<string, unknown>)[k as unknown as string]
          : null,
        env
      ),
    }),
    {}
  );

/** Applies either a lexical closure value or a builtin operator to evaluated arguments. */
const applyMeta = (fnVal: unknown, args: readonly unknown[]): unknown => {
  if (
    isPlainObject(fnVal) &&
    (Object.hasOwn(
      fnVal as unknown as Record<string, unknown>,
      "__closure" as unknown as string
    )
      ? (fnVal as unknown as Record<string, unknown>).__closure
      : false) === true
  ) {
    return metaEval(
      Object.hasOwn(
        fnVal as unknown as Record<string, unknown>,
        "body" as unknown as string
      )
        ? (fnVal as unknown as Record<string, unknown>).body
        : null,
      bindParams(
        Object.hasOwn(
          fnVal as unknown as Record<string, unknown>,
          "env" as unknown as string
        )
          ? (fnVal as unknown as Record<string, unknown>).env
          : {},
        Object.hasOwn(
          fnVal as unknown as Record<string, unknown>,
          "params" as unknown as string
        )
          ? (fnVal as unknown as Record<string, unknown>).params
          : [],
        args,
        0
      )
    );
  }
  if (typeof fnVal === "string") {
    return evalBuiltin(fnVal, args);
  }
  return null;
};

/** Evaluates a non-empty Lion array form (special form or function call). */
const evalForm = (form: readonly unknown[], env: MetaEnv): unknown => {
  const head =
    (form as unknown as readonly unknown[]).at(0 as unknown as number) ?? null;
  const rest = (form as unknown as readonly unknown[]).slice(
    1 as unknown as number
  );
  if (head === "quote") {
    return (
      (rest as unknown as readonly unknown[]).at(0 as unknown as number) ?? null
    );
  }
  if (head === "begin") {
    return evalBeginForms(rest, 0, env);
  }
  if (head === "cond") {
    return evalCondClauses(rest, 0, env);
  }
  if (head === "and" || head === "boolean/and") {
    return evalShortCircuit(rest, 0, env, false);
  }
  if (head === "or" || head === "boolean/or") {
    return evalShortCircuit(rest, 0, env, true);
  }
  if (head === "lambda") {
    return {
      __closure: true,
      body:
        (rest as unknown as readonly unknown[]).at(1 as unknown as number) ??
        null,
      env,
      params:
        (rest as unknown as readonly unknown[]).at(0 as unknown as number) ??
        [],
    };
  }
  return applyMeta(
    metaEval(head, env),
    (rest as unknown as readonly unknown[]).map((arg: unknown) =>
      metaEval(arg, env)
    )
  );
};

/** Evaluates a Pure Lion Core expression in lexical environment `env`. */
export const metaEval = (expr: unknown, env: MetaEnv): unknown => {
  if (typeof expr === "string") {
    if (
      Object.hasOwn(
        env as unknown as Record<string, unknown>,
        expr as unknown as string
      )
    ) {
      return Object.hasOwn(
        env as unknown as Record<string, unknown>,
        expr as unknown as string
      )
        ? (env as unknown as Record<string, unknown>)[expr as unknown as string]
        : null;
    }
    return expr;
  }
  if (
    Array.isArray(expr) &&
    ((expr as unknown as readonly unknown[]).length as unknown as number) >
      (0 as unknown as number)
  ) {
    return evalForm(expr, env);
  }
  if (isPlainObject(expr)) {
    return evalRecord(expr, env);
  }
  return expr;
};
