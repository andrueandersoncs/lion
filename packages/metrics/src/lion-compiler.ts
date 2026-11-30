// Generated from specs/lion-compiler.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Self-hosted Pure Lion Core -> TypeScript compiler written in Lion, proved in Lion, and verified via Stage-1 === Stage-2 bootstrap fixed point.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] stripOuterParens removes matching outer parens and preserves split expressions like (a) + (b) (proved: true, proof/valid?: true)
 * - [prove] isValidIdent accepts valid identifiers and rejects empty strings or leading digits (proved: true, proof/valid?: true)
 * - [prove] tableConstName converts camelCase function names to UPPER_SNAKE_TABLE (proved: true, proof/valid?: true)
 * - [prove] compileExpr emits exact bigint literals, nullAsUndefined, not-equality folding, and binary arithmetic soundly (proved: true, proof/valid?: true)
 */

const IDENT_START: string =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$";

const IDENT_CONT: string =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_$";

const UPPER_CHARS: string = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const LOWER_OR_DIGIT: string = "abcdefghijklmnopqrstuvwxyz0123456789";

const DIGIT_CHARS: string = "0123456789";

/** Whether a string is a valid JS/TS identifier (pure Lion, zero regex). */
export const isValidIdent = (text: unknown): boolean =>
  (((text as unknown as string).length as unknown as number) >
    (0 as unknown as number) &&
    (IDENT_START as unknown as string).includes(
      (text as unknown as string).slice(
        0 as unknown as number,
        1 as unknown as number
      ) as unknown as string
    ) &&
    (
      Array.from(text as unknown as string) as unknown as readonly unknown[]
    ).every((ch: unknown) =>
      (IDENT_CONT as unknown as string).includes(ch as unknown as string)
    )) as unknown as boolean;

/** Whether a TypeScript expression string is a simple bigint literal like 0n or -1n. */
const isBigintLiteralStr = (text: unknown): boolean => {
  if (
    !(text as unknown as string).endsWith("n" as unknown as string) ||
    ((text as unknown as string).length as unknown as number) <
      (2 as unknown as number)
  ) {
    return false as unknown as boolean;
  }
  const body = (text as unknown as string).slice(
    0 as unknown as number,
    (((text as unknown as string).length as unknown as number) -
      (1 as unknown as number)) as unknown as number
  );
  const digits = (body as unknown as string).startsWith(
    "-" as unknown as string
  )
    ? (body as unknown as string).slice(1 as unknown as number)
    : body;
  return (((digits as unknown as string).length as unknown as number) >
    (0 as unknown as number) &&
    (
      Array.from(digits as unknown as string) as unknown as readonly unknown[]
    ).every((ch: unknown) =>
      (DIGIT_CHARS as unknown as string).includes(ch as unknown as string)
    )) as unknown as boolean;
};

/** Converts a camelCase function name into UPPER_SNAKE_TABLE. */
export const tableConstName = (fnName: unknown): string => {
  const chList = Array.from(fnName as unknown as string);
  const folded = (chList as unknown as readonly unknown[]).reduce<unknown>(
    (st: unknown, ch: unknown) => {
      const prevCh = Object.hasOwn(
        st as unknown as Record<string, unknown>,
        "prev" as unknown as string
      )
        ? (st as unknown as Record<string, unknown>).prev
        : "";
      const outStr = Object.hasOwn(
        st as unknown as Record<string, unknown>,
        "out" as unknown as string
      )
        ? (st as unknown as Record<string, unknown>).out
        : "";
      const sep =
        ((prevCh as unknown as string).length as unknown as number) >
          (0 as unknown as number) &&
        (LOWER_OR_DIGIT as unknown as string).includes(
          prevCh as unknown as string
        ) &&
        (UPPER_CHARS as unknown as string).includes(ch as unknown as string)
          ? "_"
          : "";
      return {
        out: `${outStr}${sep}${(ch as unknown as string).toUpperCase()}`,
        prev: ch,
      } as unknown as string;
    },
    { out: "", prev: "" }
  );
  return `${Object.hasOwn(folded as unknown as Record<string, unknown>, "out" as unknown as string) ? (folded as unknown as Record<string, unknown>).out : ""}${"_TABLE"}` as unknown as string;
};

const PAREN_DELTA_TABLE: Readonly<Record<string, number>> = {
  "(": 1,
  ")": -1,
};

/** Returns +1 for `(`, -1 for `)`, and 0 for any other character. */
const parenDelta = (ch: unknown): number =>
  PAREN_DELTA_TABLE[ch as unknown as string] ?? 0;

/** Tracks balanced parentheses across an expression to decide if outer parens wrap the whole expression. */
const stripOuterParensLoop = (
  text: unknown,
  __init_idx: unknown,
  __init_depth: unknown
): boolean => {
  let idx = __init_idx;
  let depth = __init_depth;
  while (true) {
    if (
      (idx as unknown as number) >=
      ((((text as unknown as string).length as unknown as number) -
        (1 as unknown as number)) as unknown as number)
    ) {
      return true as unknown as boolean;
    }
    const ch = (text as unknown as string).slice(
      idx as unknown as number,
      ((idx as unknown as number) +
        (1 as unknown as number)) as unknown as number
    );
    const nextDepth =
      (depth as unknown as number) + (parenDelta(ch) as unknown as number);
    if (nextDepth === 0) {
      return false as unknown as boolean;
    }
    const __next_idx = (idx as unknown as number) + (1 as unknown as number);
    const __next_depth = nextDepth;
    idx = __next_idx;
    depth = __next_depth;
  }
};

/** Removes one redundant outer pair of parentheses if they match each other. */
export const stripOuterParens = (text: unknown): string => {
  if (
    !(
      (text as unknown as string).startsWith("(" as unknown as string) &&
      (text as unknown as string).endsWith(")" as unknown as string)
    )
  ) {
    return text as unknown as string;
  }
  if (stripOuterParensLoop(text, 0, 0)) {
    return (text as unknown as string).slice(
      1 as unknown as number,
      (((text as unknown as string).length as unknown as number) -
        (1 as unknown as number)) as unknown as number
    ) as unknown as string;
  }
  return text as unknown as string;
};

const BINARY_OP_OF_TABLE: Readonly<Record<string, string | undefined>> = {
  "=": "===",
  "boolean/equals?": "===",
  "number/add": "+",
  "number/divide": "/",
  "number/equals?": "===",
  "number/greaterThan": ">",
  "number/greaterThanOrEqualTo": ">=",
  "number/lessThan": "<",
  "number/lessThanOrEqualTo": "<=",
  "number/multiply": "*",
  "number/remainder": "%",
  "number/subtract": "-",
  "string/equals?": "===",
  "string/greaterThan": ">",
  "string/greaterThanOrEqualTo": ">=",
  "string/lessThan": "<",
  "string/lessThanOrEqualTo": "<=",
  "value/equals?": "===",
};

/** O(1) lookup table mapping Pure Lion Core binary operators to TS infix operators. */
const binaryOpOf = (head: unknown): string | undefined =>
  BINARY_OP_OF_TABLE[head as unknown as string];

/** Checks whether a symbol name is bound in locals, siblings, or imports. */
const isKnownIdent = (name: unknown, env: unknown): boolean =>
  (Object.hasOwn(
    (Object.hasOwn(
      env as unknown as Record<string, unknown>,
      "locals" as unknown as string
    )
      ? (env as unknown as Record<string, unknown>).locals
      : {}) as unknown as Record<string, unknown>,
    name as unknown as string
  ) ||
    Object.hasOwn(
      (Object.hasOwn(
        env as unknown as Record<string, unknown>,
        "siblings" as unknown as string
      )
        ? (env as unknown as Record<string, unknown>).siblings
        : {}) as unknown as Record<string, unknown>,
      name as unknown as string
    ) ||
    Object.hasOwn(
      (Object.hasOwn(
        env as unknown as Record<string, unknown>,
        "imported" as unknown as string
      )
        ? (env as unknown as Record<string, unknown>).imported
        : {}) as unknown as Record<string, unknown>,
      name as unknown as string
    )) as unknown as boolean;

/** Checks whether a Lion expression denotes a literal string (unquoted non-ident or quoted string). */
const isStringLitExpr = (expr: unknown, env: unknown): boolean => {
  if (typeof expr === "string") {
    return !isKnownIdent(expr, env) as unknown as boolean;
  }
  if (
    Array.isArray(expr) &&
    (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "quote" &&
    typeof (expr as unknown as readonly unknown[]).at(
      1 as unknown as number
    ) === "string"
  ) {
    return true as unknown as boolean;
  }
  return false as unknown as boolean;
};

/** Extracts the string payload from a string literal or quoted string. */
const stringLitVal = (expr: unknown): string =>
  (typeof expr === "string"
    ? expr
    : ((expr as unknown as readonly unknown[]).at(1 as unknown as number) ??
      "")) as unknown as string;

/** Checks whether a Lion expression is a compile-time constant literal. */
const isPureLitVal = (expr: unknown, env: unknown): boolean => {
  if (
    expr === null ||
    typeof expr === "boolean" ||
    (typeof expr === "number" && Number.isFinite(expr))
  ) {
    return true as unknown as boolean;
  }
  if (typeof expr === "string") {
    return !isKnownIdent(expr, env) as unknown as boolean;
  }
  if (
    Array.isArray(expr) &&
    (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "quote"
  ) {
    return true as unknown as boolean;
  }
  return false as unknown as boolean;
};

/** Wraps a TS expression in a type cast when dynamicTypes mode is enabled. */
const asDyn = (ts: unknown, ty: unknown, env: unknown): string =>
  ((Object.hasOwn(
    env as unknown as Record<string, unknown>,
    "dynamicTypes" as unknown as string
  )
    ? (env as unknown as Record<string, unknown>).dynamicTypes
    : false) === true
    ? `${"("}${ts}${" as unknown as "}${ty}${")"}`
    : ts) as unknown as string;

/** Emits a numeric literal in number or bigint mode. */
const compileNumLit = (val: unknown, env: unknown): string =>
  ((Object.hasOwn(
    env as unknown as Record<string, unknown>,
    "numericMode" as unknown as string
  )
    ? (env as unknown as Record<string, unknown>).numericMode
    : "number") === "bigint" && Number.isInteger(val)
    ? `${String(val)}${"n"}`
    : JSON.stringify(val)) as unknown as string;

/** Emits a quoted/primitive literal value in TS. */
const compileLit = (val: unknown, env: unknown): string => {
  if (val === null) {
    if (
      (Object.hasOwn(
        env as unknown as Record<string, unknown>,
        "nullAsUndefined" as unknown as string
      )
        ? (env as unknown as Record<string, unknown>).nullAsUndefined
        : false) === true
    ) {
      return "undefined" as unknown as string;
    }
    return "null" as unknown as string;
  }
  if (typeof val === "number" && Number.isFinite(val)) {
    return compileNumLit(val, env) as unknown as string;
  }
  return JSON.stringify(val) as unknown as string;
};

/** Emits zero-allocation bigint absolute value. */
const compileBigintAbs = (argTs: unknown): string => {
  const clean = stripOuterParens(argTs);
  if (isValidIdent(clean)) {
    return `${"("}${clean}${" < 0n ? -"}${clean}${" : "}${clean}${")"}` as unknown as string;
  }
  return `${"((__v) => (__v < 0n ? -__v : __v))("}${argTs}${")"}` as unknown as string;
};

/** Compiles Pure Lion Core 1-argument stdlib calls into TypeScript. */
const compileUnaryCall = (
  head: unknown,
  a: unknown,
  env: unknown
): string | undefined => {
  if (head === "array/head") {
    return `${"("}${asDyn(a, "readonly unknown[]", env)}${")[0]"}` as unknown as
      | string
      | undefined;
  }
  if (head === "array/length") {
    return `${"("}${asDyn(a, "readonly unknown[]", env)}${").length"}` as unknown as
      | string
      | undefined;
  }
  if (head === "array/reverse") {
    return `${"[...("}${asDyn(a, "readonly unknown[]", env)}${")].reverse()"}` as unknown as
      | string
      | undefined;
  }
  if (head === "array/tail") {
    return `${"("}${asDyn(a, "readonly unknown[]", env)}${").slice(1)"}` as unknown as
      | string
      | undefined;
  }
  if (head === "number/absolute") {
    if (
      (Object.hasOwn(
        env as unknown as Record<string, unknown>,
        "numericMode" as unknown as string
      )
        ? (env as unknown as Record<string, unknown>).numericMode
        : "number") === "bigint"
    ) {
      return compileBigintAbs(a) as unknown as string | undefined;
    }
    return `${"Math.abs("}${asDyn(a, "number", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "number/ceiling") {
    return `${"Math.ceil("}${asDyn(a, "number", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "number/floor") {
    return `${"Math.floor("}${asDyn(a, "number", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "number/fromString") {
    return `${"Number("}${a}${")"}` as unknown as string | undefined;
  }
  if (head === "number/negate") {
    return `${"-("}${asDyn(a, "number", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "number/round") {
    return `${"Math.round("}${asDyn(a, "number", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "number/toString") {
    return `${"String("}${a}${")"}` as unknown as string | undefined;
  }
  return compileUnaryDataCall(head, a, env) as unknown as string | undefined;
};

/** Compiles 1-argument object/string/value-predicate stdlib calls into TypeScript. */
const compileUnaryDataCall = (
  head: unknown,
  a: unknown,
  env: unknown
): string | undefined => {
  if (head === "object/entries") {
    return `${"Object.entries("}${asDyn(a, "Record<string, unknown>", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "object/fromEntries") {
    return `${"Object.fromEntries("}${asDyn(a, "readonly (readonly [string, unknown])[]", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "object/json-parse") {
    return `${"JSON.parse("}${asDyn(a, "string", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "object/json-stringify") {
    return `${"JSON.stringify("}${a}${")"}` as unknown as string | undefined;
  }
  if (head === "object/keys") {
    return `${"Object.keys("}${asDyn(a, "Record<string, unknown>", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "object/values") {
    return `${"Object.values("}${asDyn(a, "Record<string, unknown>", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "string/chars") {
    return `${"Array.from("}${asDyn(a, "string", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "string/length") {
    return `${"("}${asDyn(a, "string", env)}${").length"}` as unknown as
      | string
      | undefined;
  }
  if (head === "string/toLowerCase") {
    return `${"("}${asDyn(a, "string", env)}${").toLowerCase()"}` as unknown as
      | string
      | undefined;
  }
  if (head === "string/toUpperCase") {
    return `${"("}${asDyn(a, "string", env)}${").toUpperCase()"}` as unknown as
      | string
      | undefined;
  }
  if (head === "string/trim") {
    return `${"("}${asDyn(a, "string", env)}${").trim()"}` as unknown as
      | string
      | undefined;
  }
  return compileValuePredCall(head, a) as unknown as string | undefined;
};

/** Compiles 1-argument `value/*?` runtime type predicates. */
const compileValuePredCall = (
  head: unknown,
  a: unknown
): string | undefined => {
  if (head === "value/array?") {
    return `${"Array.isArray("}${a}${")"}` as unknown as string | undefined;
  }
  if (head === "value/boolean?") {
    return `${"(typeof ("}${a}${') === "boolean")'}` as unknown as
      | string
      | undefined;
  }
  if (head === "value/function?") {
    return `${"(typeof ("}${a}${') === "function")'}` as unknown as
      | string
      | undefined;
  }
  if (head === "value/integer?") {
    return `${"Number.isInteger("}${a}${")"}` as unknown as string | undefined;
  }
  if (head === "value/null?") {
    return `${"(("}${a}${") === null)"}` as unknown as string | undefined;
  }
  if (head === "value/number?") {
    return `${"(typeof ("}${a}${') === "number" && Number.isFinite('}${a}${"))"}` as unknown as
      | string
      | undefined;
  }
  if (head === "value/object?") {
    return `${"(typeof ("}${a}${') === "object" && ('}${a}${") !== null && !Array.isArray("}${a}${"))"}` as unknown as
      | string
      | undefined;
  }
  if (head === "value/string?") {
    return `${"(typeof ("}${a}${') === "string")'}` as unknown as
      | string
      | undefined;
  }
  if (head === "value/undefined?") {
    return `${"(("}${a}${") === undefined)"}` as unknown as string | undefined;
  }
  return undefined as unknown as string | undefined;
};

/** Compiles variadic `and` / `or` calls. */
const compileLogical = (op: unknown, args: unknown, env: unknown): string => {
  if ((args as unknown as readonly unknown[]).length === 0) {
    if (op === "&&") {
      return "true" as unknown as string;
    }
    return "false" as unknown as string;
  }
  if ((args as unknown as readonly unknown[]).length === 1) {
    return compileExpr(
      (args as unknown as readonly unknown[]).at(0 as unknown as number),
      env
    ) as unknown as string;
  }
  return `${"("}${((args as unknown as readonly unknown[]).map((a: unknown) => compileExpr(a, env)) as unknown as readonly unknown[]).join(`${" "}${op}${" "}` as unknown as string)}${")"}` as unknown as string;
};

/** Compiles `not` / `boolean/not`, folding `!(a === b)` into `(a !== b)`. */
const compileNot = (args: unknown, env: unknown): string => {
  const inner = (args as unknown as readonly unknown[]).at(
    0 as unknown as number
  );
  if (
    Array.isArray(inner) &&
    (inner as unknown as readonly unknown[]).length === 3 &&
    ((inner as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "=" ||
      (inner as unknown as readonly unknown[]).at(0 as unknown as number) ===
        "value/equals?" ||
      (inner as unknown as readonly unknown[]).at(0 as unknown as number) ===
        "number/equals?" ||
      (inner as unknown as readonly unknown[]).at(0 as unknown as number) ===
        "string/equals?" ||
      (inner as unknown as readonly unknown[]).at(0 as unknown as number) ===
        "boolean/equals?")
  ) {
    return `${"("}${compileExpr((inner as unknown as readonly unknown[]).at(1 as unknown as number), env)}${" !== "}${compileExpr((inner as unknown as readonly unknown[]).at(2 as unknown as number), env)}${")"}` as unknown as string;
  }
  return `${"!("}${compileExpr(inner, env)}${")"}` as unknown as string;
};

/** Compiles a `cond` expression into chained ternary expressions. */
const compileCondExpr = (clauses: unknown, env: unknown): string => {
  if ((clauses as unknown as readonly unknown[]).length === 0) {
    return "undefined" as unknown as string;
  }
  const first = (clauses as unknown as readonly unknown[]).at(
    0 as unknown as number
  );
  const rest = (clauses as unknown as readonly unknown[]).slice(
    1 as unknown as number
  );
  if (
    (first as unknown as readonly unknown[]).at(0 as unknown as number) ===
    "else"
  ) {
    return compileExpr(
      (first as unknown as readonly unknown[]).at(1 as unknown as number),
      env
    ) as unknown as string;
  }
  return `${"("}${stripOuterParens(compileExpr((first as unknown as readonly unknown[]).at(0 as unknown as number), env))}${" ? "}${compileExpr((first as unknown as readonly unknown[]).at(1 as unknown as number), env)}${" : "}${(rest as unknown as readonly unknown[]).length === 0 ? "undefined" : compileCondExpr(rest, env)}${")"}` as unknown as string;
};

/** Compiles variadic `number/add` and `number/multiply`. */
const compileVariadicArith = (
  op: unknown,
  identity: unknown,
  args: unknown,
  env: unknown
): string => {
  if ((args as unknown as readonly unknown[]).length === 0) {
    return identity as unknown as string;
  }
  if ((args as unknown as readonly unknown[]).length === 1) {
    return asDyn(
      compileExpr(
        (args as unknown as readonly unknown[]).at(0 as unknown as number),
        env
      ),
      "number",
      env
    ) as unknown as string;
  }
  return `${"("}${((args as unknown as readonly unknown[]).map((a: unknown) => asDyn(compileExpr(a, env), "number", env)) as unknown as readonly unknown[]).join(`${" "}${op}${" "}` as unknown as string)}${")"}` as unknown as string;
};

/** Compiles 2-arg and 3-arg `object/get` with property-access optimization. */
const compileObjectGet = (args: unknown, env: unknown): string => {
  const obj = asDyn(
    compileExpr(
      (args as unknown as readonly unknown[]).at(0 as unknown as number),
      env
    ),
    "Record<string, unknown>",
    env
  );
  const key = (args as unknown as readonly unknown[]).at(
    1 as unknown as number
  );
  const keyTs = asDyn(compileExpr(key, env), "string", env);
  const access =
    isStringLitExpr(key, env) && isValidIdent(stringLitVal(key))
      ? `${"("}${obj}${")."}${stringLitVal(key)}`
      : `${"("}${obj}${")["}${keyTs}${"]"}`;
  if (
    ((args as unknown as readonly unknown[]).length as unknown as number) >=
    (3 as unknown as number)
  ) {
    return `${"(Object.hasOwn("}${obj}${", "}${keyTs}${") ? "}${access}${" : "}${compileExpr((args as unknown as readonly unknown[]).at(2 as unknown as number), env)}${")"}` as unknown as string;
  }
  return access as unknown as string;
};

/** Whether any `cond` branch contains a nested `begin` or `cond`. */
const hasNestedControl = (clauses: unknown): boolean =>
  (clauses as unknown as readonly unknown[]).some(
    (c: unknown) =>
      Array.isArray(c) &&
      Array.isArray(
        (c as unknown as readonly unknown[]).at(1 as unknown as number)
      ) &&
      ((
        (c as unknown as readonly unknown[]).at(
          1 as unknown as number
        ) as unknown as readonly unknown[]
      ).at(0 as unknown as number) === "begin" ||
        (
          (c as unknown as readonly unknown[]).at(
            1 as unknown as number
          ) as unknown as readonly unknown[]
        ).at(0 as unknown as number) === "cond")
  ) as unknown as boolean;

/** Compiles a Pure Lion Core `lambda` into a TS arrow function. */
const compileLambda = (args: unknown, env: unknown): string => {
  const params =
    (args as unknown as readonly unknown[]).at(0 as unknown as number) ?? [];
  const nextLocals = (params as unknown as readonly unknown[]).reduce<unknown>(
    (acc: unknown, p: unknown) => ({
      ...(acc as unknown as Record<string, unknown>),
      [p as unknown as string]: true,
    }),
    Object.hasOwn(
      env as unknown as Record<string, unknown>,
      "locals" as unknown as string
    )
      ? (env as unknown as Record<string, unknown>).locals
      : {}
  );
  const nextEnv = {
    ...(env as unknown as Record<string, unknown>),
    ["locals" as unknown as string]: nextLocals,
  };
  const body = (args as unknown as readonly unknown[]).at(
    1 as unknown as number
  );
  const paramList =
    (Object.hasOwn(
      env as unknown as Record<string, unknown>,
      "dynamicTypes" as unknown as string
    )
      ? (env as unknown as Record<string, unknown>).dynamicTypes
      : false) === true
      ? (
          (params as unknown as readonly unknown[]).map(
            (p: unknown) => `${p}${": unknown"}`
          ) as unknown as readonly unknown[]
        ).join(", " as unknown as string)
      : (params as unknown as readonly unknown[]).join(
          ", " as unknown as string
        );
  if (
    Array.isArray(body) &&
    (body as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "begin" &&
    ((body as unknown as readonly unknown[]).length as unknown as number) >=
      (2 as unknown as number)
  ) {
    return `${"(("}${paramList}${") => {\n"}${emitBlockBody((body as unknown as readonly unknown[]).slice(1 as unknown as number), nextEnv, "  ", null)}${"\n})"}` as unknown as string;
  }
  if (
    Array.isArray(body) &&
    (body as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "cond" &&
    (((body as unknown as readonly unknown[]).length as unknown as number) >=
      (4 as unknown as number) ||
      hasNestedControl(
        (body as unknown as readonly unknown[]).slice(1 as unknown as number)
      ))
  ) {
    return `${"(("}${paramList}${") => {\n"}${emitCondStatements((body as unknown as readonly unknown[]).slice(1 as unknown as number), nextEnv, "  ", null)}${"\n})"}` as unknown as string;
  }
  const bodyTs = stripOuterParens(compileExpr(body, nextEnv));
  const safeBody = (bodyTs as unknown as string).startsWith(
    "{" as unknown as string
  )
    ? `${"("}${bodyTs}${")"}`
    : bodyTs;
  return `${"(("}${paramList}${") => "}${safeBody}${")"}` as unknown as string;
};

/** Compiles multi-argument `array/*` stdlib calls. */
const compileArraySpecial = (
  head: unknown,
  args: unknown,
  env: unknown
): string | undefined => {
  if (head === "array/make") {
    return `${"["}${((args as unknown as readonly unknown[]).map((a: unknown) => compileExpr(a, env)) as unknown as readonly unknown[]).join(", " as unknown as string)}${"]"}` as unknown as
      | string
      | undefined;
  }
  if (head === "array/at") {
    const arr = asDyn(
      compileExpr(
        (args as unknown as readonly unknown[]).at(0 as unknown as number),
        env
      ),
      "readonly unknown[]",
      env
    );
    const idx = asDyn(
      compileExpr(
        (args as unknown as readonly unknown[]).at(1 as unknown as number),
        env
      ),
      "number",
      env
    );
    if (
      ((args as unknown as readonly unknown[]).length as unknown as number) >=
      (3 as unknown as number)
    ) {
      return `${"(("}${arr}${").at("}${idx}${") ?? "}${compileExpr((args as unknown as readonly unknown[]).at(2 as unknown as number), env)}${")"}` as unknown as
        | string
        | undefined;
    }
    return `${"("}${arr}${").at("}${idx}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "array/concat") {
    if ((args as unknown as readonly unknown[]).length === 0) {
      return "[]" as unknown as string | undefined;
    }
    return `${"["}${((args as unknown as readonly unknown[]).map((a: unknown) => `${"...("}${asDyn(compileExpr(a, env), "readonly unknown[]", env)}${")"}`) as unknown as readonly unknown[]).join(", " as unknown as string)}${"]"}` as unknown as
      | string
      | undefined;
  }
  if (head === "array/slice") {
    const arr = asDyn(
      compileExpr(
        (args as unknown as readonly unknown[]).at(0 as unknown as number),
        env
      ),
      "readonly unknown[]",
      env
    );
    const s0 = asDyn(
      compileExpr(
        (args as unknown as readonly unknown[]).at(1 as unknown as number),
        env
      ),
      "number",
      env
    );
    if (
      ((args as unknown as readonly unknown[]).length as unknown as number) >=
      (3 as unknown as number)
    ) {
      return `${"("}${arr}${").slice("}${s0}${", "}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(2 as unknown as number), env), "number", env)}${")"}` as unknown as
        | string
        | undefined;
    }
    return `${"("}${arr}${").slice("}${s0}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "array/reduce") {
    return `${"("}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(0 as unknown as number), env), "readonly unknown[]", env)}${").reduce"}${(Object.hasOwn(env as unknown as Record<string, unknown>, "dynamicTypes" as unknown as string) ? (env as unknown as Record<string, unknown>).dynamicTypes : false) === true ? "<unknown>" : ""}${"("}${compileExpr((args as unknown as readonly unknown[]).at(2 as unknown as number), env)}${", "}${compileExpr((args as unknown as readonly unknown[]).at(1 as unknown as number), env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "array/sort") {
    const listTs = asDyn(
      compileExpr(
        (args as unknown as readonly unknown[]).at(0 as unknown as number),
        env
      ),
      "readonly unknown[]",
      env
    );
    if (
      ((args as unknown as readonly unknown[]).length as unknown as number) <
      (2 as unknown as number)
    ) {
      return `${"[...("}${listTs}${")].sort()"}` as unknown as
        | string
        | undefined;
    }
    return `${"[...("}${listTs}${")].sort((__a, __b) => { const __before = "}${compileExpr((args as unknown as readonly unknown[]).at(1 as unknown as number), env)}${"; if (__before(__a, __b)) { return -1; } return __before(__b, __a) ? 1 : 0; })"}` as unknown as
      | string
      | undefined;
  }
  return compileArrayMethod(head, args, env) as unknown as string | undefined;
};

const ARRAY_METHOD_NAME_TABLE: Readonly<Record<string, string>> = {
  "array/every?": "every",
  "array/filter": "filter",
  "array/find": "find",
  "array/flat-map": "flatMap",
  "array/includes?": "includes",
  "array/indexOf": "indexOf",
  "array/map": "map",
  "array/some?": "some",
};

/** Maps an array stdlib operator name to its JS Array method name in O(1). */
const arrayMethodName = (head: unknown): string =>
  ARRAY_METHOD_NAME_TABLE[head as unknown as string] ?? "";

/** Compiles 2-arg array method calls. */
const compileArrayMethod = (
  head: unknown,
  args: unknown,
  env: unknown
): string | undefined => {
  const method = arrayMethodName(head);
  if (method === "") {
    return undefined as unknown as string | undefined;
  }
  const base = `${"("}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(0 as unknown as number), env), "readonly unknown[]", env)}${")."}${method}${"("}${compileExpr((args as unknown as readonly unknown[]).at(1 as unknown as number), env)}${")"}`;
  if (
    method === "find" &&
    ((args as unknown as readonly unknown[]).length as unknown as number) >=
      (3 as unknown as number)
  ) {
    return `${"("}${base}${" ?? "}${compileExpr((args as unknown as readonly unknown[]).at(2 as unknown as number), env)}${")"}` as unknown as
      | string
      | undefined;
  }
  return base as unknown as string | undefined;
};

/** Compiles multi-argument `string/*` stdlib calls. */
const compileStringSpecial = (
  head: unknown,
  args: unknown,
  env: unknown
): string | undefined => {
  if (head === "string/concat") {
    return `${"`"}${((args as unknown as readonly unknown[]).map((a: unknown) => `${"${"}${compileExpr(a, env)}${"}"}`) as unknown as readonly unknown[]).join("" as unknown as string)}${"`"}` as unknown as
      | string
      | undefined;
  }
  if (head === "string/join") {
    return `${"("}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(0 as unknown as number), env), "readonly unknown[]", env)}${").join("}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(1 as unknown as number), env), "string", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "string/replaceAll") {
    return `${"("}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(0 as unknown as number), env), "string", env)}${").replaceAll("}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(1 as unknown as number), env), "string", env)}${", "}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(2 as unknown as number), env), "string", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "string/slice") {
    const s = asDyn(
      compileExpr(
        (args as unknown as readonly unknown[]).at(0 as unknown as number),
        env
      ),
      "string",
      env
    );
    const a0 = asDyn(
      compileExpr(
        (args as unknown as readonly unknown[]).at(1 as unknown as number),
        env
      ),
      "number",
      env
    );
    if (
      ((args as unknown as readonly unknown[]).length as unknown as number) >=
      (3 as unknown as number)
    ) {
      return `${"("}${s}${").slice("}${a0}${", "}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(2 as unknown as number), env), "number", env)}${")"}` as unknown as
        | string
        | undefined;
    }
    return `${"("}${s}${").slice("}${a0}${")"}` as unknown as
      | string
      | undefined;
  }
  if (
    head === "string/endsWith" ||
    head === "string/includes" ||
    head === "string/indexOf" ||
    head === "string/split" ||
    head === "string/startsWith"
  ) {
    return `${"("}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(0 as unknown as number), env), "string", env)}${")."}${(head as unknown as string).slice(7 as unknown as number)}${"("}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(1 as unknown as number), env), "string", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  return undefined as unknown as string | undefined;
};

/** Compiles multi-argument `object/*` stdlib calls. */
const compileObjectSpecial = (
  head: unknown,
  args: unknown,
  env: unknown
): string | undefined => {
  if (head === "object/get") {
    return compileObjectGet(args, env) as unknown as string | undefined;
  }
  if (head === "object/has?") {
    return `${"Object.hasOwn("}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(0 as unknown as number), env), "Record<string, unknown>", env)}${", "}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(1 as unknown as number), env), "string", env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "object/merge") {
    return `${"{ "}${((args as unknown as readonly unknown[]).map((a: unknown) => `${"...("}${asDyn(compileExpr(a, env), "Record<string, unknown>", env)}${")"}`) as unknown as readonly unknown[]).join(", " as unknown as string)}${" }"}` as unknown as
      | string
      | undefined;
  }
  if (head === "object/remove") {
    return `${"Object.fromEntries(Object.entries("}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(0 as unknown as number), env), "Record<string, unknown>", env)}${").filter(([__k]) => __k !== "}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(1 as unknown as number), env), "string", env)}${"))"}` as unknown as
      | string
      | undefined;
  }
  if (head === "object/set") {
    return `${"{ ...("}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(0 as unknown as number), env), "Record<string, unknown>", env)}${"), ["}${asDyn(compileExpr((args as unknown as readonly unknown[]).at(1 as unknown as number), env), "string", env)}${"]: "}${compileExpr((args as unknown as readonly unknown[]).at(2 as unknown as number), env)}${" }"}` as unknown as
      | string
      | undefined;
  }
  return undefined as unknown as string | undefined;
};

/** Compiles variadic number/add, number/multiply, and number/power. */
const compileMathSpecial = (
  head: unknown,
  args: unknown,
  env: unknown
): string | undefined => {
  const isBig =
    (Object.hasOwn(
      env as unknown as Record<string, unknown>,
      "numericMode" as unknown as string
    )
      ? (env as unknown as Record<string, unknown>).numericMode
      : "number") === "bigint";
  if (head === "number/add") {
    return compileVariadicArith(
      "+",
      isBig ? "0n" : "0",
      args,
      env
    ) as unknown as string | undefined;
  }
  if (head === "number/multiply") {
    return compileVariadicArith(
      "*",
      isBig ? "1n" : "1",
      args,
      env
    ) as unknown as string | undefined;
  }
  if (head === "number/power") {
    return `${"("}${compileExpr((args as unknown as readonly unknown[]).at(0 as unknown as number), env)}${" ** "}${compileExpr((args as unknown as readonly unknown[]).at(1 as unknown as number), env)}${")"}` as unknown as
      | string
      | undefined;
  }
  return undefined as unknown as string | undefined;
};

/** Compiles an expression-position `begin` form. */
const compileBeginExpr = (args: unknown, env: unknown): string => {
  if ((args as unknown as readonly unknown[]).length === 0) {
    return "undefined" as unknown as string;
  }
  if ((args as unknown as readonly unknown[]).length === 1) {
    return compileExpr(
      (args as unknown as readonly unknown[]).at(0 as unknown as number),
      env
    ) as unknown as string;
  }
  return `${"(() => {\n"}${emitBlockBody(args, env, "  ", null)}${"\n})()"}` as unknown as string;
};

/** Compiles core language special forms and variadic math calls. */
const compileCoreSpecial = (
  head: unknown,
  args: unknown,
  env: unknown
): string | undefined => {
  if (head === "and" || head === "boolean/and") {
    return compileLogical("&&", args, env) as unknown as string | undefined;
  }
  if (head === "or" || head === "boolean/or") {
    return compileLogical("||", args, env) as unknown as string | undefined;
  }
  if (head === "not" || head === "boolean/not") {
    return compileNot(args, env) as unknown as string | undefined;
  }
  if (head === "boolean/xor") {
    return `${"("}${compileExpr((args as unknown as readonly unknown[]).at(0 as unknown as number), env)}${" !== "}${compileExpr((args as unknown as readonly unknown[]).at(1 as unknown as number), env)}${")"}` as unknown as
      | string
      | undefined;
  }
  if (head === "cond") {
    return compileCondExpr(args, env) as unknown as string | undefined;
  }
  if (head === "lambda") {
    return compileLambda(args, env) as unknown as string | undefined;
  }
  if (head === "quote") {
    return compileLit(
      (args as unknown as readonly unknown[]).at(0 as unknown as number),
      env
    ) as unknown as string | undefined;
  }
  if (head === "begin") {
    return compileBeginExpr(args, env) as unknown as string | undefined;
  }
  return compileMathSpecial(head, args, env) as unknown as string | undefined;
};

/** Compiles any Pure Lion Core call form into TypeScript. */
const compileCall = (head: unknown, args: unknown, env: unknown): string => {
  const coreRes = compileCoreSpecial(head, args, env);
  if (coreRes !== undefined) {
    return coreRes as unknown as string;
  }
  const arrRes = compileArraySpecial(head, args, env);
  if (arrRes !== undefined) {
    return arrRes as unknown as string;
  }
  const strRes = compileStringSpecial(head, args, env);
  if (strRes !== undefined) {
    return strRes as unknown as string;
  }
  const objRes = compileObjectSpecial(head, args, env);
  if (objRes !== undefined) {
    return objRes as unknown as string;
  }
  return compileFallbackCall(head, args, env) as unknown as string;
};

/** Casts a binary operator operand for dynamicTypes based on operator namespace. */
const castBinOperand = (head: unknown, raw: unknown, env: unknown): string => {
  if ((head as unknown as string).startsWith("number/" as unknown as string)) {
    return asDyn(raw, "number", env) as unknown as string;
  }
  if ((head as unknown as string).startsWith("string/" as unknown as string)) {
    return asDyn(raw, "string", env) as unknown as string;
  }
  return raw as unknown as string;
};

/** Emits a direct function call head(arg0, arg1, ...). */
const emitDirectCall = (head: unknown, args: unknown, env: unknown): string =>
  `${head}${"("}${((args as unknown as readonly unknown[]).map((a: unknown) => compileExpr(a, env)) as unknown as readonly unknown[]).join(", " as unknown as string)}${")"}` as unknown as string;

/** Compiles unary, binary, or direct sibling/local/imported function calls. */
const compileFallbackCall = (
  head: unknown,
  args: unknown,
  env: unknown
): string => {
  if ((args as unknown as readonly unknown[]).length === 1) {
    const argTs = compileExpr(
      (args as unknown as readonly unknown[]).at(0 as unknown as number),
      env
    );
    const uRes = compileUnaryCall(head, argTs, env);
    if (uRes !== undefined) {
      return uRes as unknown as string;
    }
    return `${head}${"("}${argTs}${")"}` as unknown as string;
  }
  if ((args as unknown as readonly unknown[]).length === 2) {
    const binOp = binaryOpOf(head);
    if (binOp !== undefined) {
      const lhs = castBinOperand(
        head,
        compileExpr(
          (args as unknown as readonly unknown[]).at(0 as unknown as number),
          env
        ),
        env
      );
      const rhs = castBinOperand(
        head,
        compileExpr(
          (args as unknown as readonly unknown[]).at(1 as unknown as number),
          env
        ),
        env
      );
      return `${"("}${lhs}${" "}${binOp}${" "}${rhs}${")"}` as unknown as string;
    }
    return emitDirectCall(head, args, env) as unknown as string;
  }
  return emitDirectCall(head, args, env) as unknown as string;
};

/** Compiles any Pure Lion Core expression into a TypeScript expression string. */
export const compileExpr = (expr: unknown, env: unknown): string => {
  if (expr === null) {
    return compileLit(null, env) as unknown as string;
  }
  if (typeof expr === "boolean") {
    return JSON.stringify(expr) as unknown as string;
  }
  if (typeof expr === "number" && Number.isFinite(expr)) {
    return compileNumLit(expr, env) as unknown as string;
  }
  if (typeof expr === "string") {
    if (isKnownIdent(expr, env)) {
      return expr as unknown as string;
    }
    return JSON.stringify(expr) as unknown as string;
  }
  if (Array.isArray(expr)) {
    return compileCall(
      (expr as unknown as readonly unknown[]).at(0 as unknown as number) ?? "",
      (expr as unknown as readonly unknown[]).slice(1 as unknown as number),
      env
    ) as unknown as string;
  }
  if (typeof expr === "object" && expr !== null && !Array.isArray(expr)) {
    return `${"{ "}${(
      (
        Object.entries(
          expr as unknown as Record<string, unknown>
        ) as unknown as readonly unknown[]
      ).map((entry: unknown) => {
        const k =
          (entry as unknown as readonly unknown[]).at(0 as unknown as number) ??
          "";
        const valTs = compileExpr(
          (entry as unknown as readonly unknown[]).at(1 as unknown as number),
          env
        );
        if (isValidIdent(k) && valTs === k) {
          return k as unknown as string;
        }
        return `${JSON.stringify(k)}${": "}${valTs}` as unknown as string;
      }) as unknown as readonly unknown[]
    ).join(", " as unknown as string)}${" }"}` as unknown as string;
  }
  return "undefined" as unknown as string;
};

/** Coerces bigint returns to JS number or narrows dynamicTypes return types. */
const coerceReturnExpr = (exprTs: unknown, env: unknown): string => {
  if (
    (Object.hasOwn(
      env as unknown as Record<string, unknown>,
      "returnAsNumber" as unknown as string
    )
      ? (env as unknown as Record<string, unknown>).returnAsNumber
      : false) === true
  ) {
    if (isBigintLiteralStr(exprTs)) {
      return (exprTs as unknown as string).slice(
        0 as unknown as number,
        (((exprTs as unknown as string).length as unknown as number) -
          (1 as unknown as number)) as unknown as number
      ) as unknown as string;
    }
    return `${"Number("}${exprTs}${")"}` as unknown as string;
  }
  if (
    (Object.hasOwn(
      env as unknown as Record<string, unknown>,
      "dynamicTypes" as unknown as string
    )
      ? (env as unknown as Record<string, unknown>).dynamicTypes
      : false) === true &&
    Object.hasOwn(
      env as unknown as Record<string, unknown>,
      "returnType" as unknown as string
    ) &&
    (Object.hasOwn(
      env as unknown as Record<string, unknown>,
      "returnType" as unknown as string
    )
      ? (env as unknown as Record<string, unknown>).returnType
      : "unknown") !== "unknown" &&
    !(
      (Object.hasOwn(
        env as unknown as Record<string, unknown>,
        "returnType" as unknown as string
      )
        ? (env as unknown as Record<string, unknown>).returnType
        : "unknown") as unknown as string
    ).includes(" is " as unknown as string)
  ) {
    return `${"(("}${exprTs}${") as unknown as "}${Object.hasOwn(env as unknown as Record<string, unknown>, "returnType" as unknown as string) ? (env as unknown as Record<string, unknown>).returnType : "unknown"}${")"}` as unknown as string;
  }
  return exprTs as unknown as string;
};

/** Emits the variable updates and `continue;` for a self-tail-recursive call. */
const emitTailStep = (
  callExpr: unknown,
  env: unknown,
  indent: unknown,
  params: unknown
): string => {
  const pairs = (
    (
      Object.entries(
        params as unknown as Record<string, unknown>
      ) as unknown as readonly unknown[]
    ).map((entry: unknown) => ({
      exprTs: stripOuterParens(
        compileExpr(
          (callExpr as unknown as readonly unknown[]).at(
            ((Number(
              (entry as unknown as readonly unknown[]).at(
                0 as unknown as number
              ) ?? "0"
            ) as unknown as number) +
              (1 as unknown as number)) as unknown as number
          ),
          env
        )
      ),
      param:
        (entry as unknown as readonly unknown[]).at(1 as unknown as number) ??
        "",
    })) as unknown as readonly unknown[]
  ).filter(
    (p: unknown) =>
      (Object.hasOwn(
        p as unknown as Record<string, unknown>,
        "exprTs" as unknown as string
      )
        ? (p as unknown as Record<string, unknown>).exprTs
        : "") !==
      (Object.hasOwn(
        p as unknown as Record<string, unknown>,
        "param" as unknown as string
      )
        ? (p as unknown as Record<string, unknown>).param
        : "")
  );
  const tmps = (pairs as unknown as readonly unknown[]).map(
    (p: unknown) =>
      `${indent}${"const __next_"}${Object.hasOwn(p as unknown as Record<string, unknown>, "param" as unknown as string) ? (p as unknown as Record<string, unknown>).param : ""}${" = "}${Object.hasOwn(p as unknown as Record<string, unknown>, "exprTs" as unknown as string) ? (p as unknown as Record<string, unknown>).exprTs : ""}${";"}`
  );
  const assigns = (pairs as unknown as readonly unknown[]).map(
    (p: unknown) =>
      `${indent}${Object.hasOwn(p as unknown as Record<string, unknown>, "param" as unknown as string) ? (p as unknown as Record<string, unknown>).param : ""}${" = __next_"}${Object.hasOwn(p as unknown as Record<string, unknown>, "param" as unknown as string) ? (p as unknown as Record<string, unknown>).param : ""}${";"}`
  );
  return (
    [
      ...(tmps as unknown as readonly unknown[]),
      ...(assigns as unknown as readonly unknown[]),
      ...([`${indent}${"continue;"}`] as unknown as readonly unknown[]),
    ] as unknown as readonly unknown[]
  ).join("\n" as unknown as string) as unknown as string;
};

/** Emits a statement-position return (or tail-call loop step). */
const emitStatementReturn = (
  expr: unknown,
  env: unknown,
  indent: unknown,
  tailTarget: unknown
): string => {
  if (
    Array.isArray(expr) &&
    (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "begin" &&
    ((expr as unknown as readonly unknown[]).length as unknown as number) >=
      (2 as unknown as number)
  ) {
    return emitBlockBody(
      (expr as unknown as readonly unknown[]).slice(1 as unknown as number),
      env,
      indent,
      tailTarget
    ) as unknown as string;
  }
  if (
    Array.isArray(expr) &&
    (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "cond" &&
    ((expr as unknown as readonly unknown[]).length as unknown as number) >=
      (3 as unknown as number)
  ) {
    return emitCondStatements(
      (expr as unknown as readonly unknown[]).slice(1 as unknown as number),
      env,
      indent,
      tailTarget
    ) as unknown as string;
  }
  if (
    typeof tailTarget === "object" &&
    tailTarget !== null &&
    !Array.isArray(tailTarget) &&
    Array.isArray(expr) &&
    (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
      (Object.hasOwn(
        tailTarget as unknown as Record<string, unknown>,
        "name" as unknown as string
      )
        ? (tailTarget as unknown as Record<string, unknown>).name
        : "") &&
    ((expr as unknown as readonly unknown[]).length as unknown as number) -
      (1 as unknown as number) ===
      (
        (Object.hasOwn(
          tailTarget as unknown as Record<string, unknown>,
          "params" as unknown as string
        )
          ? (tailTarget as unknown as Record<string, unknown>).params
          : []) as unknown as readonly unknown[]
      ).length
  ) {
    return emitTailStep(
      expr,
      env,
      indent,
      Object.hasOwn(
        tailTarget as unknown as Record<string, unknown>,
        "params" as unknown as string
      )
        ? (tailTarget as unknown as Record<string, unknown>).params
        : []
    ) as unknown as string;
  }
  return `${indent}${"return "}${coerceReturnExpr(stripOuterParens(compileExpr(expr, env)), env)}${";"}` as unknown as string;
};

/** Emits a sequence of `if (...) { return ...; }` statements for a `cond` form. */
const emitCondStatements = (
  clauses: unknown,
  env: unknown,
  indent: unknown,
  tailTarget: unknown
): string =>
  (
    (clauses as unknown as readonly unknown[]).map((clause: unknown) =>
      (clause as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "else"
        ? emitStatementReturn(
            (clause as unknown as readonly unknown[]).at(
              1 as unknown as number
            ),
            env,
            indent,
            tailTarget
          )
        : `${indent}${"if ("}${stripOuterParens(compileExpr((clause as unknown as readonly unknown[]).at(0 as unknown as number), env))}${") {\n"}${emitStatementReturn((clause as unknown as readonly unknown[]).at(1 as unknown as number), env, `${indent}${"  "}`, tailTarget)}${"\n"}${indent}${"}"}`
    ) as unknown as readonly unknown[]
  ).join("\n" as unknown as string) as unknown as string;

/** Emits a `begin` sequence of local `const` definitions followed by a return statement. */
const emitBlockBody = (
  forms: unknown,
  initEnv: unknown,
  indent: unknown,
  tailTarget: unknown
): string => {
  const initForms = (forms as unknown as readonly unknown[]).slice(
    0 as unknown as number,
    (((forms as unknown as readonly unknown[]).length as unknown as number) -
      (1 as unknown as number)) as unknown as number
  );
  const lastForm = (forms as unknown as readonly unknown[]).at(
    -1 as unknown as number
  );
  const folded = (initForms as unknown as readonly unknown[]).reduce<unknown>(
    (st: unknown, form: unknown) => {
      const cEnv = Object.hasOwn(
        st as unknown as Record<string, unknown>,
        "curEnv" as unknown as string
      )
        ? (st as unknown as Record<string, unknown>).curEnv
        : initEnv;
      const varName =
        (form as unknown as readonly unknown[]).at(1 as unknown as number) ??
        "";
      const line = `${indent}${"const "}${varName}${" = "}${stripOuterParens(compileExpr((form as unknown as readonly unknown[]).at(2 as unknown as number), cEnv))}${";"}`;
      const nextLocals = {
        ...((Object.hasOwn(
          cEnv as unknown as Record<string, unknown>,
          "locals" as unknown as string
        )
          ? (cEnv as unknown as Record<string, unknown>).locals
          : {}) as unknown as Record<string, unknown>),
        [varName as unknown as string]: true,
      };
      return {
        curEnv: {
          ...(cEnv as unknown as Record<string, unknown>),
          ["locals" as unknown as string]: nextLocals,
        },
        lines: [
          ...((Object.hasOwn(
            st as unknown as Record<string, unknown>,
            "lines" as unknown as string
          )
            ? (st as unknown as Record<string, unknown>).lines
            : []) as unknown as readonly unknown[]),
          ...([line] as unknown as readonly unknown[]),
        ],
      } as unknown as string;
    },
    { curEnv: initEnv, lines: [] }
  );
  const retLine = emitStatementReturn(
    lastForm,
    Object.hasOwn(
      folded as unknown as Record<string, unknown>,
      "curEnv" as unknown as string
    )
      ? (folded as unknown as Record<string, unknown>).curEnv
      : initEnv,
    indent,
    tailTarget
  );
  return (
    [
      ...((Object.hasOwn(
        folded as unknown as Record<string, unknown>,
        "lines" as unknown as string
      )
        ? (folded as unknown as Record<string, unknown>).lines
        : []) as unknown as readonly unknown[]),
      ...([retLine] as unknown as readonly unknown[]),
    ] as unknown as readonly unknown[]
  ).join("\n" as unknown as string) as unknown as string;
};

/** Sums two { tail, nonTail } self-call counts. */
const addCallCounts = (a: unknown, b: unknown): Record<string, unknown> =>
  ({
    nonTail:
      ((Object.hasOwn(
        a as unknown as Record<string, unknown>,
        "nonTail" as unknown as string
      )
        ? (a as unknown as Record<string, unknown>).nonTail
        : 0) as unknown as number) +
      ((Object.hasOwn(
        b as unknown as Record<string, unknown>,
        "nonTail" as unknown as string
      )
        ? (b as unknown as Record<string, unknown>).nonTail
        : 0) as unknown as number),
    tail:
      ((Object.hasOwn(
        a as unknown as Record<string, unknown>,
        "tail" as unknown as string
      )
        ? (a as unknown as Record<string, unknown>).tail
        : 0) as unknown as number) +
      ((Object.hasOwn(
        b as unknown as Record<string, unknown>,
        "tail" as unknown as string
      )
        ? (b as unknown as Record<string, unknown>).tail
        : 0) as unknown as number),
  }) as unknown as Record<string, unknown>;

/** Counts tail and non-tail recursive calls to `fnName` inside `expr`. */
const countSelfCalls = (
  expr: unknown,
  fnName: unknown,
  inTail: unknown
): Record<string, unknown> => {
  if (
    !Array.isArray(expr) ||
    (expr as unknown as readonly unknown[]).length === 0
  ) {
    if (typeof expr === "object" && expr !== null && !Array.isArray(expr)) {
      return (
        Object.values(
          expr as unknown as Record<string, unknown>
        ) as unknown as readonly unknown[]
      ).reduce<unknown>(
        (acc: unknown, v: unknown) =>
          addCallCounts(acc, countSelfCalls(v, fnName, false)),
        { nonTail: 0, tail: 0 }
      ) as unknown as Record<string, unknown>;
    }
    return { nonTail: 0, tail: 0 } as unknown as Record<string, unknown>;
  }
  if (
    (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "quote" ||
    (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "lambda"
  ) {
    return { nonTail: 0, tail: 0 } as unknown as Record<string, unknown>;
  }
  if (
    (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "begin" &&
    ((expr as unknown as readonly unknown[]).length as unknown as number) >=
      (2 as unknown as number)
  ) {
    return addCallCounts(
      (
        (expr as unknown as readonly unknown[]).slice(
          1 as unknown as number,
          (((expr as unknown as readonly unknown[])
            .length as unknown as number) -
            (1 as unknown as number)) as unknown as number
        ) as unknown as readonly unknown[]
      ).reduce<unknown>(
        (acc: unknown, v: unknown) =>
          addCallCounts(acc, countSelfCalls(v, fnName, false)),
        { nonTail: 0, tail: 0 }
      ),
      countSelfCalls(
        (expr as unknown as readonly unknown[]).at(-1 as unknown as number),
        fnName,
        inTail
      )
    ) as unknown as Record<string, unknown>;
  }
  if (
    (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
    "cond"
  ) {
    return (
      (expr as unknown as readonly unknown[]).slice(
        1 as unknown as number
      ) as unknown as readonly unknown[]
    ).reduce<unknown>(
      (acc: unknown, clause: unknown) =>
        addCallCounts(
          acc,
          addCallCounts(
            (clause as unknown as readonly unknown[]).at(
              0 as unknown as number
            ) === "else"
              ? { nonTail: 0, tail: 0 }
              : countSelfCalls(
                  (clause as unknown as readonly unknown[]).at(
                    0 as unknown as number
                  ),
                  fnName,
                  false
                ),
            countSelfCalls(
              (clause as unknown as readonly unknown[]).at(
                1 as unknown as number
              ),
              fnName,
              inTail
            )
          )
        ),
      { nonTail: 0, tail: 0 }
    ) as unknown as Record<string, unknown>;
  }
  return addCallCounts(
    {
      nonTail:
        (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
          fnName && !inTail
          ? 1
          : 0,
      tail:
        (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
          fnName && inTail
          ? 1
          : 0,
    },
    (
      (expr as unknown as readonly unknown[]).slice(
        1 as unknown as number
      ) as unknown as readonly unknown[]
    ).reduce<unknown>(
      (acc: unknown, v: unknown) =>
        addCallCounts(acc, countSelfCalls(v, fnName, false)),
      { nonTail: 0, tail: 0 }
    )
  ) as unknown as Record<string, unknown>;
};

/** Returns a set-record of parameters mutated across self-tail calls. */
const collectMutatedTailParams = (
  __init_expr: unknown,
  fnName: unknown,
  params: unknown,
  mutated: unknown
): Record<string, unknown> => {
  let expr = __init_expr;
  while (true) {
    if (
      !Array.isArray(expr) ||
      (expr as unknown as readonly unknown[]).length === 0
    ) {
      return mutated as unknown as Record<string, unknown>;
    }
    if (
      (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
        fnName &&
      ((expr as unknown as readonly unknown[]).length as unknown as number) -
        (1 as unknown as number) ===
        (params as unknown as readonly unknown[]).length
    ) {
      return (
        Object.entries(
          params as unknown as Record<string, unknown>
        ) as unknown as readonly unknown[]
      ).reduce<unknown>((acc: unknown, entry: unknown) => {
        const pName =
          (entry as unknown as readonly unknown[]).at(1 as unknown as number) ??
          "";
        const argExpr = (expr as unknown as readonly unknown[]).at(
          ((Number(
            (entry as unknown as readonly unknown[]).at(
              0 as unknown as number
            ) ?? "0"
          ) as unknown as number) +
            (1 as unknown as number)) as unknown as number
        );
        if (argExpr !== pName) {
          return {
            ...(acc as unknown as Record<string, unknown>),
            [pName as unknown as string]: true,
          } as unknown as Record<string, unknown>;
        }
        return acc as unknown as Record<string, unknown>;
      }, mutated) as unknown as Record<string, unknown>;
    }
    if (
      (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "begin"
    ) {
      const __next_expr = (expr as unknown as readonly unknown[]).at(
        -1 as unknown as number
      );
      expr = __next_expr;
      continue;
    }
    if (
      (expr as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "cond"
    ) {
      return (
        (expr as unknown as readonly unknown[]).slice(
          1 as unknown as number
        ) as unknown as readonly unknown[]
      ).reduce<unknown>(
        (acc: unknown, clause: unknown) =>
          collectMutatedTailParams(
            (clause as unknown as readonly unknown[]).at(
              1 as unknown as number
            ),
            fnName,
            params,
            acc
          ),
        mutated
      ) as unknown as Record<string, unknown>;
    }
    return mutated as unknown as Record<string, unknown>;
  }
};

/** Matches a single string-equality `cond` clause for O(1) table compilation. */
const parseStringMatchClause = (clause: unknown, env: unknown): unknown => {
  if (
    !Array.isArray(clause) ||
    (clause as unknown as readonly unknown[]).length !== 2
  ) {
    return undefined;
  }
  const test = (clause as unknown as readonly unknown[]).at(
    0 as unknown as number
  );
  const res = (clause as unknown as readonly unknown[]).at(
    1 as unknown as number
  );
  if (
    !Array.isArray(test) ||
    (test as unknown as readonly unknown[]).length !== 3 ||
    !(
      (test as unknown as readonly unknown[]).at(0 as unknown as number) ===
        "value/equals?" ||
      (test as unknown as readonly unknown[]).at(0 as unknown as number) ===
        "=" ||
      (test as unknown as readonly unknown[]).at(0 as unknown as number) ===
        "string/equals?"
    ) ||
    !isPureLitVal(res, env)
  ) {
    return undefined;
  }
  const lhs = (test as unknown as readonly unknown[]).at(
    1 as unknown as number
  );
  const rhs = (test as unknown as readonly unknown[]).at(
    2 as unknown as number
  );
  const localMap = Object.hasOwn(
    env as unknown as Record<string, unknown>,
    "locals" as unknown as string
  )
    ? (env as unknown as Record<string, unknown>).locals
    : {};
  if (
    typeof lhs === "string" &&
    Object.hasOwn(
      localMap as unknown as Record<string, unknown>,
      lhs as unknown as string
    ) &&
    isStringLitExpr(rhs, env)
  ) {
    return [lhs, stringLitVal(rhs), res];
  }
  if (
    typeof rhs === "string" &&
    Object.hasOwn(
      localMap as unknown as Record<string, unknown>,
      rhs as unknown as string
    ) &&
    isStringLitExpr(lhs, env)
  ) {
    return [rhs, stringLitVal(lhs), res];
  }
  return undefined;
};

/** Detects a string-keyed constant-result `cond` eligible for O(1) lookup table compilation. */
const matchStringTableCond = (clauses: unknown, env: unknown): unknown => {
  if (
    ((clauses as unknown as readonly unknown[]).length as unknown as number) <
    (3 as unknown as number)
  ) {
    return undefined;
  }
  const last = (clauses as unknown as readonly unknown[]).at(
    -1 as unknown as number
  );
  if (
    !Array.isArray(last) ||
    (last as unknown as readonly unknown[]).at(0 as unknown as number) !==
      "else" ||
    (last as unknown as readonly unknown[]).length !== 2 ||
    !isPureLitVal(
      (last as unknown as readonly unknown[]).at(1 as unknown as number),
      env
    )
  ) {
    return undefined;
  }
  const parsed = (
    (clauses as unknown as readonly unknown[]).slice(
      0 as unknown as number,
      (((clauses as unknown as readonly unknown[])
        .length as unknown as number) -
        (1 as unknown as number)) as unknown as number
    ) as unknown as readonly unknown[]
  ).map((c: unknown) => parseStringMatchClause(c, env));
  if (
    (parsed as unknown as readonly unknown[]).some(
      (p: unknown) => p === undefined
    )
  ) {
    return undefined;
  }
  const keyVar =
    (
      ((parsed as unknown as readonly unknown[]).at(0 as unknown as number) ??
        []) as unknown as readonly unknown[]
    ).at(0 as unknown as number) ?? "";
  if (
    !(parsed as unknown as readonly unknown[]).every(
      (p: unknown) =>
        ((p as unknown as readonly unknown[]).at(0 as unknown as number) ??
          "") === keyVar
    )
  ) {
    return undefined;
  }
  return {
    fallback: (last as unknown as readonly unknown[]).at(
      1 as unknown as number
    ),
    keyVar,
    table: (parsed as unknown as readonly unknown[]).map((p: unknown) => [
      (p as unknown as readonly unknown[]).at(1 as unknown as number) ?? "",
      (p as unknown as readonly unknown[]).at(2 as unknown as number),
    ]),
  };
};

/** Emits an O(1) lookup table + wrapper function. */
const emitTableFunction = (
  fn: unknown,
  matched: unknown,
  header: unknown,
  env: unknown
): string => {
  const tName = tableConstName(
    Object.hasOwn(
      fn as unknown as Record<string, unknown>,
      "name" as unknown as string
    )
      ? (fn as unknown as Record<string, unknown>).name
      : ""
  );
  const sortedRows = [
    ...((Object.hasOwn(
      matched as unknown as Record<string, unknown>,
      "table" as unknown as string
    )
      ? (matched as unknown as Record<string, unknown>).table
      : []) as unknown as readonly unknown[]),
  ].sort((__a, __b) => {
    const __before = (a: unknown, b: unknown) =>
      (((a as unknown as readonly unknown[]).at(0 as unknown as number) ??
        "") as unknown as string) <
      (((b as unknown as readonly unknown[]).at(0 as unknown as number) ??
        "") as unknown as string);
    if (__before(__a, __b)) {
      return -1;
    }
    return __before(__b, __a) ? 1 : 0;
  });
  const rowsTs = (
    (sortedRows as unknown as readonly unknown[]).map(
      (r: unknown) =>
        `${"  "}${JSON.stringify((r as unknown as readonly unknown[]).at(0 as unknown as number) ?? "")}${": "}${compileExpr((r as unknown as readonly unknown[]).at(1 as unknown as number), env)}${","}`
    ) as unknown as readonly unknown[]
  ).join("\n" as unknown as string);
  const fbTs = compileExpr(
    Object.hasOwn(
      matched as unknown as Record<string, unknown>,
      "fallback" as unknown as string
    )
      ? (matched as unknown as Record<string, unknown>).fallback
      : null,
    env
  );
  const kVar = asDyn(
    Object.hasOwn(
      matched as unknown as Record<string, unknown>,
      "keyVar" as unknown as string
    )
      ? (matched as unknown as Record<string, unknown>).keyVar
      : "",
    "string",
    env
  );
  const lookup =
    fbTs === "undefined"
      ? `${tName}${"["}${kVar}${"]"}`
      : `${tName}${"["}${kVar}${"] ?? "}${fbTs}`;
  return `${"const "}${tName}${": Readonly<Record<string, "}${Object.hasOwn(fn as unknown as Record<string, unknown>, "returns" as unknown as string) ? (fn as unknown as Record<string, unknown>).returns : "unknown"}${">> = {\n"}${rowsTs}${"\n};\n\n"}${header}${"\n  "}${lookup}${";"}` as unknown as string;
};

/** Emits a zero-allocation `while (true)` loop for a self-tail-recursive function. */
const emitTailRecursiveFunction = (fn: unknown, env: unknown): string => {
  const fnName = Object.hasOwn(
    fn as unknown as Record<string, unknown>,
    "name" as unknown as string
  )
    ? (fn as unknown as Record<string, unknown>).name
    : "";
  const fnParams = Object.hasOwn(
    fn as unknown as Record<string, unknown>,
    "params" as unknown as string
  )
    ? (fn as unknown as Record<string, unknown>).params
    : [];
  const paramNames = (fnParams as unknown as readonly unknown[]).map(
    (p: unknown) =>
      (p as unknown as readonly unknown[]).at(0 as unknown as number) ?? ""
  );
  const mutated = collectMutatedTailParams(
    Object.hasOwn(
      fn as unknown as Record<string, unknown>,
      "body" as unknown as string
    )
      ? (fn as unknown as Record<string, unknown>).body
      : null,
    fnName,
    paramNames,
    {}
  );
  const paramsTs = (
    (fnParams as unknown as readonly unknown[]).map((p: unknown) => {
      const pName =
        (p as unknown as readonly unknown[]).at(0 as unknown as number) ?? "";
      const pType =
        (p as unknown as readonly unknown[]).at(1 as unknown as number) ??
        "unknown";
      if (
        Object.hasOwn(
          mutated as unknown as Record<string, unknown>,
          pName as unknown as string
        )
      ) {
        return `${"__init_"}${pName}${": "}${pType}` as unknown as string;
      }
      return `${pName}${": "}${pType}` as unknown as string;
    }) as unknown as readonly unknown[]
  ).join(", " as unknown as string);
  const exp =
    (Object.hasOwn(
      fn as unknown as Record<string, unknown>,
      "export" as unknown as string
    )
      ? (fn as unknown as Record<string, unknown>).export
      : true) === false
      ? ""
      : "export ";
  const docStr = Object.hasOwn(
    fn as unknown as Record<string, unknown>,
    "doc" as unknown as string
  )
    ? `${"/** "}${Object.hasOwn(fn as unknown as Record<string, unknown>, "doc" as unknown as string) ? (fn as unknown as Record<string, unknown>).doc : ""}${" */\n"}`
    : "";
  const tpStr = Object.hasOwn(
    fn as unknown as Record<string, unknown>,
    "typeParams" as unknown as string
  )
    ? `${"<"}${Object.hasOwn(fn as unknown as Record<string, unknown>, "typeParams" as unknown as string) ? (fn as unknown as Record<string, unknown>).typeParams : ""}${">"}`
    : "";
  const header = `${docStr}${exp}${"const "}${fnName}${" = "}${tpStr}${"("}${paramsTs}${"): "}${Object.hasOwn(fn as unknown as Record<string, unknown>, "returns" as unknown as string) ? (fn as unknown as Record<string, unknown>).returns : "unknown"}${" =>"}`;
  const initLets = (
    (paramNames as unknown as readonly unknown[]).filter((p: unknown) =>
      Object.hasOwn(
        mutated as unknown as Record<string, unknown>,
        p as unknown as string
      )
    ) as unknown as readonly unknown[]
  ).map((p: unknown) => `${"  let "}${p}${" = __init_"}${p}${";"}`);
  const rawBody = emitStatementReturn(
    Object.hasOwn(
      fn as unknown as Record<string, unknown>,
      "body" as unknown as string
    )
      ? (fn as unknown as Record<string, unknown>).body
      : null,
    env,
    "    ",
    { name: fnName, params: paramNames }
  );
  const loopBody = (rawBody as unknown as string).endsWith(
    "\n    continue;" as unknown as string
  )
    ? (rawBody as unknown as string).slice(
        0 as unknown as number,
        (((rawBody as unknown as string).length as unknown as number) -
          (14 as unknown as number)) as unknown as number
      )
    : rawBody;
  return (
    [
      ...([`${header}${" {"}`] as unknown as readonly unknown[]),
      ...(initLets as unknown as readonly unknown[]),
      ...([
        "  while (true) {",
        loopBody,
        "  }",
        "};",
      ] as unknown as readonly unknown[]),
    ] as unknown as readonly unknown[]
  ).join("\n" as unknown as string) as unknown as string;
};

/** Builds the JSDoc + export + signature header for a compiled function. */
const emitFunctionHeader = (fn: unknown, fnParams: unknown): string => {
  const paramsTs = (
    (fnParams as unknown as readonly unknown[]).map(
      (p: unknown) =>
        `${(p as unknown as readonly unknown[]).at(0 as unknown as number) ?? ""}${": "}${(p as unknown as readonly unknown[]).at(1 as unknown as number) ?? "unknown"}`
    ) as unknown as readonly unknown[]
  ).join(", " as unknown as string);
  const exp =
    (Object.hasOwn(
      fn as unknown as Record<string, unknown>,
      "export" as unknown as string
    )
      ? (fn as unknown as Record<string, unknown>).export
      : true) === false
      ? ""
      : "export ";
  const docStr = Object.hasOwn(
    fn as unknown as Record<string, unknown>,
    "doc" as unknown as string
  )
    ? `${"/** "}${Object.hasOwn(fn as unknown as Record<string, unknown>, "doc" as unknown as string) ? (fn as unknown as Record<string, unknown>).doc : ""}${" */\n"}`
    : "";
  const tpStr = Object.hasOwn(
    fn as unknown as Record<string, unknown>,
    "typeParams" as unknown as string
  )
    ? `${"<"}${Object.hasOwn(fn as unknown as Record<string, unknown>, "typeParams" as unknown as string) ? (fn as unknown as Record<string, unknown>).typeParams : ""}${">"}`
    : "";
  return `${docStr}${exp}${"const "}${Object.hasOwn(fn as unknown as Record<string, unknown>, "name" as unknown as string) ? (fn as unknown as Record<string, unknown>).name : ""}${" = "}${tpStr}${"("}${paramsTs}${"): "}${Object.hasOwn(fn as unknown as Record<string, unknown>, "returns" as unknown as string) ? (fn as unknown as Record<string, unknown>).returns : "unknown"}${" =>"}` as unknown as string;
};

/** Emits a top-level `cond` function as O(1) lookup table, `if`-chain, or ternary. */
const emitCondFunction = (
  fn: unknown,
  fnBody: unknown,
  header: unknown,
  env: unknown
): string => {
  const clauses = (fnBody as unknown as readonly unknown[]).slice(
    1 as unknown as number
  );
  const matched = matchStringTableCond(clauses, env);
  if (matched !== undefined) {
    return emitTableFunction(fn, matched, header, env) as unknown as string;
  }
  if (
    ((fnBody as unknown as readonly unknown[]).length as unknown as number) >=
      (4 as unknown as number) ||
    hasNestedControl(clauses)
  ) {
    return `${header}${" {\n"}${emitCondStatements(clauses, env, "  ", undefined)}${"\n};"}` as unknown as string;
  }
  const exprTs = coerceReturnExpr(
    stripOuterParens(compileExpr(fnBody, env)),
    env
  );
  return `${header}${"\n  "}${exprTs}${";"}` as unknown as string;
};

/** Compiles a single `LionFunctionSpec` into a TypeScript declaration. */
const emitFunction = (
  fn: unknown,
  siblings: unknown,
  imported: unknown,
  modNumMode: unknown,
  dynTypes: unknown
): string => {
  const numMode = Object.hasOwn(
    fn as unknown as Record<string, unknown>,
    "numericMode" as unknown as string
  )
    ? (fn as unknown as Record<string, unknown>).numericMode
    : modNumMode;
  const fnParams = Object.hasOwn(
    fn as unknown as Record<string, unknown>,
    "params" as unknown as string
  )
    ? (fn as unknown as Record<string, unknown>).params
    : [];
  const locals = (fnParams as unknown as readonly unknown[]).reduce<unknown>(
    (acc: unknown, p: unknown) => ({
      ...(acc as unknown as Record<string, unknown>),
      [((p as unknown as readonly unknown[]).at(0 as unknown as number) ??
        "") as unknown as string]: true,
    }),
    {}
  );
  const env = {
    dynamicTypes: dynTypes,
    imported,
    locals,
    nullAsUndefined:
      (Object.hasOwn(
        fn as unknown as Record<string, unknown>,
        "nullAsUndefined" as unknown as string
      )
        ? (fn as unknown as Record<string, unknown>).nullAsUndefined
        : false) === true,
    numericMode: numMode,
    returnAsNumber:
      numMode === "bigint" &&
      (Object.hasOwn(
        fn as unknown as Record<string, unknown>,
        "returns" as unknown as string
      )
        ? (fn as unknown as Record<string, unknown>).returns
        : "") === "number",
    returnType: Object.hasOwn(
      fn as unknown as Record<string, unknown>,
      "returns" as unknown as string
    )
      ? (fn as unknown as Record<string, unknown>).returns
      : "unknown",
    siblings,
  };
  const fnBody = Object.hasOwn(
    fn as unknown as Record<string, unknown>,
    "body" as unknown as string
  )
    ? (fn as unknown as Record<string, unknown>).body
    : undefined;
  const fnName = Object.hasOwn(
    fn as unknown as Record<string, unknown>,
    "name" as unknown as string
  )
    ? (fn as unknown as Record<string, unknown>).name
    : "";
  const calls = countSelfCalls(fnBody, fnName, true);
  if (
    ((Object.hasOwn(
      calls as unknown as Record<string, unknown>,
      "tail" as unknown as string
    )
      ? (calls as unknown as Record<string, unknown>).tail
      : 0) as unknown as number) > (0 as unknown as number) &&
    (Object.hasOwn(
      calls as unknown as Record<string, unknown>,
      "nonTail" as unknown as string
    )
      ? (calls as unknown as Record<string, unknown>).nonTail
      : 0) === 0
  ) {
    return emitTailRecursiveFunction(fn, env) as unknown as string;
  }
  const header = emitFunctionHeader(fn, fnParams);
  if (
    Array.isArray(fnBody) &&
    (fnBody as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "cond"
  ) {
    return emitCondFunction(fn, fnBody, header, env) as unknown as string;
  }
  if (
    Array.isArray(fnBody) &&
    (fnBody as unknown as readonly unknown[]).at(0 as unknown as number) ===
      "begin" &&
    ((fnBody as unknown as readonly unknown[]).length as unknown as number) >=
      (2 as unknown as number)
  ) {
    return `${header}${" {\n"}${emitBlockBody((fnBody as unknown as readonly unknown[]).slice(1 as unknown as number), env, "  ", undefined)}${"\n};"}` as unknown as string;
  }
  const exprTs = coerceReturnExpr(
    stripOuterParens(compileExpr(fnBody, env)),
    env
  );
  const safeExpr = (exprTs as unknown as string).startsWith(
    "{" as unknown as string
  )
    ? `${"("}${exprTs}${")"}`
    : exprTs;
  return `${header}${"\n  "}${safeExpr}${";"}` as unknown as string;
};

/** Reads the sort key of an import specifier entry. */
const keyOfEntry = (entry: unknown): string =>
  (Object.hasOwn(
    entry as unknown as Record<string, unknown>,
    "key" as unknown as string
  )
    ? (entry as unknown as Record<string, unknown>).key
    : "") as unknown as string;

/** Emits a Biome-sorted TypeScript import declaration. */
const emitImportLine = (imp: unknown): string => {
  const vNames = Object.hasOwn(
    imp as unknown as Record<string, unknown>,
    "names" as unknown as string
  )
    ? (imp as unknown as Record<string, unknown>).names
    : [];
  const tNames = Object.hasOwn(
    imp as unknown as Record<string, unknown>,
    "typeNames" as unknown as string
  )
    ? (imp as unknown as Record<string, unknown>).typeNames
    : [];
  const fromStr = JSON.stringify(
    Object.hasOwn(
      imp as unknown as Record<string, unknown>,
      "from" as unknown as string
    )
      ? (imp as unknown as Record<string, unknown>).from
      : ""
  );
  if (
    (vNames as unknown as readonly unknown[]).length === 0 &&
    ((tNames as unknown as readonly unknown[]).length as unknown as number) >
      (0 as unknown as number)
  ) {
    return `${"import type { "}${(
      [...(tNames as unknown as readonly unknown[])].sort((__a, __b) => {
        const __before = (a: unknown, b: unknown) =>
          (a as unknown as string) < (b as unknown as string);
        if (__before(__a, __b)) {
          return -1;
        }
        return __before(__b, __a) ? 1 : 0;
      }) as unknown as readonly unknown[]
    ).join(
      ", " as unknown as string
    )}${" } from "}${fromStr}${";"}` as unknown as string;
  }
  const entries = [
    ...([
      ...((vNames as unknown as readonly unknown[]).map((n: unknown) => ({
        key: n,
        text: n,
      })) as unknown as readonly unknown[]),
      ...((tNames as unknown as readonly unknown[]).map((t: unknown) => ({
        key: t,
        text: `${"type "}${t}`,
      })) as unknown as readonly unknown[]),
    ] as unknown as readonly unknown[]),
  ].sort((__a, __b) => {
    const __before = (a: unknown, b: unknown) =>
      (keyOfEntry(a) as unknown as string) <
      (keyOfEntry(b) as unknown as string);
    if (__before(__a, __b)) {
      return -1;
    }
    return __before(__b, __a) ? 1 : 0;
  });
  return `${"import { "}${((entries as unknown as readonly unknown[]).map((e: unknown) => (Object.hasOwn(e as unknown as Record<string, unknown>, "text" as unknown as string) ? (e as unknown as Record<string, unknown>).text : "")) as unknown as readonly unknown[]).join(", " as unknown as string)}${" } from "}${fromStr}${";"}` as unknown as string;
};

/** Emits a module-level constant declaration. */
const emitConstant = (
  c: unknown,
  siblings: unknown,
  imported: unknown,
  modNumMode: unknown
): string => {
  const env = {
    dynamicTypes: false,
    imported,
    locals: {},
    nullAsUndefined: false,
    numericMode: Object.hasOwn(
      c as unknown as Record<string, unknown>,
      "numericMode" as unknown as string
    )
      ? (c as unknown as Record<string, unknown>).numericMode
      : modNumMode,
    siblings,
  };
  const exp =
    (Object.hasOwn(
      c as unknown as Record<string, unknown>,
      "export" as unknown as string
    )
      ? (c as unknown as Record<string, unknown>).export
      : true) === false
      ? ""
      : "export ";
  const docStr = Object.hasOwn(
    c as unknown as Record<string, unknown>,
    "doc" as unknown as string
  )
    ? `${"/** "}${Object.hasOwn(c as unknown as Record<string, unknown>, "doc" as unknown as string) ? (c as unknown as Record<string, unknown>).doc : ""}${" */\n"}`
    : "";
  const typeAnn = Object.hasOwn(
    c as unknown as Record<string, unknown>,
    "type" as unknown as string
  )
    ? `${": "}${Object.hasOwn(c as unknown as Record<string, unknown>, "type" as unknown as string) ? (c as unknown as Record<string, unknown>).type : ""}`
    : "";
  return `${docStr}${exp}${"const "}${Object.hasOwn(c as unknown as Record<string, unknown>, "name" as unknown as string) ? (c as unknown as Record<string, unknown>).name : ""}${typeAnn}${" = "}${stripOuterParens(compileExpr(Object.hasOwn(c as unknown as Record<string, unknown>, "value" as unknown as string) ? (c as unknown as Record<string, unknown>).value : null, env))}${";"}` as unknown as string;
};

/** Self-hosted compiler entrypoint: compiles a verified LionModuleSpec into TypeScript source. */
export const emitModuleRaw = (
  spec: Record<string, unknown>,
  specRelPath: string,
  theorems: readonly Record<string, unknown>[]
): string => {
  const modNumMode = Object.hasOwn(
    spec as unknown as Record<string, unknown>,
    "numericMode" as unknown as string
  )
    ? (spec as unknown as Record<string, unknown>).numericMode
    : "number";
  const dynTypes =
    (Object.hasOwn(
      spec as unknown as Record<string, unknown>,
      "dynamicTypes" as unknown as string
    )
      ? (spec as unknown as Record<string, unknown>).dynamicTypes
      : false) === true;
  const fns = Object.hasOwn(
    spec as unknown as Record<string, unknown>,
    "functions" as unknown as string
  )
    ? (spec as unknown as Record<string, unknown>).functions
    : [];
  const consts = Object.hasOwn(
    spec as unknown as Record<string, unknown>,
    "constants" as unknown as string
  )
    ? (spec as unknown as Record<string, unknown>).constants
    : [];
  const imps = Object.hasOwn(
    spec as unknown as Record<string, unknown>,
    "imports" as unknown as string
  )
    ? (spec as unknown as Record<string, unknown>).imports
    : [];
  const siblings = (
    [
      ...(fns as unknown as readonly unknown[]),
      ...(consts as unknown as readonly unknown[]),
    ] as unknown as readonly unknown[]
  ).reduce<unknown>(
    (acc: unknown, item: unknown) => ({
      ...(acc as unknown as Record<string, unknown>),
      [(Object.hasOwn(
        item as unknown as Record<string, unknown>,
        "name" as unknown as string
      )
        ? (item as unknown as Record<string, unknown>).name
        : "") as unknown as string]: true,
    }),
    {}
  );
  const imported = (imps as unknown as readonly unknown[]).reduce<unknown>(
    (acc: unknown, imp: unknown) =>
      (
        (Object.hasOwn(
          imp as unknown as Record<string, unknown>,
          "names" as unknown as string
        )
          ? (imp as unknown as Record<string, unknown>).names
          : []) as unknown as readonly unknown[]
      ).reduce<unknown>(
        (inner: unknown, n: unknown) => ({
          ...(inner as unknown as Record<string, unknown>),
          [n as unknown as string]: true,
        }),
        acc
      ),
    {}
  );
  const thmLines = (theorems as unknown as readonly unknown[]).map(
    (t: unknown) =>
      `${" * - ["}${Object.hasOwn(t as unknown as Record<string, unknown>, "kind" as unknown as string) ? (t as unknown as Record<string, unknown>).kind : "prove"}${"] "}${Object.hasOwn(t as unknown as Record<string, unknown>, "name" as unknown as string) ? (t as unknown as Record<string, unknown>).name : ""}${" (proved: "}${Object.hasOwn(t as unknown as Record<string, unknown>, "proved" as unknown as string) ? (t as unknown as Record<string, unknown>).proved : false}${", proof/valid?: "}${Object.hasOwn(t as unknown as Record<string, unknown>, "proofValid" as unknown as string) ? (t as unknown as Record<string, unknown>).proofValid : false}${")"}`
  );
  const header = (
    [
      ...([
        `${"// Generated from "}${specRelPath}${" by `bun run extract`. Do not edit by hand."}`,
        "/**",
        `${" * "}${Object.hasOwn(spec as unknown as Record<string, unknown>, "description" as unknown as string) ? (spec as unknown as Record<string, unknown>).description : ""}`,
        " *",
        " * Formally verified in Lion (`proof/valid?` = true):",
      ] as unknown as readonly unknown[]),
      ...(thmLines as unknown as readonly unknown[]),
      ...([" */"] as unknown as readonly unknown[]),
    ] as unknown as readonly unknown[]
  ).join("\n" as unknown as string);
  const impBlocks =
    ((imps as unknown as readonly unknown[]).length as unknown as number) >
    (0 as unknown as number)
      ? [
          (
            (imps as unknown as readonly unknown[]).map((i: unknown) =>
              emitImportLine(i)
            ) as unknown as readonly unknown[]
          ).join("\n" as unknown as string),
        ]
      : [];
  const ifaceBlocks = (
    Object.entries(
      (Object.hasOwn(
        spec as unknown as Record<string, unknown>,
        "interfaces" as unknown as string
      )
        ? (spec as unknown as Record<string, unknown>).interfaces
        : {}) as unknown as Record<string, unknown>
    ) as unknown as readonly unknown[]
  ).map(
    (e: unknown) =>
      `${"export interface "}${(e as unknown as readonly unknown[]).at(0 as unknown as number) ?? ""}${" "}${(e as unknown as readonly unknown[]).at(1 as unknown as number) ?? ""}`
  );
  const typeBlocks = (
    Object.entries(
      (Object.hasOwn(
        spec as unknown as Record<string, unknown>,
        "types" as unknown as string
      )
        ? (spec as unknown as Record<string, unknown>).types
        : {}) as unknown as Record<string, unknown>
    ) as unknown as readonly unknown[]
  ).map(
    (e: unknown) =>
      `${"export type "}${(e as unknown as readonly unknown[]).at(0 as unknown as number) ?? ""}${" = "}${(e as unknown as readonly unknown[]).at(1 as unknown as number) ?? ""}${";"}`
  );
  const constBlocks = (consts as unknown as readonly unknown[]).map(
    (c: unknown) => emitConstant(c, siblings, imported, modNumMode)
  );
  const fnBlocks = (fns as unknown as readonly unknown[]).map((f: unknown) =>
    emitFunction(f, siblings, imported, modNumMode, dynTypes)
  );
  return `${([...([header] as unknown as readonly unknown[]), ...(impBlocks as unknown as readonly unknown[]), ...(ifaceBlocks as unknown as readonly unknown[]), ...(typeBlocks as unknown as readonly unknown[]), ...(constBlocks as unknown as readonly unknown[]), ...(fnBlocks as unknown as readonly unknown[])] as unknown as readonly unknown[]).join("\n\n" as unknown as string)}${"\n"}` as unknown as string;
};
