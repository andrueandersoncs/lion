// Generated from specs/lion-compiler.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Self-hosted Pure Lion Core -> TypeScript compiler written in Lion, proved in Lion, and verified via Stage-1 === Stage-2 bootstrap fixed point.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] emitModuleRaw preserves distinct module origins and descriptions exactly (proved: true, proof/valid?: true)
 * - [prove] stripOuterParens removes matching outer parens and preserves split expressions like (a) + (b) (proved: true, proof/valid?: true)
 * - [prove] isValidIdent accepts valid identifiers and rejects empty strings or leading digits (proved: true, proof/valid?: true)
 * - [prove] tableConstName converts camelCase function names to UPPER_SNAKE_TABLE (proved: true, proof/valid?: true)
 * - [prove] compileExpr emits exact bigint literals, nullAsUndefined, not-equality folding, and binary arithmetic soundly (proved: true, proof/valid?: true)
 * - [prove] compileExpr lowers v3 containers, Effect combinators, interop, templates, and statements soundly (proved: true, proof/valid?: true)
 * - [prove] compileExpr and emitClass lower v4 bitwise ops, bigint literals, satisfies, optional calls, and classes soundly (proved: true, proof/valid?: true)
 * - [prove] addCallCounts preserves non-negativity and commutes across all non-negative integer tail/nonTail call counts (proved: true, proof/valid?: true)
 * - [prove] addCallCounts has zero identity { tail: 0, nonTail: 0 } for all integer call counts (proved: true, proof/valid?: true)
 * - [prove] emitBarrel synthesizes deterministic sorted static ESM imports, re-exports, and array/record registries (proved: true, proof/valid?: true)
 * - [prove] escapeJsDoc neutralizes comment-closing globs and isLambdaExpr recognizes closures (proved: true, proof/valid?: true)
 * - [prove] isFnStmtBody classifies block, statement, and binding forms uniformly and rejects pure expressions (proved: true, proof/valid?: true)
 */

const IDENT_START: string = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$";

const IDENT_CONT: string = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_$";

const UPPER_CHARS: string = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const LOWER_OR_DIGIT: string = "abcdefghijklmnopqrstuvwxyz0123456789";

const DIGIT_CHARS: string = "0123456789";

const __get = (o: unknown, k: string, fb: unknown): unknown =>
  Object.hasOwn(o as Record<string, unknown>, k)
    ? (o as Record<string, unknown>)[k]
    : fb;

/** Escapes comment-closing sequences in emitted JSDoc text so globs never break TS parsing. */
export const escapeJsDoc = (text: string): string =>
  (text).replaceAll("*/", "*\\/");

/** Returns true iff a Lion expression is a lambda or ts/async-lambda closure form. */
const isLambdaExpr = (form: unknown): boolean =>
  Array.isArray(form) && ((((form as unknown as readonly unknown[])).at(0) === "lambda") || (((form as unknown as readonly unknown[])).at(0) === "ts/async-lambda"));

/** Whether a string is a valid JS/TS identifier (pure Lion, zero regex). */
export const isValidIdent = (text: unknown): boolean =>
  (((text as unknown as string)).length > 0) && ((IDENT_START as unknown as string)).includes((((text as unknown as string)).slice(0, 1) as unknown as string)) && (Array.from((text as unknown as string))).every(((ch: unknown) => ((IDENT_CONT as unknown as string)).includes((ch as unknown as string))));

/** Checks whether s[idx..] consists solely of safe postfix receiver characters (ident chars, `.`, `[`, `]`, or `?.`). */
const isRecvTailLoop = (s: unknown, idx: unknown): boolean => {
  if ((idx as unknown as number) >= ((s as unknown as string)).length) {
    return true;
  }
  const ch = ((s as unknown as string)).slice((idx as unknown as number), (((idx as unknown as number) + 1) as unknown as number));
  if (ch === "?") {
    return (((s as unknown as string)).slice((((idx as unknown as number) + 1) as unknown as number), (((idx as unknown as number) + 2) as unknown as number)) === ".") && isRecvTailLoop(s, ((idx as unknown as number) + 2));
  }
  if (((IDENT_CONT as unknown as string)).includes(ch) || (ch === ".") || (ch === "[") || (ch === "]")) {
    return isRecvTailLoop(s, ((idx as unknown as number) + 1));
  }
  return false;
};

/** Wraps a receiver expression in parens unless it is already a bare identifier. */
const wrapRecv = (expr: unknown): string =>
  (((((expr as unknown as string)).length > 0) && ((IDENT_START as unknown as string)).includes((((expr as unknown as string)).slice(0, 1) as unknown as string)) && isRecvTailLoop(expr, 1) ? expr : `${"("}${expr}${")"}`) as unknown as string);

/** True when `expr` is a statement-only Lion compiler form (if/while/for/switch/try/throw/return/set!) that must compile inside a block. */
const isStatementForm = (expr: unknown): boolean =>
  Array.isArray(expr) && (typeof (((expr as unknown as readonly unknown[])).at(0)) === "string") && ((["if","while","for","for-of","for-await","for-range","switch","try","try-finally","throw","return","set!","set-prop!","set-index!"] as unknown as readonly unknown[])).includes(((expr as unknown as readonly unknown[])).at(0));

/** Whether a TypeScript expression string is a simple bigint literal like 0n or -1n. */
const isBigintLiteralStr = (text: unknown): boolean => {
  if (!(((text as unknown as string)).endsWith("n")) || (((text as unknown as string)).length < 2)) {
    return false;
  }
  const body = ((text as unknown as string)).slice(0, ((((text as unknown as string)).length - 1) as unknown as number));
  const digits = (body).startsWith("-") ? (body).slice(1) : body;
  return ((digits).length > 0) && (Array.from(digits)).every(((ch: unknown) => ((DIGIT_CHARS as unknown as string)).includes((ch as unknown as string))));
};

/** Converts a camelCase function name into UPPER_SNAKE_TABLE. */
export const tableConstName = (fnName: unknown): string => {
  const chList = Array.from((fnName as unknown as string));
  const folded = (chList).reduce<unknown>(((st: unknown, ch: unknown) => {
  const prevCh = __get(st, "prev", "");
  const outStr = __get(st, "out", "");
  const sep = (((prevCh as unknown as string)).length > 0) && ((LOWER_OR_DIGIT as unknown as string)).includes((prevCh as unknown as string)) && ((UPPER_CHARS as unknown as string)).includes((ch as unknown as string)) ? "_" : "";
  return { "out": `${outStr}${sep}${((ch as unknown as string)).toUpperCase()}`, "prev": ch };
}), { "out": "", "prev": "" });
  return `${__get(folded, "out", "")}${"_TABLE"}`;
};

const PAREN_DELTA_TABLE: Readonly<Record<string, number>> = {
  "(": 1,
  ")": -1,
};

/** Returns +1 for `(`, -1 for `)`, and 0 for any other character. */
const parenDelta = (ch: unknown): number =>
  PAREN_DELTA_TABLE[(ch as unknown as string)] ?? 0;

/** Tracks balanced parentheses across an expression to decide if outer parens wrap the whole expression. */
const stripOuterParensLoop = (text: unknown, __init_idx: unknown, __init_depth: unknown): boolean => {
  let idx = __init_idx;
  let depth = __init_depth;
  while (true) {
    if ((idx as unknown as number) >= ((((text as unknown as string)).length - 1) as unknown as number)) {
      return true;
    }
    const ch = ((text as unknown as string)).slice((idx as unknown as number), (((idx as unknown as number) + 1) as unknown as number));
    const nextDepth = (depth as unknown as number) + (parenDelta(ch) as unknown as number);
    if (nextDepth === 0) {
      return false;
    }
    [idx, depth] = [(idx as unknown as number) + 1, nextDepth];
  }
};

/** Removes one redundant outer pair of parentheses if they match each other. */
export const stripOuterParens = (text: unknown): string => {
  if (!((((text as unknown as string)).startsWith("(") && ((text as unknown as string)).endsWith(")")))) {
    return ((text) as unknown as string);
  }
  if (stripOuterParensLoop(text, 0, 0)) {
    return ((text as unknown as string)).slice(1, ((((text as unknown as string)).length - 1) as unknown as number));
  }
  return ((text) as unknown as string);
};

const BINARY_OP_OF_TABLE: Readonly<Record<string, string | undefined>> = {
  "!=": "!==",
  "=": "===",
  "bit/and": "&",
  "bit/or": "|",
  "bit/shl": "<<",
  "bit/shr": ">>",
  "bit/ushr": ">>>",
  "bit/xor": "^",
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
  BINARY_OP_OF_TABLE[(head as unknown as string)];

/** Checks whether a symbol name is bound in locals, siblings, or imports. */
const isKnownIdent = (name: unknown, env: unknown): boolean =>
  Object.hasOwn((__get(env, "locals", {  }) as unknown as Record<string, unknown>), (name as unknown as string)) || Object.hasOwn((__get(env, "siblings", {  }) as unknown as Record<string, unknown>), (name as unknown as string)) || Object.hasOwn((__get(env, "imported", {  }) as unknown as Record<string, unknown>), (name as unknown as string));

/** Checks whether a Lion expression denotes a literal string (unquoted non-ident or quoted string). */
const isStringLitExpr = (expr: unknown, env: unknown): boolean => {
  if (typeof (expr) === "string") {
    return !(isKnownIdent(expr, env));
  }
  if (Array.isArray(expr) && (((expr as unknown as readonly unknown[])).at(0) === "quote") && (typeof (((expr as unknown as readonly unknown[])).at(1)) === "string")) {
    return true;
  }
  return false;
};

/** Extracts the string payload from a string literal or quoted string. */
const stringLitVal = (expr: unknown): string =>
  ((typeof (expr) === "string" ? expr : (((expr as unknown as readonly unknown[])).at(1) ?? "")) as unknown as string);

/** Checks whether a Lion expression is a compile-time constant literal. */
const isPureLitVal = (expr: unknown, env: unknown): boolean => {
  if (((expr) === null) || (typeof (expr) === "boolean") || (typeof (expr) === "number" && Number.isFinite(expr))) {
    return true;
  }
  if (typeof (expr) === "string") {
    return !(isKnownIdent(expr, env));
  }
  if (Array.isArray(expr) && (((expr as unknown as readonly unknown[])).at(0) === "quote")) {
    return true;
  }
  return false;
};

/** Whether a TS expression string is a simple integer literal like 0 or -42. */
const isNumberLitStr = (text: unknown): boolean => {
  const digits = ((text as unknown as string)).startsWith("-") ? ((text as unknown as string)).slice(1) : text;
  return (((digits as unknown as string)).length > 0) && (Array.from((digits as unknown as string))).every(((ch: unknown) => ((DIGIT_CHARS as unknown as string)).includes((ch as unknown as string))));
};

/** Whether a TS expression string is a double-quoted literal containing no inner quotes. */
const isSimpleStrLit = (text: unknown): boolean =>
  (((text as unknown as string)).length >= 2) && ((text as unknown as string)).startsWith(("\"" as unknown as string)) && ((text as unknown as string)).endsWith(("\"" as unknown as string)) && !(((((text as unknown as string)).slice(1, ((((text as unknown as string)).length - 1) as unknown as number)) as unknown as string)).includes(("\"" as unknown as string)));

/** Whether a compiled TS expression statically already has the target primitive or array type. */
const alreadyTypedAs = (ts: unknown, ty: unknown): boolean => {
  if (ty === "boolean") {
    return (ts === "true") || (ts === "false") || ((ts as unknown as string)).startsWith("Array.isArray(") || ((ts as unknown as string)).startsWith("Object.hasOwn(") || ((ts as unknown as string)).startsWith("Number.isInteger(") || ((ts as unknown as string)).startsWith("(typeof (") || ((ts as unknown as string)).startsWith("!(");
  }
  if (ty === "number") {
    return isNumberLitStr(ts) || ((ts as unknown as string)).endsWith(".length") || ((ts as unknown as string)).startsWith("Math.") || ((ts as unknown as string)).startsWith("Number(");
  }
  if (ty === "string") {
    return isSimpleStrLit(ts) || ((((ts as unknown as string)).length >= 2) && ((ts as unknown as string)).startsWith("`") && ((ts as unknown as string)).endsWith("`")) || ((ts as unknown as string)).startsWith("String(") || ((ts as unknown as string)).startsWith("JSON.stringify(");
  }
  if (ty === "readonly unknown[]") {
    return ((ts as unknown as string)).startsWith("Object.keys(") || ((ts as unknown as string)).startsWith("Object.values(") || ((ts as unknown as string)).startsWith("Object.entries(") || ((ts as unknown as string)).startsWith("Array.from(");
  }
  return false;
};

/** Whether a variable expression refers to a typed function parameter already assignable to ty. */
const paramMatchesType = (ts: unknown, ty: unknown, env: unknown): boolean => {
  const ptMap = __get(env, "paramTypes", {  });
  const pTy = __get(ptMap, (ts as unknown as string), null);
  if ((pTy) === null) {
    return false;
  }
  return (pTy === ty) || ((ty === "readonly unknown[]") && ((pTy as unknown as string)).endsWith("[]")) || ((ty === "Record<string, unknown>") && (pTy === "Readonly<Record<string, unknown>>"));
};

/** Wraps a TS expression in a type cast when dynamicTypes mode is enabled and not statically typed. */
const asDyn = (ts: unknown, ty: unknown, env: unknown): string =>
  (((__get(env, "dynamicTypes", false) === true) && !(alreadyTypedAs(ts, ty)) && !(paramMatchesType(ts, ty, env)) ? `${"("}${ts}${" as unknown as "}${ty}${")"}` : ts) as unknown as string);

/** Inserts `_` thousands separators into a digit string to match Biome `useNumericSeparators`. */
const groupThousands = (digits: unknown): string => {
  if (((digits as unknown as string)).length <= 3) {
    return ((digits) as unknown as string);
  }
  const split = ((digits as unknown as string)).length - 3;
  return `${groupThousands(((digits as unknown as string)).slice(0, split))}${"_"}${((digits as unknown as string)).slice(split)}`;
};

/** Emits a numeric literal in number or bigint mode. */
const compileNumLit = (val: unknown, env: unknown): string => {
  if ((__get(env, "numericMode", "number") === "bigint") && Number.isInteger(val)) {
    return `${String(val)}${"n"}`;
  }
  if (Number.isInteger(val) && (Math.abs((val as unknown as number)) >= (10_000 as unknown as number)) && (Math.abs((val as unknown as number)) < 1000000000000000)) {
    return `${((val as unknown as number) < 0 ? "-" : "")}${groupThousands(String(Math.abs((val as unknown as number))))}`;
  }
  return JSON.stringify(val);
};

/** Emits a quoted/primitive literal value in TS. */
const compileLit = (val: unknown, env: unknown): string => {
  if ((val) === null) {
    if (__get(env, "nullAsUndefined", false) === true) {
      return "undefined";
    }
    return "null";
  }
  if (typeof (val) === "number" && Number.isFinite(val)) {
    return compileNumLit(val, env);
  }
  return JSON.stringify(val);
};

/** Emits zero-allocation bigint absolute value. */
const compileBigintAbs = (argTs: unknown): string => {
  const clean = stripOuterParens(argTs);
  if (isValidIdent(clean)) {
    return `${"("}${clean}${" < 0n ? -"}${clean}${" : "}${clean}${")"}`;
  }
  return `${"((__v) => (__v < 0n ? -__v : __v))("}${argTs}${")"}`;
};

/** Compiles Pure Lion Core 1-argument stdlib calls into TypeScript. */
const compileUnaryCall = (head: unknown, a: unknown, env: unknown): string | undefined => {
  if (head === "array/head") {
    return `${"("}${asDyn(a, "readonly unknown[]", env)}${")[0]"}`;
  }
  if (head === "array/length") {
    return `${"("}${asDyn(a, "readonly unknown[]", env)}${").length"}`;
  }
  if (head === "array/reverse") {
    return `${"[...("}${asDyn(a, "readonly unknown[]", env)}${")].reverse()"}`;
  }
  if (head === "array/tail") {
    return `${"("}${asDyn(a, "readonly unknown[]", env)}${").slice(1)"}`;
  }
  if (head === "bit/not") {
    return `${"(~("}${a}${"))"}`;
  }
  if (head === "number/absolute") {
    if (__get(env, "numericMode", "number") === "bigint") {
      return compileBigintAbs(a);
    }
    return `${"Math.abs("}${asDyn(a, "number", env)}${")"}`;
  }
  if (head === "number/ceiling") {
    return `${"Math.ceil("}${asDyn(a, "number", env)}${")"}`;
  }
  if (head === "number/floor") {
    return `${"Math.floor("}${asDyn(a, "number", env)}${")"}`;
  }
  if (head === "number/fromString") {
    return `${"Number("}${a}${")"}`;
  }
  if (head === "number/negate") {
    return `${"-("}${asDyn(a, "number", env)}${")"}`;
  }
  if (head === "number/round") {
    return `${"Math.round("}${asDyn(a, "number", env)}${")"}`;
  }
  if (head === "number/toString") {
    return `${"String("}${a}${")"}`;
  }
  return compileUnaryDataCall(head, a, env);
};

/** Compiles 1-argument object/string/value-predicate stdlib calls into TypeScript. */
const compileUnaryDataCall = (head: unknown, a: unknown, env: unknown): string | undefined => {
  if (head === "object/entries") {
    return `${"Object.entries("}${asDyn(a, "Record<string, unknown>", env)}${")"}`;
  }
  if (head === "object/fromEntries") {
    return `${"Object.fromEntries("}${asDyn(a, "readonly (readonly [string, unknown])[]", env)}${")"}`;
  }
  if (head === "object/json-parse") {
    return `${"JSON.parse("}${asDyn(a, "string", env)}${")"}`;
  }
  if (head === "object/json-stringify") {
    return `${"JSON.stringify("}${a}${")"}`;
  }
  if (head === "object/keys") {
    return `${"Object.keys("}${asDyn(a, "Record<string, unknown>", env)}${")"}`;
  }
  if (head === "object/values") {
    return `${"Object.values("}${asDyn(a, "Record<string, unknown>", env)}${")"}`;
  }
  if (head === "string/chars") {
    return `${"Array.from("}${asDyn(a, "string", env)}${")"}`;
  }
  if (head === "string/length") {
    return `${"("}${asDyn(a, "string", env)}${").length"}`;
  }
  if (head === "string/toLowerCase") {
    return `${"("}${asDyn(a, "string", env)}${").toLowerCase()"}`;
  }
  if (head === "string/toUpperCase") {
    return `${"("}${asDyn(a, "string", env)}${").toUpperCase()"}`;
  }
  if (head === "string/trim") {
    return `${"("}${asDyn(a, "string", env)}${").trim()"}`;
  }
  return compileValuePredCall(head, a);
};

/** Compiles 1-argument `value/*?` runtime type predicates. */
const compileValuePredCall = (head: unknown, a: unknown): string | undefined => {
  if (head === "value/array?") {
    return `${"Array.isArray("}${a}${")"}`;
  }
  if (head === "value/boolean?") {
    return `${"(typeof ("}${a}${") === \"boolean\")"}`;
  }
  if (head === "value/function?") {
    return `${"(typeof ("}${a}${") === \"function\")"}`;
  }
  if (head === "value/integer?") {
    return `${"Number.isInteger("}${a}${")"}`;
  }
  if (head === "value/null?") {
    return `${"(("}${a}${") === null)"}`;
  }
  if (head === "value/number?") {
    return `${"(typeof ("}${a}${") === \"number\" && Number.isFinite("}${a}${"))"}`;
  }
  if (head === "value/object?") {
    return `${"(typeof ("}${a}${") === \"object\" && ("}${a}${") !== null && !Array.isArray("}${a}${"))"}`;
  }
  if (head === "value/string?") {
    return `${"(typeof ("}${a}${") === \"string\")"}`;
  }
  if (head === "value/undefined?") {
    return `${"(("}${a}${") === undefined)"}`;
  }
  return undefined;
};

/** Compiles variadic `and` / `or` calls. */
const compileLogical = (op: unknown, args: unknown, env: unknown): string => {
  if (((args as unknown as readonly unknown[])).length === 0) {
    if (op === "&&") {
      return "true";
    }
    return "false";
  }
  if (((args as unknown as readonly unknown[])).length === 1) {
    return compileExpr(((args as unknown as readonly unknown[])).at(0), env);
  }
  return `${"("}${((((args as unknown as readonly unknown[])).map(((a: unknown) => compileExpr(a, env))) as unknown as readonly unknown[])).join(`${" "}${op}${" "}`)}${")"}`;
};

/** Compiles `not` / `boolean/not`, folding `!(a === b)` into `(a !== b)`. */
const compileNot = (args: unknown, env: unknown): string => {
  const inner = ((args as unknown as readonly unknown[])).at(0);
  if (Array.isArray(inner) && (((inner as unknown as readonly unknown[])).length === 3) && ((((inner as unknown as readonly unknown[])).at(0) === "=") || (((inner as unknown as readonly unknown[])).at(0) === "value/equals?") || (((inner as unknown as readonly unknown[])).at(0) === "number/equals?") || (((inner as unknown as readonly unknown[])).at(0) === "string/equals?") || (((inner as unknown as readonly unknown[])).at(0) === "boolean/equals?"))) {
    return `${"("}${compileExpr(((inner as unknown as readonly unknown[])).at(1), env)}${" !== "}${compileExpr(((inner as unknown as readonly unknown[])).at(2), env)}${")"}`;
  }
  return `${"!("}${compileExpr(inner, env)}${")"}`;
};

/** Compiles a 3-argument expression-position `if` form via `compileCondExpr`. */
const compileIfExpr = (args: unknown, env: unknown): string =>
  compileCondExpr([[((args as unknown as readonly unknown[])).at(0), ((args as unknown as readonly unknown[])).at(1)], ["else", ((args as unknown as readonly unknown[])).at(2)]], env);

/** Compiles a `cond` expression into chained ternary expressions. */
const compileCondExpr = (clauses: unknown, env: unknown): string => {
  if (((clauses as unknown as readonly unknown[])).length === 0) {
    return "undefined";
  }
  const first = ((clauses as unknown as readonly unknown[])).at(0);
  const rest = ((clauses as unknown as readonly unknown[])).slice(1);
  if (((first as unknown as readonly unknown[])).at(0) === "else") {
    return compileExpr(((first as unknown as readonly unknown[])).at(1), env);
  }
  const rawTest = compileExpr(((first as unknown as readonly unknown[])).at(0), env);
  const thenExpr = ((first as unknown as readonly unknown[])).at(1);
  const elseTs = (rest).length === 0 ? "undefined" : compileCondExpr(rest, env);
  if (((rest).length > 0) && (thenExpr === true) && (inferExprType(((first as unknown as readonly unknown[])).at(0), env) === "boolean")) {
    if (elseTs === "false") {
      return rawTest;
    }
    return `${"("}${rawTest}${" || "}${elseTs}${")"}`;
  }
  if (((rest).length > 0) && (thenExpr === false) && (inferExprType(((first as unknown as readonly unknown[])).at(0), env) === "boolean")) {
    const negTest = (rawTest).startsWith("!") ? (rawTest).slice(1) : `${"!("}${stripOuterParens(rawTest)}${")"}`;
    if (elseTs === "true") {
      return negTest;
    }
    return `${"("}${negTest}${" && "}${elseTs}${")"}`;
  }
  return `${"("}${((rawTest).startsWith("(yield") ? rawTest : stripOuterParens(rawTest))}${" ? "}${compileExpr(thenExpr, env)}${" : "}${elseTs}${")"}`;
};

/** Returns the TypeScript numeric type name for the active numericMode. */
const numericDynType = (env: unknown): string =>
  __get(env, "numericMode", "number") === "bigint" ? "bigint" : "number";

/** Compiles variadic `number/add` and `number/multiply`. */
const compileVariadicArith = (op: unknown, identity: unknown, args: unknown, env: unknown): string => {
  const numTy = numericDynType(env);
  if (((args as unknown as readonly unknown[])).length === 0) {
    return ((identity) as unknown as string);
  }
  if (((args as unknown as readonly unknown[])).length === 1) {
    return asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), numTy, env);
  }
  return `${"("}${((((args as unknown as readonly unknown[])).map(((a: unknown) => asDyn(compileExpr(a, env), numTy, env))) as unknown as readonly unknown[])).join(`${" "}${op}${" "}`)}${")"}`;
};

/** Casts an array receiver to `readonly unknown[]` for `.includes`/`.indexOf` when the needle is not known to match its element type. */
const asSearchArray = (arrTs: unknown, needleTs: unknown, env: unknown): string => {
  if (__get(env, "dynamicTypes", false) !== true) {
    return ((arrTs) as unknown as string);
  }
  const pTypes = __get(env, "paramTypes", {  });
  const pTy = __get(pTypes, (arrTs as unknown as string), "");
  if (((pTy === "readonly string[]") || (pTy === "string[]")) && !(alreadyTypedAs(needleTs, "string")) && !(paramMatchesType(needleTs, "string", env))) {
    return `${"("}${arrTs}${" as unknown as readonly unknown[])"}`;
  }
  return asDyn(arrTs, "readonly unknown[]", env);
};

/** Compiles 2-arg and 3-arg `object/get` with property-access optimization and `__get` helper in dynamicTypes mode. */
const compileObjectGet = (args: unknown, env: unknown): string => {
  if ((__get(env, "dynamicTypes", false) === true) && (((args as unknown as readonly unknown[])).length >= 3)) {
    return `${(Object.hasOwn((__get(env, "imported", {  }) as unknown as Record<string, unknown>), "ownGet") ? "ownGet(" : "__get(")}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${", "}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(1), env), "string", env)}${", "}${compileExpr(((args as unknown as readonly unknown[])).at(2), env)}${")"}`;
  }
  const obj = asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "Record<string, unknown>", env);
  const key = ((args as unknown as readonly unknown[])).at(1);
  const keyTs = asDyn(compileExpr(key, env), "string", env);
  const access = isStringLitExpr(key, env) && isValidIdent(stringLitVal(key)) ? `${"("}${obj}${")."}${stringLitVal(key)}` : `${"("}${obj}${")["}${keyTs}${"]"}`;
  if (((args as unknown as readonly unknown[])).length >= 3) {
    return `${"(Object.hasOwn("}${obj}${", "}${keyTs}${") ? "}${access}${" : "}${compileExpr(((args as unknown as readonly unknown[])).at(2), env)}${")"}`;
  }
  return access;
};

/** Whether any `cond` branch contains a nested `begin` or `cond`. */
const hasNestedControl = (clauses: unknown): boolean =>
  ((clauses as unknown as readonly unknown[])).some(((c: unknown) => Array.isArray(c) && Array.isArray(((c as unknown as readonly unknown[])).at(1)) && ((((((c as unknown as readonly unknown[])).at(1) as unknown as readonly unknown[])).at(0) === "begin") || (((((c as unknown as readonly unknown[])).at(1) as unknown as readonly unknown[])).at(0) === "cond"))));

/** Formats a single lambda/function-expression parameter. */
const compileLambdaParam = (p: unknown, env: unknown): string => {
  if (Array.isArray(p)) {
    return emitParam(p, env);
  }
  if (__get(env, "dynamicTypes", false) === true) {
    return `${p}${": unknown"}`;
  }
  return ((p) as unknown as string);
};

/** Extends compile env with lambda/function-expression params, optional extra locals, and optional `this`. */
const buildFnEnv = (params: unknown, env: unknown, extraLocals: unknown, includeThis: boolean): Record<string, unknown> => {
  const baseLocals = includeThis ? { ...((__get(env, "locals", {  }) as unknown as Record<string, unknown>)), this: true } : __get(env, "locals", {  });
  const withExtra = ((extraLocals as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, n: unknown) => ({ ...((acc as unknown as Record<string, unknown>)), [(n as unknown as string)]: true })), baseLocals);
  const nextLocals = ((params as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, p: unknown) => ({ ...((acc as unknown as Record<string, unknown>)), [(paramLocalName((Array.isArray(p) ? (((p as unknown as readonly unknown[])).at(0) ?? "") : p)) as unknown as string)]: true })), withExtra);
  const nextParamTypes = ((params as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, p: unknown) => Array.isArray(p) ? { ...((acc as unknown as Record<string, unknown>)), [(paramLocalName((((p as unknown as readonly unknown[])).at(0) ?? "")) as unknown as string)]: (((p as unknown as readonly unknown[])).at(1) ?? "unknown") } : { ...((acc as unknown as Record<string, unknown>)), [(paramLocalName(p) as unknown as string)]: "unknown" }), __get(env, "paramTypes", {  }));
  return { ...(({ ...((env as unknown as Record<string, unknown>)), locals: nextLocals } as unknown as Record<string, unknown>)), paramTypes: nextParamTypes };
};

/** Emits the body of a lambda, async-lambda, fn-expr, or gen-expr. */
const emitFnLikeBody = (kind: unknown, tpStr: unknown, paramList: unknown, retAnn: unknown, body: unknown, bodyEnv: unknown): string => {
  if ((kind === "fn-expr") || (kind === "gen-expr")) {
    const kw = kind === "gen-expr" ? "function*" : "function";
    const stmtTs = emitStmtOrBlockBody(body, bodyEnv, "  ");
    const blockTs = stmtTs !== undefined ? stmtTs : emitStatementReturn(body, bodyEnv, "  ", undefined);
    return `${"("}${kw}${" "}${tpStr}${"("}${paramList}${")"}${retAnn}${" {\n"}${blockTs}${"\n})"}`;
  }
  const asyncPre = kind === "async-lambda" ? "async " : "";
  const stmtTs = emitStmtOrBlockBody(body, bodyEnv, "  ");
  if (stmtTs !== undefined) {
    return `${"("}${asyncPre}${tpStr}${"("}${paramList}${")"}${retAnn}${" => {\n"}${stmtTs}${"\n})"}`;
  }
  if (Array.isArray(body) && (((body as unknown as readonly unknown[])).at(0) === "cond") && ((((body as unknown as readonly unknown[])).length >= 4) || hasNestedControl(((body as unknown as readonly unknown[])).slice(1)))) {
    return `${"("}${asyncPre}${tpStr}${"("}${paramList}${")"}${retAnn}${" => {\n"}${emitCondStatements(((body as unknown as readonly unknown[])).slice(1), bodyEnv, "  ", undefined)}${"\n})"}`;
  }
  const bodyTs = stripOuterParens(compileExpr(body, bodyEnv));
  const safeBody = (bodyTs).startsWith("{") ? `${"("}${bodyTs}${")"}` : bodyTs;
  return `${"("}${asyncPre}${tpStr}${"("}${paramList}${")"}${retAnn}${" => "}${safeBody}${")"}`;
};

/** Compiles lambda, async-lambda, fn-expr, and gen-expr forms into TypeScript. */
const compileFnLike = (kind: unknown, args: unknown, env: unknown): string => {
  const params = ((args as unknown as readonly unknown[])).at(0) ?? [];
  const paramList = ((((params as unknown as readonly unknown[])).map(((p: unknown) => compileLambdaParam(p, env))) as unknown as readonly unknown[])).join(", ");
  const rawRet = ((args as unknown as readonly unknown[])).length >= 3 ? (((args as unknown as readonly unknown[])).at(2) ?? "") : "";
  const hasRet = (typeof (rawRet) === "string") && (((rawRet as unknown as string)).length > 0);
  const extraLocals = (((args as unknown as readonly unknown[])).length >= 4) && Array.isArray(((args as unknown as readonly unknown[])).at(3)) ? (((args as unknown as readonly unknown[])).at(3) ?? []) : [];
  const rawTp = ((args as unknown as readonly unknown[])).length >= 5 ? (((args as unknown as readonly unknown[])).at(4) ?? "") : "";
  const tpStr = (typeof (rawTp) === "string") && (((rawTp as unknown as string)).length > 0) ? `${"<"}${rawTp}${">"}` : "";
  const isFunc = (kind === "fn-expr") || (kind === "gen-expr");
  const nextEnv = buildFnEnv(params, env, extraLocals, isFunc);
  const rawEnv = Object.fromEntries(Object.entries((Object.fromEntries(Object.entries(nextEnv).filter(([__k]) => __k !== "returnType")) as unknown as Record<string, unknown>)).filter(([__k]) => __k !== "returnAsNumber"));
  const bodyEnv = hasRet ? { ...(rawEnv), returnType: rawRet } : rawEnv;
  const retAnn = hasRet ? `${": "}${rawRet}` : "";
  return emitFnLikeBody(kind, tpStr, paramList, retAnn, ((args as unknown as readonly unknown[])).at(1), bodyEnv);
};

/** Compiles a Pure Lion Core `lambda` into a TS arrow function. */
const compileLambda = (args: unknown, env: unknown): string =>
  compileFnLike("lambda", args, env);

/** Compiles multi-argument `array/*` stdlib calls. */
const compileArraySpecial = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if (head === "array/make") {
    return `${"["}${((((args as unknown as readonly unknown[])).map(((a: unknown) => compileExpr(a, env))) as unknown as readonly unknown[])).join(", ")}${"]"}`;
  }
  if (head === "array/at") {
    const arr = asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "readonly unknown[]", env);
    const idx = asDyn(compileExpr(((args as unknown as readonly unknown[])).at(1), env), "number", env);
    if (((args as unknown as readonly unknown[])).length >= 3) {
      return `${"(("}${arr}${").at("}${idx}${") ?? "}${compileExpr(((args as unknown as readonly unknown[])).at(2), env)}${")"}`;
    }
    return `${"("}${arr}${").at("}${idx}${")"}`;
  }
  if (head === "array/concat") {
    if (((args as unknown as readonly unknown[])).length === 0) {
      return "[]";
    }
    return `${"["}${((((args as unknown as readonly unknown[])).flatMap(((a: unknown) => Array.isArray(a) && (((a as unknown as readonly unknown[])).at(0) === "array/make") ? ((((a as unknown as readonly unknown[])).slice(1) as unknown as readonly unknown[])).map(((item: unknown) => compileExpr(item, env))) : [`${"...("}${asDyn(compileExpr(a, env), "readonly unknown[]", env)}${")"}`])) as unknown as readonly unknown[])).join(", ")}${"]"}`;
  }
  if (head === "array/slice") {
    const arr = asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "readonly unknown[]", env);
    const s0 = asDyn(compileExpr(((args as unknown as readonly unknown[])).at(1), env), "number", env);
    if (((args as unknown as readonly unknown[])).length >= 3) {
      return `${"("}${arr}${").slice("}${s0}${", "}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(2), env), "number", env)}${")"}`;
    }
    return `${"("}${arr}${").slice("}${s0}${")"}`;
  }
  if (head === "array/reduce") {
    return `${"("}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "readonly unknown[]", env)}${").reduce"}${(__get(env, "dynamicTypes", false) === true ? "<unknown>" : "")}${"("}${compileExpr(((args as unknown as readonly unknown[])).at(2), env)}${", "}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  if (head === "array/sort") {
    const listTs = asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "readonly unknown[]", env);
    if (((args as unknown as readonly unknown[])).length < 2) {
      return `${"[...("}${listTs}${")].sort()"}`;
    }
    return `${"[...("}${listTs}${")].sort((__a, __b) => { const __before = "}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${"; if (__before(__a, __b)) { return -1; } return __before(__b, __a) ? 1 : 0; })"}`;
  }
  return compileArrayMethod(head, args, env);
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
  ARRAY_METHOD_NAME_TABLE[(head as unknown as string)] ?? "";

/** Compiles 2-arg array method calls. */
const compileArrayMethod = (head: unknown, args: unknown, env: unknown): string | undefined => {
  const method = arrayMethodName(head);
  if (method === "") {
    return undefined;
  }
  const arrRaw = compileExpr(((args as unknown as readonly unknown[])).at(0), env);
  const argRaw = compileExpr(((args as unknown as readonly unknown[])).at(1), env);
  const recv = (method === "includes") || (method === "indexOf") ? asSearchArray(arrRaw, argRaw, env) : asDyn(arrRaw, "readonly unknown[]", env);
  const base = `${"("}${recv}${")."}${method}${"("}${argRaw}${")"}`;
  if ((method === "find") && (((args as unknown as readonly unknown[])).length >= 3)) {
    return `${"("}${base}${" ?? "}${compileExpr(((args as unknown as readonly unknown[])).at(2), env)}${")"}`;
  }
  return base;
};

/** Compiles multi-argument `string/*` stdlib calls. */
const compileStringSpecial = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if (head === "string/concat") {
    return `${"`"}${((((args as unknown as readonly unknown[])).map(((a: unknown) => `${"${"}${compileExpr(a, env)}${"}"}`)) as unknown as readonly unknown[])).join("")}${"`"}`;
  }
  if (head === "string/join") {
    return `${"("}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "readonly unknown[]", env)}${").join("}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(1), env), "string", env)}${")"}`;
  }
  if (head === "string/replaceAll") {
    return `${"("}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "string", env)}${").replaceAll("}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(1), env), "string", env)}${", "}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(2), env), "string", env)}${")"}`;
  }
  if (head === "string/slice") {
    const s = asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "string", env);
    const a0 = asDyn(compileExpr(((args as unknown as readonly unknown[])).at(1), env), "number", env);
    if (((args as unknown as readonly unknown[])).length >= 3) {
      return `${"("}${s}${").slice("}${a0}${", "}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(2), env), "number", env)}${")"}`;
    }
    return `${"("}${s}${").slice("}${a0}${")"}`;
  }
  if ((head === "string/endsWith") || (head === "string/includes") || (head === "string/indexOf") || (head === "string/split") || (head === "string/startsWith")) {
    return `${"("}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "string", env)}${")."}${((head as unknown as string)).slice(7)}${"("}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(1), env), "string", env)}${")"}`;
  }
  return undefined;
};

/** Compiles multi-argument `object/*` stdlib calls. */
const compileObjectSpecial = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if (head === "object/get") {
    return compileObjectGet(args, env);
  }
  if (head === "object/has?") {
    return `${"Object.hasOwn("}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "Record<string, unknown>", env)}${", "}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(1), env), "string", env)}${")"}`;
  }
  if (head === "object/merge") {
    return `${"{ "}${((((args as unknown as readonly unknown[])).map(((a: unknown) => `${"...("}${asDyn(compileExpr(a, env), "Record<string, unknown>", env)}${")"}`)) as unknown as readonly unknown[])).join(", ")}${" }"}`;
  }
  if (head === "object/remove") {
    return `${"Object.fromEntries(Object.entries("}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "Record<string, unknown>", env)}${").filter(([__k]) => __k !== "}${asDyn(compileExpr(((args as unknown as readonly unknown[])).at(1), env), "string", env)}${"))"}`;
  }
  if (head === "object/set") {
    const objTs = asDyn(compileExpr(((args as unknown as readonly unknown[])).at(0), env), "Record<string, unknown>", env);
    const keyExpr = ((args as unknown as readonly unknown[])).at(1);
    const valTs = compileExpr(((args as unknown as readonly unknown[])).at(2), env);
    if (isStringLitExpr(keyExpr, env)) {
      const k = stringLitVal(keyExpr);
      if (isValidIdent(k) && (valTs === k)) {
        return `${"{ ...("}${objTs}${"), "}${k}${" }"}`;
      }
      if (isValidIdent(k)) {
        return `${"{ ...("}${objTs}${"), "}${k}${": "}${valTs}${" }"}`;
      }
      return `${"{ ...("}${objTs}${"), "}${JSON.stringify(k)}${": "}${valTs}${" }"}`;
    }
    return `${"{ ...("}${objTs}${"), ["}${asDyn(compileExpr(keyExpr, env), "string", env)}${"]: "}${valTs}${" }"}`;
  }
  return undefined;
};

/** Compiles number/min or number/max for bigint or number numeric modes. */
const compileMinMax = (cmp: string, fnName: string, args: unknown, env: unknown, isBig: boolean): string =>
  isBig ? `${"((__a, __b) => (__a "}${cmp}${" __b ? __a : __b))("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${", "}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}` : `${"Math."}${fnName}${"("}${((((args as unknown as readonly unknown[])).map(((a: unknown) => inferExprType(a, env) === "number" ? compileExpr(a, env) : asDyn(compileExpr(a, env), "number", env))) as unknown as readonly unknown[])).join(", ")}${")"}`;

/** Compiles variadic number/add, number/multiply, number/min, number/max, and number/power. */
const compileMathSpecial = (head: unknown, args: unknown, env: unknown): string | undefined => {
  const isBig = __get(env, "numericMode", "number") === "bigint";
  if (head === "number/add") {
    return compileVariadicArith("+", (isBig ? "0n" : "0"), args, env);
  }
  if (head === "number/max") {
    return compileMinMax(">", "max", args, env, isBig);
  }
  if (head === "number/min") {
    return compileMinMax("<", "min", args, env, isBig);
  }
  if (head === "number/multiply") {
    return compileVariadicArith("*", (isBig ? "1n" : "1"), args, env);
  }
  if (head === "number/power") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${" ** "}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  return undefined;
};

/** Compiles an expression-position `begin` form. */
const compileBeginExpr = (args: unknown, env: unknown): string => {
  if (((args as unknown as readonly unknown[])).length === 0) {
    return "undefined";
  }
  if (((args as unknown as readonly unknown[])).length === 1) {
    return compileExpr(((args as unknown as readonly unknown[])).at(0), env);
  }
  return `${"(() => {\n"}${emitBlockBody(args, Object.fromEntries(Object.entries((Object.fromEntries(Object.entries((env as unknown as Record<string, unknown>)).filter(([__k]) => __k !== "returnType")) as unknown as Record<string, unknown>)).filter(([__k]) => __k !== "returnAsNumber")), "  ", null)}${"\n})()"}`;
};

/** Compiles core language special forms and variadic math calls. */
const compileCoreSpecial = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if ((head === "and") || (head === "boolean/and")) {
    return compileLogical("&&", args, env);
  }
  if ((head === "or") || (head === "boolean/or")) {
    return compileLogical("||", args, env);
  }
  if ((head === "not") || (head === "boolean/not")) {
    return compileNot(args, env);
  }
  if (head === "boolean/xor") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${" !== "}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  if (head === "cond") {
    return compileCondExpr(args, env);
  }
  if ((head === "if") && (((args as unknown as readonly unknown[])).length === 3)) {
    return compileIfExpr(args, env);
  }
  if (head === "lambda") {
    return compileLambda(args, env);
  }
  if (head === "quote") {
    return compileLit(((args as unknown as readonly unknown[])).at(0), env);
  }
  if (head === "begin") {
    return compileBeginExpr(args, env);
  }
  return compileMathSpecial(head, args, env);
};

/** Compiles mutable Map and WeakMap operations into TypeScript. */
const compileMapCall = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if (head === "map/new") {
    if (((args as unknown as readonly unknown[])).length >= 1) {
      return `${"new Map<"}${(((args as unknown as readonly unknown[])).at(0) ?? "")}${">()"}`;
    }
    return "new Map()";
  }
  if (head === "map/from") {
    if (((args as unknown as readonly unknown[])).length >= 2) {
      return `${"new Map<"}${(((args as unknown as readonly unknown[])).at(1) ?? "")}${">("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
    }
    return `${"new Map("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "map/get") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").get("}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  if (head === "map/set!") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").set("}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${", "}${compileExpr(((args as unknown as readonly unknown[])).at(2), env)}${")"}`;
  }
  if (head === "map/has?") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").has("}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  if (head === "map/delete!") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").delete("}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  return compileMapViewCall(head, args, env);
};

/** Compiles Map view/clear/size and WeakMap calls into TypeScript. */
const compileMapViewCall = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if (head === "map/clear!") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").clear()"}`;
  }
  if (head === "map/size") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").size"}`;
  }
  if (head === "map/keys") {
    return `${"[...("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").keys()]"}`;
  }
  if (head === "map/values") {
    return `${"[...("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").values()]"}`;
  }
  if (head === "map/entries") {
    return `${"[...("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").entries()]"}`;
  }
  if (head === "weakmap/new") {
    if (((args as unknown as readonly unknown[])).length >= 1) {
      return `${"new WeakMap<"}${(((args as unknown as readonly unknown[])).at(0) ?? "")}${">()"}`;
    }
    return "new WeakMap()";
  }
  return undefined;
};

/** Compiles mutable Set and Array mutation operations into TypeScript. */
const compileSetArrayMutCall = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if (head === "set/new") {
    if (((args as unknown as readonly unknown[])).length >= 1) {
      return `${"new Set<"}${(((args as unknown as readonly unknown[])).at(0) ?? "")}${">()"}`;
    }
    return "new Set()";
  }
  if (head === "set/from") {
    if (((args as unknown as readonly unknown[])).length >= 2) {
      return `${"new Set<"}${(((args as unknown as readonly unknown[])).at(1) ?? "")}${">("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
    }
    return `${"new Set("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "set/add!") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").add("}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  if (head === "set/has?") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").has("}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  if (head === "set/delete!") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").delete("}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  if (head === "set/size") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").size"}`;
  }
  if (head === "set/values") {
    return `${"[...("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").values()]"}`;
  }
  if (head === "array/push!") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").push("}${((((((args as unknown as readonly unknown[])).slice(1) as unknown as readonly unknown[])).map(((a: unknown) => compileExpr(a, env))) as unknown as readonly unknown[])).join(", ")}${")"}`;
  }
  if (head === "array/pop!") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${").pop()"}`;
  }
  if (head === "array/set!") {
    return `${"(("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")["}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${"] = "}${compileExpr(((args as unknown as readonly unknown[])).at(2), env)}${")"}`;
  }
  if (head === "array/sort-by") {
    return `${"[...("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")].sort("}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  return undefined;
};

/** Compiles Effect combinator and generator forms into TypeScript. */
const compileEffectCall = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if (head === "effect/gen") {
    return `${"Effect.gen(function* () {\n"}${emitBlockBody(args, Object.fromEntries(Object.entries((env as unknown as Record<string, unknown>)).filter(([__k]) => __k !== "returnType")), "  ", undefined)}${"\n})"}`;
  }
  if (head === "effect/gen-self") {
    return `${"Effect.gen({ self: "}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${" }, function* () {\n"}${emitBlockBody(((args as unknown as readonly unknown[])).slice(1), Object.fromEntries(Object.entries((env as unknown as Record<string, unknown>)).filter(([__k]) => __k !== "returnType")), "  ", undefined)}${"\n})"}`;
  }
  if (head === "yield*") {
    return `${"(yield* "}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "yield") {
    if (((args as unknown as readonly unknown[])).length === 0) {
      return "(yield)";
    }
    return `${"(yield "}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "effect/succeed") {
    return `${"Effect.succeed("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "effect/fail") {
    return `${"Effect.fail("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "effect/map") {
    return `${"Effect.map("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${", "}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  if (head === "effect/flatMap") {
    return `${"Effect.flatMap("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${", "}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  if (head === "effect/forEach") {
    return `${"Effect.forEach("}${((((args as unknown as readonly unknown[])).map(((a: unknown) => compileExpr(a, env))) as unknown as readonly unknown[])).join(", ")}${")"}`;
  }
  if (head === "effect/try") {
    return `${"Effect.try({ catch: "}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${", try: "}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${" })"}`;
  }
  if (head === "effect/sync") {
    return `${"Effect.sync("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "effect/suspend") {
    return `${"Effect.suspend("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "effect/void") {
    return "Effect.void";
  }
  return undefined;
};

/** Escapes backslashes, backticks, template interpolations, NUL, CR, and LF in a template literal chunk. */
const escapeTemplateChunk = (text: unknown): string =>
  ((((((((((((text as unknown as string)).replaceAll("\\", "\\\\") as unknown as string)).replaceAll("`", "\\`") as unknown as string)).replaceAll("${", "\\${") as unknown as string)).replaceAll("\u0000", "\\u0000") as unknown as string)).replaceAll("\r", "\\r") as unknown as string)).replaceAll("\n", "\\n");

/** Compiles a template literal form into a TypeScript backtick string. */
const compileTemplate = (args: unknown, env: unknown): string =>
  `${"`"}${((((args as unknown as readonly unknown[])).map(((part: unknown) => {
  if ((typeof (part) === "string") && !(isKnownIdent(part, env))) {
    return escapeTemplateChunk(part);
  }
  if (Array.isArray(part) && (((part as unknown as readonly unknown[])).at(0) === "quote") && (typeof (((part as unknown as readonly unknown[])).at(1)) === "string")) {
    return escapeTemplateChunk((((part as unknown as readonly unknown[])).at(1) ?? ""));
  }
  return `${"${"}${stripOuterParens(compileExpr(part, env))}${"}"}`;
})) as unknown as readonly unknown[])).join("")}${"`"}`;

/** Formats a key-value entry inside object/spread with shorthand when possible. */
const formatSpreadKv = (k: unknown, valTs: unknown): string =>
  ((isValidIdent(k) && (valTs === k) ? k : `${JSON.stringify(k)}${": "}${valTs}`) as unknown as string);

/** Compiles an object/spread form with spread, conditional when, and kv entries. */
const compileObjectSpread = (entries: unknown, env: unknown): string =>
  `${"{ "}${((((((entries as unknown as readonly unknown[])).map(((entry: unknown) => {
  if (typeof (entry) === "object" && (entry) !== null && !Array.isArray(entry)) {
    return (((Object.entries((entry as unknown as Record<string, unknown>))).map(((pair: unknown) => formatSpreadKv((((pair as unknown as readonly unknown[])).at(0) ?? ""), stripOuterParens(compileExpr(((pair as unknown as readonly unknown[])).at(1), env))))) as unknown as readonly unknown[])).join(", ");
  }
  if (Array.isArray(entry) && (((entry as unknown as readonly unknown[])).length >= 2) && (((entry as unknown as readonly unknown[])).at(0) === "...")) {
    return `${"...("}${compileExpr(((entry as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  if (Array.isArray(entry) && (((entry as unknown as readonly unknown[])).at(0) === "computed") && (((entry as unknown as readonly unknown[])).length === 3)) {
    return `${"["}${stripOuterParens(compileExpr(((entry as unknown as readonly unknown[])).at(1), env))}${"]: "}${stripOuterParens(compileExpr(((entry as unknown as readonly unknown[])).at(2), env))}`;
  }
  if (Array.isArray(entry) && (((entry as unknown as readonly unknown[])).at(0) === "getter") && (((entry as unknown as readonly unknown[])).length === 3)) {
    const bodyForm = ((entry as unknown as readonly unknown[])).at(2);
    const blk = emitStmtOrBlockBody(bodyForm, env, "  ");
    const bodyTs = (blk) === undefined ? emitStatementReturn(bodyForm, env, "  ", null) : blk;
    return `${"get "}${((entry as unknown as readonly unknown[])).at(1)}${"() {\n"}${bodyTs}${"\n}"}`;
  }
  if (Array.isArray(entry) && ((((entry as unknown as readonly unknown[])).at(0) === "when") || (((entry as unknown as readonly unknown[])).at(0) === "unless")) && (((entry as unknown as readonly unknown[])).length === 4)) {
    const condTs = stripOuterParens(compileExpr(((entry as unknown as readonly unknown[])).at(1), env));
    const kvStr = formatSpreadKv((((entry as unknown as readonly unknown[])).at(2) ?? ""), stripOuterParens(compileExpr(((entry as unknown as readonly unknown[])).at(3), env)));
    if (((entry as unknown as readonly unknown[])).at(0) === "unless") {
      return `${"...("}${condTs}${" ? {} : { "}${kvStr}${" })"}`;
    }
    return `${"...("}${condTs}${" ? { "}${kvStr}${" } : {})"}`;
  }
  if (Array.isArray(entry) && ((((entry as unknown as readonly unknown[])).at(0) === "kv") || (((entry as unknown as readonly unknown[])).at(0) === "prop")) && (((entry as unknown as readonly unknown[])).length === 3)) {
    return formatSpreadKv((((entry as unknown as readonly unknown[])).at(1) ?? ""), stripOuterParens(compileExpr(((entry as unknown as readonly unknown[])).at(2), env)));
  }
  return `${"...("}${compileExpr(entry, env)}${")"}`;
})) as unknown as readonly unknown[])).filter(((part: unknown) => ((part as unknown as string)).length > 0)) as unknown as readonly unknown[])).join(", ")}${" }"}`;

/** Formats `obj.prop` without wrapping `super` in parentheses. */
const formatMemberRecv = (objTs: unknown, prop: unknown): string =>
  objTs === "super" ? `${"super."}${prop}` : `${wrapRecv(objTs)}${"."}${prop}`;

/** Compiles TypeScript/JS host interop expressions (as, ??, member access, new, regex, template). */
const compileInteropCall = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if (head === "as") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${" as "}${(((args as unknown as readonly unknown[])).at(1) ?? "")}${")"}`;
  }
  if (head === "??") {
    return ((((((args as unknown as readonly unknown[])).slice(1) as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, item: unknown) => `${"("}${acc}${" ?? "}${compileExpr(item, env)}${")"}`), compileExpr(((args as unknown as readonly unknown[])).at(0), env))) as unknown as string | undefined);
  }
  if (head === "in-op") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${" in "}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${")"}`;
  }
  if (head === "instanceof") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${" instanceof "}${(((args as unknown as readonly unknown[])).at(1) ?? "")}${")"}`;
  }
  if (head === "typeof") {
    return `${"(typeof "}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "new") {
    return `${"new "}${(((args as unknown as readonly unknown[])).at(0) ?? "")}${"("}${((((((args as unknown as readonly unknown[])).slice(1) as unknown as readonly unknown[])).map(((a: unknown) => compileExpr(a, env))) as unknown as readonly unknown[])).join(", ")}${")"}`;
  }
  if (head === "regex") {
    return `${"/"}${(((args as unknown as readonly unknown[])).at(0) ?? "")}${"/"}${(((args as unknown as readonly unknown[])).length >= 2 ? (((args as unknown as readonly unknown[])).at(1) ?? "") : "")}`;
  }
  if (head === ".") {
    return formatMemberRecv(compileExpr(((args as unknown as readonly unknown[])).at(0), env), (((args as unknown as readonly unknown[])).at(1) ?? ""));
  }
  if (head === "?.") {
    return `${wrapRecv(compileExpr(((args as unknown as readonly unknown[])).at(0), env))}${"?."}${(((args as unknown as readonly unknown[])).at(1) ?? "")}`;
  }
  if (head === ".call") {
    return `${formatMemberRecv(compileExpr(((args as unknown as readonly unknown[])).at(0), env), (((args as unknown as readonly unknown[])).at(1) ?? ""))}${"("}${((((((args as unknown as readonly unknown[])).slice(2) as unknown as readonly unknown[])).map(((a: unknown) => compileExpr(a, env))) as unknown as readonly unknown[])).join(", ")}${")"}`;
  }
  return compileExtraInteropCall(head, args, env);
};

/** Compiles indexing, templates, literals, object/spread, and numeric interop forms. */
const compileExtraInteropCall = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if (head === "index") {
    return `${wrapRecv(compileExpr(((args as unknown as readonly unknown[])).at(0), env))}${"["}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${"]"}`;
  }
  if (head === "template") {
    return compileTemplate(args, env);
  }
  if (head === "undefined") {
    return "undefined";
  }
  if (head === "null") {
    return "null";
  }
  if (head === "global") {
    return ((((args as unknown as readonly unknown[])).at(0) ?? "") as unknown as string | undefined);
  }
  if (head === "spread") {
    return `${"...("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "object/spread") {
    return compileObjectSpread(args, env);
  }
  if (head === "bigint/from") {
    return `${"BigInt("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "number/fromBigint") {
    return `${"Number("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "number/isFinite") {
    return `${"Number.isFinite("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "number/isSafeInteger") {
    return `${"Number.isSafeInteger("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  if (head === "func/raise") {
    return `${"((): never => { throw new Error(String("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")); })()"}`;
  }
  return compileV4InteropCall(head, args, env);
};

/** Compiles v4 interop forms (bigint, satisfies, call, call-t, optional calls/index, fn/gen/async-lambda, await). */
const compileV4InteropCall = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if (head === "ts/bigint") {
    return `${(((args as unknown as readonly unknown[])).at(0) ?? "")}${"n"}`;
  }
  if (head === "ts/satisfies") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${" satisfies "}${(((args as unknown as readonly unknown[])).at(1) ?? "")}${")"}`;
  }
  if (head === "ts/call") {
    return `${wrapRecv(compileExpr(((args as unknown as readonly unknown[])).at(0), env))}${"("}${((((((args as unknown as readonly unknown[])).slice(1) as unknown as readonly unknown[])).map(((a: unknown) => compileExpr(a, env))) as unknown as readonly unknown[])).join(", ")}${")"}`;
  }
  if (head === "ts/call-t") {
    return `${stripOuterParens(compileExpr(((args as unknown as readonly unknown[])).at(0), env))}${"<"}${(((args as unknown as readonly unknown[])).at(1) ?? "")}${">("}${((((((args as unknown as readonly unknown[])).slice(2) as unknown as readonly unknown[])).map(((a: unknown) => compileExpr(a, env))) as unknown as readonly unknown[])).join(", ")}${")"}`;
  }
  if (head === "ts/inst") {
    return `${stripOuterParens(compileExpr(((args as unknown as readonly unknown[])).at(0), env))}${"<"}${(((args as unknown as readonly unknown[])).at(1) ?? "")}${">"}`;
  }
  if (head === "ts/opt-call") {
    return `${"("}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")?.("}${((((((args as unknown as readonly unknown[])).slice(1) as unknown as readonly unknown[])).map(((a: unknown) => compileExpr(a, env))) as unknown as readonly unknown[])).join(", ")}${")"}`;
  }
  if (head === "ts/opt-mcall") {
    return `${wrapRecv(compileExpr(((args as unknown as readonly unknown[])).at(0), env))}${"?."}${(((args as unknown as readonly unknown[])).at(1) ?? "")}${"("}${((((((args as unknown as readonly unknown[])).slice(2) as unknown as readonly unknown[])).map(((a: unknown) => compileExpr(a, env))) as unknown as readonly unknown[])).join(", ")}${")"}`;
  }
  if (head === "ts/opt-index") {
    return `${wrapRecv(compileExpr(((args as unknown as readonly unknown[])).at(0), env))}${"?.["}${compileExpr(((args as unknown as readonly unknown[])).at(1), env)}${"]"}`;
  }
  if (head === "ts/async-lambda") {
    return compileFnLike("async-lambda", args, env);
  }
  if (head === "ts/fn") {
    return compileFnLike("fn-expr", args, env);
  }
  if (head === "ts/gen") {
    return compileFnLike("gen-expr", args, env);
  }
  if (head === "ts/await") {
    return `${"(await "}${compileExpr(((args as unknown as readonly unknown[])).at(0), env)}${")"}`;
  }
  return undefined;
};

/** Compiles mutable container, Effect, and host interop calls into TypeScript. */
const compileHostCall = (head: unknown, args: unknown, env: unknown): string | undefined => {
  const mapRes = compileMapCall(head, args, env);
  if (mapRes !== undefined) {
    return mapRes;
  }
  const setRes = compileSetArrayMutCall(head, args, env);
  if (setRes !== undefined) {
    return setRes;
  }
  const effRes = compileEffectCall(head, args, env);
  if (effRes !== undefined) {
    return effRes;
  }
  return compileInteropCall(head, args, env);
};

/** Compiles any Pure Lion Core call form into TypeScript. */
const compileCall = (head: unknown, args: unknown, env: unknown): string => {
  const coreRes = compileCoreSpecial(head, args, env);
  if (coreRes !== undefined) {
    return ((coreRes) as unknown as string);
  }
  const arrRes = compileArraySpecial(head, args, env);
  if (arrRes !== undefined) {
    return ((arrRes) as unknown as string);
  }
  const strRes = compileStringSpecial(head, args, env);
  if (strRes !== undefined) {
    return ((strRes) as unknown as string);
  }
  const objRes = compileObjectSpecial(head, args, env);
  if (objRes !== undefined) {
    return ((objRes) as unknown as string);
  }
  const hostRes = compileHostCall(head, args, env);
  if (hostRes !== undefined) {
    return ((hostRes) as unknown as string);
  }
  return compileFallbackCall(head, args, env);
};

/** Casts a binary operator operand for dynamicTypes based on operator namespace. */
const castBinOperand = (head: unknown, raw: unknown, env: unknown): string => {
  if (((head as unknown as string)).startsWith("number/")) {
    return asDyn(raw, numericDynType(env), env);
  }
  if (((head as unknown as string)).startsWith("string/")) {
    return asDyn(raw, "string", env);
  }
  return ((raw) as unknown as string);
};

/** Coerces one argument of a direct sibling call to its declared parameter type in dynamicTypes mode. */
const coerceDirectArg = (arg: unknown, expected: unknown, env: unknown): string => {
  const compiled = compileExpr(arg, env);
  if ((__get(env, "dynamicTypes", false) !== true) || !((typeof (expected) === "string")) || (expected === "unknown") || ((expected as unknown as string)).includes("=>")) {
    return compiled;
  }
  const inferred = inferExprType(arg, env);
  if ((typeof (inferred) === "string") && returnTypeMatches(inferred, expected)) {
    return compiled;
  }
  return asDyn(compiled, expected, env);
};

/** Compiles arguments of a direct function call with parameter-type coercion. */
const emitDirectArgsLoop = (args: unknown, expectedTys: unknown, __init_idx: number, __init_acc: unknown, env: unknown): readonly string[] => {
  let idx = __init_idx;
  let acc = __init_acc;
  while (true) {
    if (idx >= ((args as unknown as readonly unknown[])).length) {
      return ((acc) as unknown as readonly string[]);
    }
    [idx, acc] = [idx + 1, [...((acc as unknown as readonly unknown[])), coerceDirectArg(((args as unknown as readonly unknown[])).at(idx), (Array.isArray(expectedTys) ? (((expectedTys as unknown as readonly unknown[])).at(idx) ?? null) : null), env)]];
  }
};

/** Emits a direct function call head(arg0, arg1, ...). */
const emitDirectCall = (head: unknown, args: unknown, env: unknown): string => {
  const expectedTys = __get(__get(env, "fnParamTypes", {  }), (head as unknown as string), null);
  return `${head}${"("}${((emitDirectArgsLoop(args, expectedTys, 0, [], env) as unknown as readonly unknown[])).join(", ")}${")"}`;
};

/** Compiles unary, binary, or direct sibling/local/imported function calls. */
const compileFallbackCall = (head: unknown, args: unknown, env: unknown): string => {
  if (((args as unknown as readonly unknown[])).length === 1) {
    const argTs = compileExpr(((args as unknown as readonly unknown[])).at(0), env);
    const uRes = compileUnaryCall(head, argTs, env);
    if (uRes !== undefined) {
      return ((uRes) as unknown as string);
    }
    return emitDirectCall(head, args, env);
  }
  if (((args as unknown as readonly unknown[])).length === 2) {
    const binOp = binaryOpOf(head);
    if (binOp !== undefined) {
      const lhs = castBinOperand(head, compileExpr(((args as unknown as readonly unknown[])).at(0), env), env);
      const rhs = castBinOperand(head, compileExpr(((args as unknown as readonly unknown[])).at(1), env), env);
      return `${"("}${lhs}${" "}${binOp}${" "}${rhs}${")"}`;
    }
    return emitDirectCall(head, args, env);
  }
  return emitDirectCall(head, args, env);
};

/** Compiles any Pure Lion Core expression into a TypeScript expression string. */
export const compileExpr = (expr: unknown, env: unknown): string => {
  if ((expr) === null) {
    return compileLit(null, env);
  }
  if (typeof (expr) === "boolean") {
    return JSON.stringify(expr);
  }
  if (typeof (expr) === "number" && Number.isFinite(expr)) {
    return compileNumLit(expr, env);
  }
  if (typeof (expr) === "string") {
    if (isKnownIdent(expr, env)) {
      return ((expr) as unknown as string);
    }
    return JSON.stringify(expr);
  }
  if (Array.isArray(expr)) {
    return compileCall((((expr as unknown as readonly unknown[])).at(0) ?? ""), ((expr as unknown as readonly unknown[])).slice(1), env);
  }
  if (typeof (expr) === "object" && (expr) !== null && !Array.isArray(expr)) {
    return `${"{ "}${(((Object.entries((expr as unknown as Record<string, unknown>))).map(((entry: unknown) => {
  const k = ((entry as unknown as readonly unknown[])).at(0) ?? "";
  const valTs = compileExpr(((entry as unknown as readonly unknown[])).at(1), env);
  if (isValidIdent(k) && (valTs === k)) {
    return k;
  }
  return `${JSON.stringify(k)}${": "}${valTs}`;
})) as unknown as readonly unknown[])).join(", ")}${" }"}`;
  }
  return "undefined";
};

/** Whether a stripped return expression is an atomic literal already matching returnType. */
const isAtomicReturnOfType = (exprTs: unknown, retType: unknown): boolean =>
  ((retType === "boolean") && ((exprTs === "true") || (exprTs === "false"))) || ((retType === "number") && isNumberLitStr(exprTs)) || ((retType === "string") && isSimpleStrLit(exprTs));

const HEAD_RETURN_TYPE_TABLE: Readonly<Record<string, string | undefined>> = {
  "!=": "boolean",
  "<": "boolean",
  "<=": "boolean",
  "=": "boolean",
  ">": "boolean",
  ">=": "boolean",
  "array/concat": "readonly unknown[]",
  "array/every?": "boolean",
  "array/filter": "readonly unknown[]",
  "array/flat-map": "readonly unknown[]",
  "array/includes?": "boolean",
  "array/indexOf": "number",
  "array/length": "number",
  "array/make": "readonly unknown[]",
  "array/map": "readonly unknown[]",
  "array/slice": "readonly unknown[]",
  "array/some?": "boolean",
  "array/sort": "readonly unknown[]",
  "boolean/equals?": "boolean",
  "boolean/not": "boolean",
  "boolean/xor": "boolean",
  "not": "boolean",
  "number/absolute": "num",
  "number/add": "num",
  "number/ceiling": "num",
  "number/divide": "num",
  "number/equals?": "boolean",
  "number/floor": "num",
  "number/fromString": "number",
  "number/greaterThan": "boolean",
  "number/greaterThanOrEqualTo": "boolean",
  "number/lessThan": "boolean",
  "number/lessThanOrEqualTo": "boolean",
  "number/max": "num",
  "number/min": "num",
  "number/multiply": "num",
  "number/negate": "num",
  "number/power": "num",
  "number/remainder": "num",
  "number/round": "num",
  "number/subtract": "num",
  "number/toString": "string",
  "object/entries": "readonly unknown[]",
  "object/fromEntries": "Record<string, unknown>",
  "object/has?": "boolean",
  "object/json-stringify": "string",
  "object/keys": "readonly unknown[]",
  "object/merge": "Record<string, unknown>",
  "object/remove": "Record<string, unknown>",
  "object/set": "Record<string, unknown>",
  "object/values": "readonly unknown[]",
  "string/chars": "readonly unknown[]",
  "string/concat": "string",
  "string/endsWith": "boolean",
  "string/equals?": "boolean",
  "string/greaterThan": "boolean",
  "string/greaterThanOrEqualTo": "boolean",
  "string/includes": "boolean",
  "string/indexOf": "number",
  "string/join": "string",
  "string/length": "number",
  "string/lessThan": "boolean",
  "string/lessThanOrEqualTo": "boolean",
  "string/replaceAll": "string",
  "string/slice": "string",
  "string/split": "readonly unknown[]",
  "string/startsWith": "boolean",
  "string/toLowerCase": "string",
  "string/toUpperCase": "string",
  "string/trim": "string",
  "value/array?": "boolean",
  "value/boolean?": "boolean",
  "value/equals?": "boolean",
  "value/function?": "boolean",
  "value/integer?": "boolean",
  "value/null?": "boolean",
  "value/number?": "boolean",
  "value/object?": "boolean",
  "value/string?": "boolean",
  "value/undefined?": "boolean",
};

/** Maps Pure Lion Core stdlib heads to their exact TypeScript return type (or `num` for mode-dependent arithmetic). */
const headReturnType = (head: unknown): string | undefined =>
  HEAD_RETURN_TYPE_TABLE[(head as unknown as string)];

/** Extracts primitive return type from a callback parameter type annotation. */
const inferCallbackReturn = (fnTy: unknown): string | undefined => {
  if (((fnTy as unknown as string)).endsWith(") => boolean")) {
    return "boolean";
  }
  if (((fnTy as unknown as string)).endsWith(") => string")) {
    return "string";
  }
  if (((fnTy as unknown as string)).endsWith(") => number")) {
    return "number";
  }
  return undefined;
};

/** Infers the common type of a `cond` expression when all branches agree and end with `else`. */
const inferCondType = (clauses: unknown, env: unknown): string | undefined => {
  const len = ((clauses as unknown as readonly unknown[])).length;
  if (len === 0) {
    return undefined;
  }
  const last = ((clauses as unknown as readonly unknown[])).at(-1);
  const first = ((clauses as unknown as readonly unknown[])).at(0);
  if (!((Array.isArray(last) && (((last as unknown as readonly unknown[])).at(0) === "else") && Array.isArray(first)))) {
    return undefined;
  }
  const firstTy = inferExprType(((first as unknown as readonly unknown[])).at(1), env);
  if ((firstTy !== undefined) && ((clauses as unknown as readonly unknown[])).every(((c: unknown) => Array.isArray(c) && (inferExprType(((c as unknown as readonly unknown[])).at(1), env) === firstTy)))) {
    return firstTy;
  }
  return undefined;
};

/** Infers the TypeScript type of a Pure Lion Core call expression. */
const inferCallType = (head: unknown, args: unknown, env: unknown): string | undefined => {
  if (head === "quote") {
    if (typeof (((args as unknown as readonly unknown[])).at(0)) === "string") {
      return "string";
    }
    if (typeof (((args as unknown as readonly unknown[])).at(0)) === "boolean") {
      return "boolean";
    }
    return undefined;
  }
  if ((head === "and") || (head === "or") || (head === "boolean/and") || (head === "boolean/or")) {
    if (((args as unknown as readonly unknown[])).every(((a: unknown) => inferExprType(a, env) === "boolean"))) {
      return "boolean";
    }
    return undefined;
  }
  if (head === "cond") {
    return inferCondType(args, env);
  }
  const direct = headReturnType(head);
  if (direct !== undefined) {
    if (direct === "num") {
      if (__get(env, "numericMode", "number") === "bigint") {
        return "bigint";
      }
      return "number";
    }
    return direct;
  }
  if (Object.hasOwn((__get(env, "fnReturns", {  }) as unknown as Record<string, unknown>), (head as unknown as string))) {
    return ((__get(__get(env, "fnReturns", {  }), (head as unknown as string), undefined)) as unknown as string | undefined);
  }
  if (Object.hasOwn((__get(env, "paramTypes", {  }) as unknown as Record<string, unknown>), (head as unknown as string))) {
    return inferCallbackReturn(__get(__get(env, "paramTypes", {  }), (head as unknown as string), ""));
  }
  return undefined;
};

/** Statically infers the sound TypeScript type of a Pure Lion Core expression when known. */
const inferExprType = (expr: unknown, env: unknown): string | undefined => {
  if ((expr) === null) {
    if (__get(env, "nullAsUndefined", false) === true) {
      return "undefined";
    }
    return "null";
  }
  if (typeof (expr) === "boolean") {
    return "boolean";
  }
  if (typeof (expr) === "number" && Number.isFinite(expr)) {
    if (__get(env, "numericMode", "number") === "bigint") {
      return "bigint";
    }
    return "number";
  }
  if (typeof (expr) === "string") {
    if (isKnownIdent(expr, env)) {
      return ((__get(__get(env, "paramTypes", {  }), (expr as unknown as string), undefined)) as unknown as string | undefined);
    }
    return "string";
  }
  if (Array.isArray(expr) && (((expr as unknown as readonly unknown[])).length > 0) && (typeof (((expr as unknown as readonly unknown[])).at(0)) === "string")) {
    return inferCallType(((expr as unknown as readonly unknown[])).at(0), ((expr as unknown as readonly unknown[])).slice(1), env);
  }
  return undefined;
};

/** Checks whether an inferred TypeScript type satisfies a function's declared return type. */
const returnTypeMatches = (inferred: unknown, target: unknown): boolean =>
  (inferred === target) || (target === `${inferred}${" | undefined"}`) || ((inferred === "undefined") && ((target as unknown as string)).endsWith(" | undefined"));

/** Coerces bigint returns to JS number or narrows dynamicTypes return types. */
const coerceReturnExpr = (expr: unknown, exprTs: unknown, env: unknown): string => {
  if (__get(env, "returnAsNumber", false) === true) {
    if (isBigintLiteralStr(exprTs)) {
      return ((exprTs as unknown as string)).slice(0, ((((exprTs as unknown as string)).length - 1) as unknown as number));
    }
    return `${"Number("}${exprTs}${")"}`;
  }
  if ((__get(env, "dynamicTypes", false) === true) && Object.hasOwn((env as unknown as Record<string, unknown>), "returnType") && (__get(env, "returnType", "unknown") !== "unknown") && !(((__get(env, "returnType", "unknown") as unknown as string)).includes(" is ")) && !(isAtomicReturnOfType(exprTs, __get(env, "returnType", "unknown"))) && !(paramMatchesType(exprTs, __get(env, "returnType", "unknown"), env))) {
    const ret = __get(env, "returnType", "unknown");
    const inferred = inferExprType(expr, env);
    if ((inferred !== undefined) && returnTypeMatches(inferred, ret)) {
      return ((exprTs) as unknown as string);
    }
    return `${"(("}${exprTs}${") as unknown as "}${ret}${")"}`;
  }
  return ((exprTs) as unknown as string);
};

/** Formats a single tail-call parameter update, using `+=` / `-=` when applicable. */
const emitSingleAssign = (pName: unknown, eText: unknown): string => {
  const addPre = `${pName}${" + "}`;
  const subPre = `${pName}${" - "}`;
  const mulPre = `${pName}${" * "}`;
  const divPre = `${pName}${" / "}`;
  const modPre = `${pName}${" % "}`;
  const ncPre = `${pName}${" ?? "}`;
  const orPre = `${pName}${" || "}`;
  const andPre = `${pName}${" && "}`;
  if (((eText as unknown as string)).startsWith(addPre)) {
    return `${pName}${" += "}${((eText as unknown as string)).slice((addPre).length)}${";"}`;
  }
  if (((eText as unknown as string)).startsWith(subPre)) {
    return `${pName}${" -= "}${((eText as unknown as string)).slice((subPre).length)}${";"}`;
  }
  if (((eText as unknown as string)).startsWith(mulPre)) {
    return `${pName}${" *= "}${((eText as unknown as string)).slice((mulPre).length)}${";"}`;
  }
  if (((eText as unknown as string)).startsWith(divPre)) {
    return `${pName}${" /= "}${((eText as unknown as string)).slice((divPre).length)}${";"}`;
  }
  if (((eText as unknown as string)).startsWith(modPre)) {
    return `${pName}${" %= "}${((eText as unknown as string)).slice((modPre).length)}${";"}`;
  }
  if (((eText as unknown as string)).startsWith(ncPre)) {
    return `${pName}${" ??= "}${((eText as unknown as string)).slice((ncPre).length)}${";"}`;
  }
  if (((eText as unknown as string)).startsWith(orPre)) {
    return `${pName}${" ||= "}${((eText as unknown as string)).slice((orPre).length)}${";"}`;
  }
  if (((eText as unknown as string)).startsWith(andPre)) {
    return `${pName}${" &&= "}${((eText as unknown as string)).slice((andPre).length)}${";"}`;
  }
  return `${pName}${" = "}${eText}${";"}`;
};

/** Emits the variable updates and `continue;` for a self-tail-recursive call. */
const emitTailStep = (callExpr: unknown, env: unknown, indent: unknown, params: unknown): string => {
  const pairs = (((Object.entries((params as unknown as Record<string, unknown>))).map(((entry: unknown) => ({ "exprTs": stripOuterParens(compileExpr(((callExpr as unknown as readonly unknown[])).at(((Number((((entry as unknown as readonly unknown[])).at(0) ?? "0")) + 1) as unknown as number)), env)), "param": (((entry as unknown as readonly unknown[])).at(1) ?? "") }))) as unknown as readonly unknown[])).filter(((p: unknown) => __get(p, "exprTs", "") !== __get(p, "param", "")));
  if ((pairs).length === 1) {
    const only = (pairs).at(0);
    const assign = emitSingleAssign(__get(only, "param", ""), __get(only, "exprTs", ""));
    return `${indent}${assign}${"\n"}${indent}${"continue;"}`;
  }
  const lhs = (((pairs).map(((p: unknown) => __get(p, "param", ""))) as unknown as readonly unknown[])).join(", ");
  const rhs = (((pairs).map(((p: unknown) => __get(p, "exprTs", ""))) as unknown as readonly unknown[])).join(", ");
  return `${indent}${"["}${lhs}${"] = ["}${rhs}${"];\n"}${indent}${"continue;"}`;
};

/** Emits a statement-position return (or tail-call loop step). */
const emitStatementReturn = (expr: unknown, env: unknown, indent: unknown, tailTarget: unknown): string => {
  if (Array.isArray(expr) && (((expr as unknown as readonly unknown[])).at(0) === "begin") && (((expr as unknown as readonly unknown[])).length >= 2)) {
    return emitBlockBody(((expr as unknown as readonly unknown[])).slice(1), env, indent, tailTarget);
  }
  if (Array.isArray(expr) && (((expr as unknown as readonly unknown[])).at(0) === "cond") && (((expr as unknown as readonly unknown[])).length >= 3)) {
    return emitCondStatements(((expr as unknown as readonly unknown[])).slice(1), env, indent, tailTarget);
  }
  if ((typeof (tailTarget) === "object" && (tailTarget) !== null && !Array.isArray(tailTarget)) && Array.isArray(expr) && (((expr as unknown as readonly unknown[])).at(0) === __get(tailTarget, "name", "")) && ((((expr as unknown as readonly unknown[])).length - 1) === ((__get(tailTarget, "params", []) as unknown as readonly unknown[])).length)) {
    return emitTailStep(expr, env, indent, __get(tailTarget, "params", []));
  }
  return `${indent}${"return "}${coerceReturnExpr(expr, stripOuterParens(compileExpr(expr, env)), env)}${";"}`;
};

/** Whether a `cond` clause result is a boolean or null literal safe to merge across consecutive guards. */
const isMergeableCondRhs = (rhs: unknown): boolean =>
  (rhs === false) || (rhs === true) || ((rhs) === null);

/** Collects consecutive `cond` test expressions that share the same mergeable literal result. */
const collectMergedTests = (clauses: unknown, __init_j: number, rhs: unknown, env: unknown, __init_acc: unknown): Record<string, unknown> => {
  let j = __init_j;
  let acc = __init_acc;
  while (true) {
    if (!(((j < ((clauses as unknown as readonly unknown[])).length) && isMergeableCondRhs(rhs)))) {
      return (({ "nextIdx": j, "tests": acc }) as unknown as Record<string, unknown>);
    }
    const next = ((clauses as unknown as readonly unknown[])).at(j);
    if (Array.isArray(next) && (((next as unknown as readonly unknown[])).length === 2) && (((next as unknown as readonly unknown[])).at(0) !== "else") && (((next as unknown as readonly unknown[])).at(1) === rhs)) {
      [j, acc] = [j + 1, [...((acc as unknown as readonly unknown[])), compileExpr(((next as unknown as readonly unknown[])).at(0), env)]];
      continue;
    }
    return (({ "nextIdx": j, "tests": acc }) as unknown as Record<string, unknown>);
  }
};

/** Appends a run of consecutive negated tests to `out`, folding 2+ into De Morgan `!(a && b)`. */
const flushNegRun = (neg: unknown, out: unknown): readonly unknown[] => {
  if (((neg as unknown as readonly unknown[])).length === 0) {
    return ((out) as unknown as readonly unknown[]);
  }
  if (((neg as unknown as readonly unknown[])).length === 1) {
    return [...((out as unknown as readonly unknown[])), ...((neg as unknown as readonly unknown[]))];
  }
  return [...((out as unknown as readonly unknown[])), `${"!("}${((((neg as unknown as readonly unknown[])).map(((t: unknown) => stripOuterParens(stripOuterParens(((t as unknown as string)).slice(1))))) as unknown as readonly unknown[])).join(" && ")}${")"}`];
};

/** Joins merged guard test expressions, applying De Morgan to adjacent negated runs. */
const joinMergedCond = (tests: unknown): string => {
  if (((tests as unknown as readonly unknown[])).length === 1) {
    return stripOuterParens((((tests as unknown as readonly unknown[])).at(0) ?? ""));
  }
  const folded = ((tests as unknown as readonly unknown[])).reduce<unknown>(((st: unknown, t: unknown) => {
  const neg = __get(st, "neg", []);
  const out = __get(st, "out", []);
  if (((t as unknown as string)).startsWith("!")) {
    return { "neg": [...((neg as unknown as readonly unknown[])), t], out };
  }
  return { "neg": [], "out": [...((flushNegRun(neg, out) as unknown as readonly unknown[])), t] };
}), { "neg": [], "out": [] });
  return ((flushNegRun(__get(folded, "neg", []), __get(folded, "out", [])) as unknown as readonly unknown[])).join(" || ");
};

/** Emits merged `if (...) { return ...; }` statements from index `idx` onward. */
const emitCondLoop = (clauses: unknown, __init_idx: unknown, env: unknown, indent: unknown, tailTarget: unknown, __init_acc: unknown): string => {
  let idx = __init_idx;
  let acc = __init_acc;
  while (true) {
    if ((idx as unknown as number) >= ((clauses as unknown as readonly unknown[])).length) {
      return ((acc as unknown as readonly unknown[])).join("\n");
    }
    const clause = ((clauses as unknown as readonly unknown[])).at((idx as unknown as number));
    const testExpr = ((clause as unknown as readonly unknown[])).at(0);
    const rhsExpr = ((clause as unknown as readonly unknown[])).at(1);
    if (testExpr === "else") {
      [idx, acc] = [(idx as unknown as number) + 1, [...((acc as unknown as readonly unknown[])), emitStatementReturn(rhsExpr, env, indent, tailTarget)]];
      continue;
    }
    const merged = collectMergedTests(clauses, ((idx as unknown as number) + 1), rhsExpr, env, [compileExpr(testExpr, env)]);
    const tests = __get(merged, "tests", []);
    const condTs = joinMergedCond(tests);
    const stmt = `${indent}${"if ("}${condTs}${") {\n"}${emitStatementReturn(rhsExpr, env, `${indent}${"  "}`, tailTarget)}${"\n"}${indent}${"}"}`;
    [idx, acc] = [__get(merged, "nextIdx", ((idx as unknown as number) + 1)), [...((acc as unknown as readonly unknown[])), stmt]];
  }
};

/** Emits a sequence of `if (...) { return ...; }` statements for a `cond` form. */
const emitCondStatements = (clauses: unknown, env: unknown, indent: unknown, tailTarget: unknown): string =>
  emitCondLoop(clauses, 0, env, indent, tailTarget, []);

/** Whether a Lion AST form is an explicit statement rather than an implicit return expression. */
const isExplicitStmtForm = (form: unknown): boolean =>
  Array.isArray(form) && ((["if", "while", "for", "for-of", "for-await", "for-range", "switch", "try", "try-finally", "return", "throw", "continue", "break", "set!", "set-prop!", "set-index!", "assign", "block", "stmt", "let-decl", "define-destr", "let-destr"] as unknown as readonly unknown[])).includes((((form as unknown as readonly unknown[])).at(0) ?? ""));

/** Whether a Lion AST form is a local `define`, `let`, `let-decl`, `define-destr`, or `let-destr` binding. */
const isBindingForm = (form: unknown): boolean =>
  Array.isArray(form) && ((((((form as unknown as readonly unknown[])).at(0) === "define") || (((form as unknown as readonly unknown[])).at(0) === "let")) && (typeof (((form as unknown as readonly unknown[])).at(1)) === "string") && ((((form as unknown as readonly unknown[])).length === 3) || (((form as unknown as readonly unknown[])).length === 4))) || ((((form as unknown as readonly unknown[])).at(0) === "let-decl") && (typeof (((form as unknown as readonly unknown[])).at(1)) === "string") && (((form as unknown as readonly unknown[])).length === 3)) || (((((form as unknown as readonly unknown[])).at(0) === "define-destr") || (((form as unknown as readonly unknown[])).at(0) === "let-destr")) && (typeof (((form as unknown as readonly unknown[])).at(1)) === "string") && Array.isArray(((form as unknown as readonly unknown[])).at(2)) && ((((form as unknown as readonly unknown[])).length === 4) || (((form as unknown as readonly unknown[])).length === 5))));

/** True when a function/lambda/method body is any statement, block, or binding form that must compile inside braces. */
const isFnStmtBody = (form: unknown): boolean =>
  isStatementForm(form) || isExplicitStmtForm(form) || isBindingForm(form);

/** Emits a destructuring `const`/`let` binding line and updates block locals. */
const emitDestrBindingStep = (st: unknown, form: unknown, cEnv: unknown, indent: unknown): Record<string, unknown> => {
  const kw = ((form as unknown as readonly unknown[])).at(0) === "let-destr" ? "let" : "const";
  const tyAnn = ((form as unknown as readonly unknown[])).length === 5 ? `${": "}${(((form as unknown as readonly unknown[])).at(4) ?? "")}` : "";
  const line = `${indent}${kw}${" "}${(((form as unknown as readonly unknown[])).at(1) ?? "")}${tyAnn}${" = "}${stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(3), cEnv))}${";"}`;
  const nextLocals = (((((form as unknown as readonly unknown[])).at(2) ?? []) as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, loc: unknown) => typeof (loc) === "string" ? { ...((acc as unknown as Record<string, unknown>)), [(loc as unknown as string)]: true } : acc), __get(cEnv, "locals", {  }));
  return (({ "curEnv": { ...((cEnv as unknown as Record<string, unknown>)), locals: nextLocals }, "lines": [...((__get(st, "lines", []) as unknown as readonly unknown[])), line] }) as unknown as Record<string, unknown>);
};

/** Emits one `const`/`let`/`let-decl`/destructuring binding line and updates the block environment. */
const emitBindingStep = (st: unknown, form: unknown, initEnv: unknown, indent: unknown): Record<string, unknown> => {
  const cEnv = __get(st, "curEnv", initEnv);
  const head = ((form as unknown as readonly unknown[])).at(0);
  if (head === "let-decl") {
    const dName = ((form as unknown as readonly unknown[])).at(1) ?? "";
    const dTy = ((form as unknown as readonly unknown[])).at(2) ?? "unknown";
    return (({ "curEnv": { ...(({ ...((cEnv as unknown as Record<string, unknown>)), locals: { ...((__get(cEnv, "locals", {  }) as unknown as Record<string, unknown>)), [(dName as unknown as string)]: true } } as unknown as Record<string, unknown>)), paramTypes: { ...((__get(cEnv, "paramTypes", {  }) as unknown as Record<string, unknown>)), [(dName as unknown as string)]: dTy } }, "lines": [...((__get(st, "lines", []) as unknown as readonly unknown[])), `${indent}${"let "}${dName}${": "}${dTy}${";"}`] }) as unknown as Record<string, unknown>);
  }
  if ((head === "define-destr") || (head === "let-destr")) {
    return emitDestrBindingStep(st, form, cEnv, indent);
  }
  const varName = ((form as unknown as readonly unknown[])).at(1) ?? "";
  const kw = head === "let" ? "let" : "const";
  const hasTy = ((form as unknown as readonly unknown[])).length === 4;
  const tyAnn = hasTy ? `${": "}${(((form as unknown as readonly unknown[])).at(3) ?? "")}` : "";
  const rhsEnv = isLambdaExpr(((form as unknown as readonly unknown[])).at(2)) ? { ...((cEnv as unknown as Record<string, unknown>)), locals: { ...((__get(cEnv, "locals", {  }) as unknown as Record<string, unknown>)), [(varName as unknown as string)]: true } } : cEnv;
  const line = `${indent}${kw}${" "}${varName}${tyAnn}${" = "}${stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(2), rhsEnv))}${";"}`;
  const nextLocals = { ...((__get(cEnv, "locals", {  }) as unknown as Record<string, unknown>)), [(varName as unknown as string)]: true };
  const valTy = hasTy ? (((form as unknown as readonly unknown[])).at(3) ?? "unknown") : inferExprType(((form as unknown as readonly unknown[])).at(2), cEnv);
  const nextParamTypes = { ...((__get(cEnv, "paramTypes", {  }) as unknown as Record<string, unknown>)), [(varName as unknown as string)]: (valTy === undefined ? "unknown" : valTy) };
  return (({ "curEnv": { ...(({ ...((cEnv as unknown as Record<string, unknown>)), locals: nextLocals } as unknown as Record<string, unknown>)), paramTypes: nextParamTypes }, "lines": [...((__get(st, "lines", []) as unknown as readonly unknown[])), line] }) as unknown as Record<string, unknown>);
};

/** Folds a sequence of binding and statement forms into lines plus updated env. */
const foldStmtForms = (forms: unknown, initEnv: unknown, indent: unknown, tailTarget: unknown): Record<string, unknown> =>
  ((((forms as unknown as readonly unknown[])).reduce<unknown>(((st: unknown, form: unknown) => {
  if (isBindingForm(form)) {
    return emitBindingStep(st, form, initEnv, indent);
  }
  const cEnv = __get(st, "curEnv", initEnv);
  return { "curEnv": cEnv, "lines": [...((__get(st, "lines", []) as unknown as readonly unknown[])), emitStmt(form, cEnv, indent, tailTarget)] };
}), { "curEnv": initEnv, "lines": [] })) as unknown as Record<string, unknown>);

/** Emits a sequence of TypeScript statements joined by newlines. */
const emitStmtSequence = (forms: unknown, initEnv: unknown, indent: unknown, tailTarget: unknown): string =>
  ((__get(foldStmtForms(forms, initEnv, indent, tailTarget), "lines", []) as unknown as readonly unknown[])).join("\n");

/** Unwraps redundant single-element `block` or `begin` wrappers around a statement sequence already enclosed in braces. */
const unwrapBlockForms = (__init_forms: unknown): readonly unknown[] => {
  let forms = __init_forms;
  while (true) {
    if ((((forms as unknown as readonly unknown[])).length === 1) && Array.isArray(((forms as unknown as readonly unknown[])).at(0)) && ((((((forms as unknown as readonly unknown[])).at(0) as unknown as readonly unknown[])).at(0) === "block") || (((((forms as unknown as readonly unknown[])).at(0) as unknown as readonly unknown[])).at(0) === "begin"))) {
      forms = ((((forms as unknown as readonly unknown[])).at(0) as unknown as readonly unknown[])).slice(1);
      continue;
    }
    return ((forms) as unknown as readonly unknown[]);
  }
};

/** Emits either a `begin`/`block` statement sequence or a single statement. */
const emitStmtBlock = (form: unknown, env: unknown, indent: unknown, tailTarget: unknown): string =>
  Array.isArray(form) && ((((form as unknown as readonly unknown[])).at(0) === "begin") || (((form as unknown as readonly unknown[])).at(0) === "block")) ? emitStmtSequence(unwrapBlockForms(((form as unknown as readonly unknown[])).slice(1)), env, indent, tailTarget) : emitStmt(form, env, indent, tailTarget);

/** Emits a TypeScript `return` (or `return yield*`) statement. */
const emitReturnStmt = (form: unknown, env: unknown, indent: unknown): string => {
  if (((form as unknown as readonly unknown[])).length < 2) {
    return `${indent}${"return;"}`;
  }
  const val = ((form as unknown as readonly unknown[])).at(1);
  if (Array.isArray(val) && (((val as unknown as readonly unknown[])).at(0) === "yield*") && (((val as unknown as readonly unknown[])).length === 2)) {
    return `${indent}${"return yield* "}${stripOuterParens(compileExpr(((val as unknown as readonly unknown[])).at(1), env))}${";"}`;
  }
  return `${indent}${"return "}${coerceReturnExpr(val, stripOuterParens(compileExpr(val, env)), env)}${";"}`;
};

/** Emits a TypeScript `if` / `else` statement. */
const emitIfStmt = (form: unknown, env: unknown, indent: unknown, tailTarget: unknown): string => {
  const condTs = stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(1), env));
  const thenTs = emitStmtBlock(((form as unknown as readonly unknown[])).at(2), env, `${indent}${"  "}`, tailTarget);
  if (((form as unknown as readonly unknown[])).length === 4) {
    const elseForm = ((form as unknown as readonly unknown[])).at(3);
    if (Array.isArray(elseForm) && (((elseForm as unknown as readonly unknown[])).at(0) === "if") && ((((elseForm as unknown as readonly unknown[])).length === 3) || (((elseForm as unknown as readonly unknown[])).length === 4))) {
      return `${indent}${"if ("}${condTs}${") {\n"}${thenTs}${"\n"}${indent}${"} else "}${((emitIfStmt(elseForm, env, indent, tailTarget) as unknown as string)).slice(((indent as unknown as string)).length)}`;
    }
    return `${indent}${"if ("}${condTs}${") {\n"}${thenTs}${"\n"}${indent}${"} else {\n"}${emitStmtBlock(elseForm, env, `${indent}${"  "}`, tailTarget)}${"\n"}${indent}${"}"}`;
  }
  return `${indent}${"if ("}${condTs}${") {\n"}${thenTs}${"\n"}${indent}${"}"}`;
};

/** Extends loop locals for a `for-of` binding (destr, array, or plain ident). */
const forOfLocals = (binding: unknown, env: unknown): Record<string, unknown> => {
  if (Array.isArray(binding) && (((binding as unknown as readonly unknown[])).at(0) === "destr") && (((binding as unknown as readonly unknown[])).length >= 3)) {
    return (((((((binding as unknown as readonly unknown[])).at(2) ?? []) as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, n: unknown) => typeof (n) === "string" ? { ...((acc as unknown as Record<string, unknown>)), [(n as unknown as string)]: true } : acc), __get(env, "locals", {  }))) as unknown as Record<string, unknown>);
  }
  if (Array.isArray(binding)) {
    return ((((binding as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, n: unknown) => typeof (n) === "string" ? { ...((acc as unknown as Record<string, unknown>)), [(n as unknown as string)]: true } : acc), __get(env, "locals", {  }))) as unknown as Record<string, unknown>);
  }
  return { ...((__get(env, "locals", {  }) as unknown as Record<string, unknown>)), [(binding as unknown as string)]: true };
};

/** Formats the binding pattern of a `for-of` loop. */
const forOfBindTs = (binding: unknown): string => {
  if (Array.isArray(binding) && (((binding as unknown as readonly unknown[])).at(0) === "destr") && (((binding as unknown as readonly unknown[])).length >= 3)) {
    return ((((binding as unknown as readonly unknown[])).at(1) ?? "") as unknown as string);
  }
  if (Array.isArray(binding)) {
    return `${"["}${((binding as unknown as readonly unknown[])).join(", ")}${"]"}`;
  }
  return ((binding) as unknown as string);
};

/** Emits a TypeScript `for (const ... of ...)` loop statement. */
const emitForOfStmt = (form: unknown, env: unknown, indent: unknown, tailTarget: unknown): string => {
  const binding = ((form as unknown as readonly unknown[])).at(1);
  const loopLocals = forOfLocals(binding, env);
  const bindTs = forOfBindTs(binding);
  const iterTs = stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(2), env));
  const loopEnv = { ...((env as unknown as Record<string, unknown>)), locals: loopLocals };
  return `${indent}${(((form as unknown as readonly unknown[])).at(0) === "for-await" ? "for await (const " : "for (const ")}${bindTs}${" of "}${iterTs}${") {\n"}${emitStmtSequence(unwrapBlockForms(((form as unknown as readonly unknown[])).slice(3)), loopEnv, `${indent}${"  "}`, tailTarget)}${"\n"}${indent}${"}"}`;
};

/** Emits a TypeScript `for (let i = start; i < end; i += 1)` loop statement. */
const emitForRangeStmt = (form: unknown, env: unknown, indent: unknown, tailTarget: unknown): string => {
  const idxVar = ((form as unknown as readonly unknown[])).at(1) ?? "";
  const startTs = stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(2), env));
  const endTs = stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(3), env));
  const loopEnv = { ...((env as unknown as Record<string, unknown>)), locals: { ...((__get(env, "locals", {  }) as unknown as Record<string, unknown>)), [(idxVar as unknown as string)]: true } };
  return `${indent}${"for (let "}${idxVar}${" = "}${startTs}${"; "}${idxVar}${" < "}${endTs}${"; "}${idxVar}${" += 1) {\n"}${emitStmtSequence(unwrapBlockForms(((form as unknown as readonly unknown[])).slice(4)), loopEnv, `${indent}${"  "}`, tailTarget)}${"\n"}${indent}${"}"}`;
};

/** Emits a TypeScript `try { ... } catch (err) { ... }` statement. */
const emitTryStmt = (form: unknown, env: unknown, indent: unknown, tailTarget: unknown): string => {
  const tryTs = emitStmtBlock(((form as unknown as readonly unknown[])).at(1), env, `${indent}${"  "}`, tailTarget);
  const errVar = ((form as unknown as readonly unknown[])).at(2) ?? "";
  const hasErr = ((errVar as unknown as string)).length > 0;
  const catchEnv = hasErr ? { ...((env as unknown as Record<string, unknown>)), locals: { ...((__get(env, "locals", {  }) as unknown as Record<string, unknown>)), [(errVar as unknown as string)]: true } } : env;
  const catchTs = emitStmtBlock(((form as unknown as readonly unknown[])).at(3), catchEnv, `${indent}${"  "}`, tailTarget);
  const catchHead = hasErr ? `${"catch ("}${errVar}${")"}` : "catch";
  const finPart = ((form as unknown as readonly unknown[])).length === 5 ? `${" finally {\n"}${emitStmtBlock(((form as unknown as readonly unknown[])).at(4), env, `${indent}${"  "}`, tailTarget)}${"\n"}${indent}${"}"}` : "";
  return `${indent}${"try {\n"}${tryTs}${"\n"}${indent}${"} "}${catchHead}${" {\n"}${catchTs}${"\n"}${indent}${"}"}${finPart}`;
};

/** Emits the update clause of a general C-style `for` loop. */
const emitForUpdate = (upd: unknown, env: unknown): string => {
  if (((upd) === null) || ((upd) === undefined)) {
    return "";
  }
  if (Array.isArray(upd) && (((upd as unknown as readonly unknown[])).at(0) === "set!") && (((upd as unknown as readonly unknown[])).length === 3)) {
    const s = emitSingleAssign((((upd as unknown as readonly unknown[])).at(1) ?? ""), stripOuterParens(compileExpr(((upd as unknown as readonly unknown[])).at(2), env)));
    return (s).slice(0, (((s).length - 1) as unknown as number));
  }
  if (Array.isArray(upd) && (((upd as unknown as readonly unknown[])).at(0) === "assign") && (((upd as unknown as readonly unknown[])).length === 4)) {
    return `${stripOuterParens(compileExpr(((upd as unknown as readonly unknown[])).at(1), env))}${" "}${(((upd as unknown as readonly unknown[])).at(2) ?? "=")}${" "}${stripOuterParens(compileExpr(((upd as unknown as readonly unknown[])).at(3), env))}`;
  }
  return stripOuterParens(compileExpr(upd, env));
};

/** Emits the init clause of a general C-style `for` loop. */
const emitForInit = (initForm: unknown, isLetInit: boolean, isLetDestr: boolean, env: unknown): string => {
  if (isLetInit) {
    return `${"let "}${(((initForm as unknown as readonly unknown[])).at(1) ?? "")}${(((initForm as unknown as readonly unknown[])).length === 4 ? `${": "}${(((initForm as unknown as readonly unknown[])).at(3) ?? "")}` : "")}${" = "}${stripOuterParens(compileExpr(((initForm as unknown as readonly unknown[])).at(2), env))}`;
  }
  if (isLetDestr) {
    return `${"let "}${(((initForm as unknown as readonly unknown[])).at(1) ?? "")}${(((initForm as unknown as readonly unknown[])).length === 5 ? `${": "}${(((initForm as unknown as readonly unknown[])).at(4) ?? "")}` : "")}${" = "}${stripOuterParens(compileExpr(((initForm as unknown as readonly unknown[])).at(3), env))}`;
  }
  if (((initForm) === null) || ((initForm) === undefined)) {
    return "";
  }
  return stripOuterParens(compileExpr(initForm, env));
};

/** Extends loop locals from a `for` loop initializer. */
const emitForLoopEnv = (initForm: unknown, isLetInit: boolean, isLetDestr: boolean, env: unknown): Record<string, unknown> => {
  if (isLetInit) {
    return { ...((env as unknown as Record<string, unknown>)), locals: { ...((__get(env, "locals", {  }) as unknown as Record<string, unknown>)), [((((initForm as unknown as readonly unknown[])).at(1) ?? "") as unknown as string)]: true } };
  }
  if (isLetDestr) {
    return { ...((env as unknown as Record<string, unknown>)), locals: (((((initForm as unknown as readonly unknown[])).at(2) ?? []) as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, n: unknown) => typeof (n) === "string" ? { ...((acc as unknown as Record<string, unknown>)), [(n as unknown as string)]: true } : acc), __get(env, "locals", {  })) };
  }
  return ((env) as unknown as Record<string, unknown>);
};

/** Emits a general C-style `for (init; cond; update) { ... }` loop statement. */
const emitForStmt = (form: unknown, env: unknown, indent: unknown, tailTarget: unknown): string => {
  const initForm = ((form as unknown as readonly unknown[])).at(1);
  const isLetInit = Array.isArray(initForm) && (((initForm as unknown as readonly unknown[])).at(0) === "let") && (((initForm as unknown as readonly unknown[])).length >= 3);
  const isLetDestr = Array.isArray(initForm) && (((initForm as unknown as readonly unknown[])).at(0) === "let-destr") && (((initForm as unknown as readonly unknown[])).length >= 4) && Array.isArray(((initForm as unknown as readonly unknown[])).at(2));
  const initTs = emitForInit(initForm, isLetInit, isLetDestr, env);
  const loopEnv = emitForLoopEnv(initForm, isLetInit, isLetDestr, env);
  const condForm = ((form as unknown as readonly unknown[])).at(2);
  const condTs = ((condForm) === null) || ((condForm) === undefined) ? "" : stripOuterParens(compileExpr(condForm, loopEnv));
  const updTs = emitForUpdate(((form as unknown as readonly unknown[])).at(3), loopEnv);
  return `${indent}${"for ("}${initTs}${"; "}${condTs}${"; "}${updTs}${") {\n"}${emitStmtSequence(unwrapBlockForms(((form as unknown as readonly unknown[])).slice(4)), loopEnv, `${indent}${"  "}`, tailTarget)}${"\n"}${indent}${"}"}`;
};

/** Emits lines for a single `case` or `default` clause of a `switch` statement. */
const emitSwitchClause = (clause: unknown, env: unknown, innerIndent: unknown, bodyIndent: unknown, tailTarget: unknown): readonly unknown[] => {
  if (!(Array.isArray(clause)) || (((clause as unknown as readonly unknown[])).length < 2)) {
    return [];
  }
  if (((clause as unknown as readonly unknown[])).at(0) === "default") {
    return [`${innerIndent}${"default:"}`, emitStmtSequence(((clause as unknown as readonly unknown[])).slice(1), env, bodyIndent, tailTarget)];
  }
  if ((((clause as unknown as readonly unknown[])).at(0) === "case") && Array.isArray(((clause as unknown as readonly unknown[])).at(1))) {
    return [...(((((((clause as unknown as readonly unknown[])).at(1) ?? []) as unknown as readonly unknown[])).map(((v: unknown) => `${innerIndent}${"case "}${stripOuterParens(compileExpr(v, env))}${":"}`)) as unknown as readonly unknown[])), emitStmtSequence(((clause as unknown as readonly unknown[])).slice(2), env, bodyIndent, tailTarget)];
  }
  return [];
};

/** Emits a TypeScript `switch` statement. */
const emitSwitchStmt = (form: unknown, env: unknown, indent: unknown, tailTarget: unknown): string => {
  const discTs = stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(1), env));
  const innerIndent = `${indent}${"  "}`;
  const bodyIndent = `${indent}${"    "}`;
  const clauseLines = ((((form as unknown as readonly unknown[])).slice(2) as unknown as readonly unknown[])).flatMap(((cl: unknown) => emitSwitchClause(cl, env, innerIndent, bodyIndent, tailTarget)));
  return `${indent}${"switch ("}${discTs}${") {\n"}${(clauseLines).join("\n")}${"\n"}${indent}${"}"}`;
};

/** Emits structured control-flow statements (`if`, `while`, `for`, `for-of`, `for-range`, `switch`, `try`). */
const emitControlStmt = (head: unknown, form: unknown, env: unknown, indent: unknown, tailTarget: unknown): string => {
  if ((head === "if") && ((((form as unknown as readonly unknown[])).length === 3) || (((form as unknown as readonly unknown[])).length === 4))) {
    return emitIfStmt(form, env, indent, tailTarget);
  }
  if ((head === "while") && (((form as unknown as readonly unknown[])).length >= 3)) {
    return `${indent}${"while ("}${stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(1), env))}${") {\n"}${emitStmtSequence(unwrapBlockForms(((form as unknown as readonly unknown[])).slice(2)), env, `${indent}${"  "}`, tailTarget)}${"\n"}${indent}${"}"}`;
  }
  if ((head === "for") && (((form as unknown as readonly unknown[])).length >= 5)) {
    return emitForStmt(form, env, indent, tailTarget);
  }
  if (((head === "for-of") || (head === "for-await")) && (((form as unknown as readonly unknown[])).length >= 4)) {
    return emitForOfStmt(form, env, indent, tailTarget);
  }
  if ((head === "for-range") && (((form as unknown as readonly unknown[])).length >= 5)) {
    return emitForRangeStmt(form, env, indent, tailTarget);
  }
  if ((head === "switch") && (((form as unknown as readonly unknown[])).length >= 3)) {
    return emitSwitchStmt(form, env, indent, tailTarget);
  }
  if ((head === "try") && ((((form as unknown as readonly unknown[])).length === 4) || (((form as unknown as readonly unknown[])).length === 5))) {
    return emitTryStmt(form, env, indent, tailTarget);
  }
  if ((head === "try-finally") && (((form as unknown as readonly unknown[])).length === 3)) {
    return `${indent}${"try {\n"}${emitStmtBlock(((form as unknown as readonly unknown[])).at(1), env, `${indent}${"  "}`, tailTarget)}${"\n"}${indent}${"} finally {\n"}${emitStmtBlock(((form as unknown as readonly unknown[])).at(2), env, `${indent}${"  "}`, tailTarget)}${"\n"}${indent}${"}"}`;
  }
  return `${indent}${stripOuterParens(compileExpr(form, env))}${";"}`;
};

/** Emits assignment statements (`set!`, `set-prop!`, `set-index!`, `assign`) or returns undefined. */
const emitAssignStmt = (head: unknown, form: unknown, env: unknown, indent: unknown): string | undefined => {
  if ((head === "set!") && (typeof (((form as unknown as readonly unknown[])).at(1)) === "string") && (((form as unknown as readonly unknown[])).length === 3)) {
    return `${indent}${emitSingleAssign((((form as unknown as readonly unknown[])).at(1) ?? ""), stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(2), env)))}`;
  }
  if ((head === "set!") && (((form as unknown as readonly unknown[])).length === 3) && Array.isArray(((form as unknown as readonly unknown[])).at(1)) && (((((form as unknown as readonly unknown[])).at(1) as unknown as readonly unknown[])).length === 3) && (((((form as unknown as readonly unknown[])).at(1) as unknown as readonly unknown[])).at(0) === ".")) {
    return `${indent}${wrapRecv(compileExpr(((((form as unknown as readonly unknown[])).at(1) as unknown as readonly unknown[])).at(1), env))}${"."}${(((((form as unknown as readonly unknown[])).at(1) as unknown as readonly unknown[])).at(2) ?? "")}${" = "}${stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(2), env))}${";"}`;
  }
  if ((head === "set!") && (((form as unknown as readonly unknown[])).length === 3) && Array.isArray(((form as unknown as readonly unknown[])).at(1)) && (((((form as unknown as readonly unknown[])).at(1) as unknown as readonly unknown[])).length === 3) && (((((form as unknown as readonly unknown[])).at(1) as unknown as readonly unknown[])).at(0) === "index")) {
    return `${indent}${wrapRecv(compileExpr(((((form as unknown as readonly unknown[])).at(1) as unknown as readonly unknown[])).at(1), env))}${"["}${compileExpr(((((form as unknown as readonly unknown[])).at(1) as unknown as readonly unknown[])).at(2), env)}${"] = "}${stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(2), env))}${";"}`;
  }
  if ((head === "set-prop!") && (((form as unknown as readonly unknown[])).length === 4)) {
    return `${indent}${wrapRecv(compileExpr(((form as unknown as readonly unknown[])).at(1), env))}${"."}${(((form as unknown as readonly unknown[])).at(2) ?? "")}${" = "}${stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(3), env))}${";"}`;
  }
  if ((head === "set-index!") && (((form as unknown as readonly unknown[])).length === 4)) {
    return `${indent}${wrapRecv(compileExpr(((form as unknown as readonly unknown[])).at(1), env))}${"["}${compileExpr(((form as unknown as readonly unknown[])).at(2), env)}${"] = "}${stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(3), env))}${";"}`;
  }
  if ((head === "assign") && (((form as unknown as readonly unknown[])).length === 4)) {
    return `${indent}${stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(1), env))}${" "}${(((form as unknown as readonly unknown[])).at(2) ?? "=")}${" "}${stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(3), env))}${";"}`;
  }
  return undefined;
};

/** Emits a single TypeScript statement from a Lion AST form. */
const emitStmt = (form: unknown, env: unknown, indent: unknown, tailTarget: unknown): string => {
  if (!((Array.isArray(form) && (typeof (((form as unknown as readonly unknown[])).at(0)) === "string")))) {
    return `${indent}${stripOuterParens(compileExpr(form, env))}${";"}`;
  }
  const head = ((form as unknown as readonly unknown[])).at(0) ?? "";
  const assigned = emitAssignStmt(head, form, env, indent);
  if (assigned !== undefined) {
    return ((assigned) as unknown as string);
  }
  if ((head === "block") || (head === "begin")) {
    return `${indent}${"{\n"}${emitStmtSequence(unwrapBlockForms(((form as unknown as readonly unknown[])).slice(1)), env, `${indent}${"  "}`, tailTarget)}${"\n"}${indent}${"}"}`;
  }
  if ((head === "stmt") && (((form as unknown as readonly unknown[])).length === 2)) {
    return `${indent}${stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(1), env))}${";"}`;
  }
  if (head === "return") {
    return emitReturnStmt(form, env, indent);
  }
  if ((head === "throw") && (((form as unknown as readonly unknown[])).length === 2)) {
    return `${indent}${"throw "}${stripOuterParens(compileExpr(((form as unknown as readonly unknown[])).at(1), env))}${";"}`;
  }
  if ((head === "continue") || (head === "break")) {
    return `${indent}${head}${";"}`;
  }
  return emitControlStmt(head, form, env, indent, tailTarget);
};

/** Emits the final binding, statement, or return of a block body. */
const emitLastBlockLine = (lastForm: unknown, endEnv: unknown, indent: unknown, tailTarget: unknown): string => {
  if (isBindingForm(lastForm)) {
    return ((((__get(emitBindingStep({ "curEnv": endEnv, "lines": [] }, lastForm, endEnv, indent), "lines", []) as unknown as readonly unknown[])).at(0) ?? "") as unknown as string);
  }
  if (isExplicitStmtForm(lastForm) || (__get(endEnv, "returnType", "") === "void")) {
    return emitStmt(lastForm, endEnv, indent, tailTarget);
  }
  return emitStatementReturn(lastForm, endEnv, indent, tailTarget);
};

/** Emits a `begin` sequence of local bindings and statements followed by a return or final statement. */
const emitBlockBody = (forms: unknown, initEnv: unknown, indent: unknown, tailTarget: unknown): string => {
  const initForms = ((forms as unknown as readonly unknown[])).slice(0, ((((forms as unknown as readonly unknown[])).length - 1) as unknown as number));
  const lastForm = ((forms as unknown as readonly unknown[])).at(-1);
  const folded = foldStmtForms(initForms, initEnv, indent, tailTarget);
  const endEnv = __get(folded, "curEnv", initEnv);
  const lastLine = emitLastBlockLine(lastForm, endEnv, indent, tailTarget);
  return (([...((__get(folded, "lines", []) as unknown as readonly unknown[])), lastLine] as unknown as readonly unknown[])).join("\n");
};

/** Emits the inner lines for any begin, block, statement, or binding function body, or returns undefined for plain expressions. */
const emitStmtOrBlockBody = (body: unknown, env: unknown, indent: unknown): string | undefined => {
  if (Array.isArray(body) && (((body as unknown as readonly unknown[])).at(0) === "begin")) {
    if (((body as unknown as readonly unknown[])).length >= 2) {
      return emitBlockBody(((body as unknown as readonly unknown[])).slice(1), env, indent, undefined);
    }
    return "";
  }
  if (Array.isArray(body) && (((body as unknown as readonly unknown[])).at(0) === "block")) {
    if (((body as unknown as readonly unknown[])).length >= 2) {
      return emitStmtSequence(unwrapBlockForms(((body as unknown as readonly unknown[])).slice(1)), env, indent, undefined);
    }
    return "";
  }
  if (isFnStmtBody(body)) {
    return emitBlockBody([body], env, indent, undefined);
  }
  return undefined;
};

/** Sums two { tail, nonTail } self-call counts. */
const addCallCounts = (a: unknown, b: unknown): Record<string, unknown> =>
  (({ "nonTail": ((__get(a, "nonTail", 0) as unknown as number) + (__get(b, "nonTail", 0) as unknown as number)), "tail": ((__get(a, "tail", 0) as unknown as number) + (__get(b, "tail", 0) as unknown as number)) }) as unknown as Record<string, unknown>);

/** Counts tail and non-tail recursive calls to `fnName` inside `expr`. */
const countSelfCalls = (expr: unknown, fnName: unknown, inTail: unknown): Record<string, unknown> => {
  if (!(Array.isArray(expr)) || (((expr as unknown as readonly unknown[])).length === 0)) {
    if (typeof (expr) === "object" && (expr) !== null && !Array.isArray(expr)) {
      return (((Object.values((expr as unknown as Record<string, unknown>))).reduce<unknown>(((acc: unknown, v: unknown) => addCallCounts(acc, countSelfCalls(v, fnName, false))), { "nonTail": 0, "tail": 0 })) as unknown as Record<string, unknown>);
    }
    return (({ "nonTail": 0, "tail": 0 }) as unknown as Record<string, unknown>);
  }
  if ((((expr as unknown as readonly unknown[])).at(0) === "quote") || (((expr as unknown as readonly unknown[])).at(0) === "lambda")) {
    return (({ "nonTail": 0, "tail": 0 }) as unknown as Record<string, unknown>);
  }
  if ((((expr as unknown as readonly unknown[])).at(0) === "begin") && (((expr as unknown as readonly unknown[])).length >= 2)) {
    return addCallCounts(((((expr as unknown as readonly unknown[])).slice(1, ((((expr as unknown as readonly unknown[])).length - 1) as unknown as number)) as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, v: unknown) => addCallCounts(acc, countSelfCalls(v, fnName, false))), { "nonTail": 0, "tail": 0 }), countSelfCalls(((expr as unknown as readonly unknown[])).at(-1), fnName, inTail));
  }
  if (((expr as unknown as readonly unknown[])).at(0) === "cond") {
    return ((((((expr as unknown as readonly unknown[])).slice(1) as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, clause: unknown) => addCallCounts(acc, addCallCounts((((clause as unknown as readonly unknown[])).at(0) === "else" ? { "nonTail": 0, "tail": 0 } : countSelfCalls(((clause as unknown as readonly unknown[])).at(0), fnName, false)), countSelfCalls(((clause as unknown as readonly unknown[])).at(1), fnName, inTail)))), { "nonTail": 0, "tail": 0 })) as unknown as Record<string, unknown>);
  }
  return addCallCounts({ "nonTail": ((((expr as unknown as readonly unknown[])).at(0) === fnName) && !(inTail) ? 1 : 0), "tail": ((((expr as unknown as readonly unknown[])).at(0) === fnName) && inTail ? 1 : 0) }, ((((expr as unknown as readonly unknown[])).slice(1) as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, v: unknown) => addCallCounts(acc, countSelfCalls(v, fnName, false))), { "nonTail": 0, "tail": 0 }));
};

/** Returns a set-record of parameters mutated across self-tail calls. */
const collectMutatedTailParams = (__init_expr: unknown, fnName: unknown, params: unknown, mutated: unknown): Record<string, unknown> => {
  let expr = __init_expr;
  while (true) {
    if (!(Array.isArray(expr)) || (((expr as unknown as readonly unknown[])).length === 0)) {
      return ((mutated) as unknown as Record<string, unknown>);
    }
    if ((((expr as unknown as readonly unknown[])).at(0) === fnName) && ((((expr as unknown as readonly unknown[])).length - 1) === ((params as unknown as readonly unknown[])).length)) {
      return (((Object.entries((params as unknown as Record<string, unknown>))).reduce<unknown>(((acc: unknown, entry: unknown) => {
  const pName = ((entry as unknown as readonly unknown[])).at(1) ?? "";
  const argExpr = ((expr as unknown as readonly unknown[])).at(((Number((((entry as unknown as readonly unknown[])).at(0) ?? "0")) + 1) as unknown as number));
  if (argExpr !== pName) {
    return { ...((acc as unknown as Record<string, unknown>)), [(pName as unknown as string)]: true };
  }
  return acc;
}), mutated)) as unknown as Record<string, unknown>);
    }
    if (((expr as unknown as readonly unknown[])).at(0) === "begin") {
      expr = ((expr as unknown as readonly unknown[])).at(-1);
      continue;
    }
    if (((expr as unknown as readonly unknown[])).at(0) === "cond") {
      return ((((((expr as unknown as readonly unknown[])).slice(1) as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, clause: unknown) => collectMutatedTailParams(((clause as unknown as readonly unknown[])).at(1), fnName, params, acc)), mutated)) as unknown as Record<string, unknown>);
    }
    return ((mutated) as unknown as Record<string, unknown>);
  }
};

/** Matches a single string-equality `cond` clause for O(1) table compilation. */
const parseStringMatchClause = (clause: unknown, env: unknown): unknown => {
  if (!(Array.isArray(clause)) || (((clause as unknown as readonly unknown[])).length !== 2)) {
    return undefined;
  }
  const test = ((clause as unknown as readonly unknown[])).at(0);
  const res = ((clause as unknown as readonly unknown[])).at(1);
  if (!(Array.isArray(test)) || (((test as unknown as readonly unknown[])).length !== 3) || !(((((test as unknown as readonly unknown[])).at(0) === "value/equals?") || (((test as unknown as readonly unknown[])).at(0) === "=") || (((test as unknown as readonly unknown[])).at(0) === "string/equals?"))) || !(isPureLitVal(res, env))) {
    return undefined;
  }
  const lhs = ((test as unknown as readonly unknown[])).at(1);
  const rhs = ((test as unknown as readonly unknown[])).at(2);
  const localMap = __get(env, "locals", {  });
  if ((typeof (lhs) === "string") && Object.hasOwn((localMap as unknown as Record<string, unknown>), (lhs as unknown as string)) && isStringLitExpr(rhs, env)) {
    return [lhs, stringLitVal(rhs), res];
  }
  if ((typeof (rhs) === "string") && Object.hasOwn((localMap as unknown as Record<string, unknown>), (rhs as unknown as string)) && isStringLitExpr(lhs, env)) {
    return [rhs, stringLitVal(lhs), res];
  }
  return undefined;
};

/** Detects a string-keyed constant-result `cond` eligible for O(1) lookup table compilation. */
const matchStringTableCond = (clauses: unknown, env: unknown): unknown => {
  if (((clauses as unknown as readonly unknown[])).length < 3) {
    return undefined;
  }
  const last = ((clauses as unknown as readonly unknown[])).at(-1);
  if (!(Array.isArray(last)) || (((last as unknown as readonly unknown[])).at(0) !== "else") || (((last as unknown as readonly unknown[])).length !== 2) || !(isPureLitVal(((last as unknown as readonly unknown[])).at(1), env))) {
    return undefined;
  }
  const parsed = ((((clauses as unknown as readonly unknown[])).slice(0, ((((clauses as unknown as readonly unknown[])).length - 1) as unknown as number)) as unknown as readonly unknown[])).map(((c: unknown) => parseStringMatchClause(c, env)));
  if ((parsed).some(((p: unknown) => p === undefined))) {
    return undefined;
  }
  const keyVar = ((((parsed).at(0) ?? []) as unknown as readonly unknown[])).at(0) ?? "";
  if (!((parsed).every(((p: unknown) => (((p as unknown as readonly unknown[])).at(0) ?? "") === keyVar)))) {
    return undefined;
  }
  return { "fallback": ((last as unknown as readonly unknown[])).at(1), keyVar, "table": (parsed).map(((p: unknown) => [(((p as unknown as readonly unknown[])).at(1) ?? ""), ((p as unknown as readonly unknown[])).at(2)])) };
};

/** Emits an O(1) lookup table + wrapper function. */
const emitTableFunction = (fn: unknown, matched: unknown, header: unknown, env: unknown): string => {
  const tName = tableConstName(__get(fn, "name", ""));
  const sortedRows = [...((__get(matched, "table", []) as unknown as readonly unknown[]))].sort((__a, __b) => { const __before = ((a: unknown, b: unknown) => ((((a as unknown as readonly unknown[])).at(0) ?? "") as unknown as string) < ((((b as unknown as readonly unknown[])).at(0) ?? "") as unknown as string)); if (__before(__a, __b)) { return -1; } return __before(__b, __a) ? 1 : 0; });
  const rowsTs = (((sortedRows).map(((r: unknown) => `${"  "}${JSON.stringify((((r as unknown as readonly unknown[])).at(0) ?? ""))}${": "}${compileExpr(((r as unknown as readonly unknown[])).at(1), env)}${","}`)) as unknown as readonly unknown[])).join("\n");
  const fbTs = compileExpr(__get(matched, "fallback", null), env);
  const kVar = asDyn(__get(matched, "keyVar", ""), "string", env);
  const lookup = fbTs === "undefined" ? `${tName}${"["}${kVar}${"]"}` : `${tName}${"["}${kVar}${"] ?? "}${fbTs}`;
  return `${"const "}${tName}${": Readonly<Record<string, "}${__get(fn, "returns", "unknown")}${">> = {\n"}${rowsTs}${"\n};\n\n"}${header}${"\n  "}${lookup}${";"}`;
};

/** Emits a zero-allocation `while (true)` loop for a self-tail-recursive function. */
const emitTailRecursiveFunction = (fn: unknown, env: unknown): string => {
  const fnName = __get(fn, "name", "");
  const fnParams = __get(fn, "params", []);
  const paramNames = ((fnParams as unknown as readonly unknown[])).map(((p: unknown) => ((p as unknown as readonly unknown[])).at(0) ?? ""));
  const mutated = collectMutatedTailParams(__get(fn, "body", null), fnName, paramNames, {  });
  const paramsTs = ((((fnParams as unknown as readonly unknown[])).map(((p: unknown) => {
  const pName = ((p as unknown as readonly unknown[])).at(0) ?? "";
  const pType = ((p as unknown as readonly unknown[])).at(1) ?? "unknown";
  if (Object.hasOwn(mutated, (pName as unknown as string))) {
    return `${"__init_"}${pName}${": "}${pType}`;
  }
  return `${pName}${": "}${pType}`;
})) as unknown as readonly unknown[])).join(", ");
  const exp = __get(fn, "export", true) === false ? "" : "export ";
  const docStr = Object.hasOwn((fn as unknown as Record<string, unknown>), "doc") ? `${"/** "}${escapeJsDoc((__get(fn, "doc", "") as unknown as string))}${" */\n"}` : "";
  const tpStr = Object.hasOwn((fn as unknown as Record<string, unknown>), "typeParams") ? `${"<"}${__get(fn, "typeParams", "")}${">"}` : "";
  const header = `${docStr}${exp}${"const "}${fnName}${" = "}${tpStr}${"("}${paramsTs}${"): "}${__get(fn, "returns", "unknown")}${" =>"}`;
  const initLets = (((paramNames).filter(((p: unknown) => Object.hasOwn(mutated, (p as unknown as string)))) as unknown as readonly unknown[])).map(((p: unknown) => `${"  let "}${p}${" = __init_"}${p}${";"}`));
  const rawBody = emitStatementReturn(__get(fn, "body", null), env, "    ", { "name": fnName, "params": paramNames });
  const loopBody = (rawBody).endsWith("\n    continue;") ? (rawBody).slice(0, (((rawBody).length - 14) as unknown as number)) : rawBody;
  return (([`${header}${" {"}`, ...(initLets), "  while (true) {", loopBody, "  }", "};"] as unknown as readonly unknown[])).join("\n");
};

/** Strips leading `...` rest and trailing `?` optional markers from a parameter name. */
const paramLocalName = (raw: unknown): string => {
  const noRest = ((raw as unknown as string)).startsWith("...") ? ((raw as unknown as string)).slice(3) : raw;
  if (((noRest as unknown as string)).endsWith("?")) {
    return ((noRest as unknown as string)).slice(0, ((((noRest as unknown as string)).length - 1) as unknown as number));
  }
  return ((noRest) as unknown as string);
};

/** Emits a single TypeScript parameter with optional default value. */
const emitParam = (p: unknown, env: unknown): string => {
  const pName = ((p as unknown as readonly unknown[])).at(0) ?? "";
  const pType = ((p as unknown as readonly unknown[])).at(1) ?? "unknown";
  if (((p as unknown as readonly unknown[])).length === 3) {
    const defTs = stripOuterParens(compileExpr(((p as unknown as readonly unknown[])).at(2), env));
    if ((pType === "") || isAtomicReturnOfType(defTs, pType)) {
      return `${pName}${" = "}${defTs}`;
    }
    return `${pName}${": "}${pType}${" = "}${defTs}`;
  }
  if (pType === "") {
    return ((pName) as unknown as string);
  }
  return `${pName}${": "}${pType}`;
};

/** Builds the JSDoc + export + signature header for a compiled function. */
const emitFunctionHeader = (fn: unknown, fnParams: unknown, env: unknown): string => {
  const paramsTs = ((((fnParams as unknown as readonly unknown[])).map(((p: unknown) => emitParam(p, env))) as unknown as readonly unknown[])).join(", ");
  const exp = __get(fn, "export", true) === false ? "" : "export ";
  const docStr = Object.hasOwn((fn as unknown as Record<string, unknown>), "doc") ? `${"/** "}${escapeJsDoc((__get(fn, "doc", "") as unknown as string))}${" */\n"}` : "";
  const tpStr = Object.hasOwn((fn as unknown as Record<string, unknown>), "typeParams") ? `${"<"}${__get(fn, "typeParams", "")}${">"}` : "";
  const asyncPre = __get(fn, "async", false) === true ? "async " : "";
  const fnRet = __get(fn, "returns", "unknown");
  const retAnn = fnRet === "" ? "" : `${": "}${fnRet}`;
  return `${docStr}${exp}${"const "}${__get(fn, "name", "")}${" = "}${asyncPre}${tpStr}${"("}${paramsTs}${")"}${retAnn}${" =>"}`;
};

/** Checks whether remaining cond clauses form a flat boolean expression. */
const isFlatBoolCondLoop = (clauses: unknown, __init_idx: number, env: unknown): boolean => {
  let idx = __init_idx;
  while (true) {
    if (idx >= ((clauses as unknown as readonly unknown[])).length) {
      return false;
    }
    const clause = ((clauses as unknown as readonly unknown[])).at(idx);
    if (!(Array.isArray(clause)) || (((clause as unknown as readonly unknown[])).length !== 2)) {
      return false;
    }
    if (((clause as unknown as readonly unknown[])).at(0) === "else") {
      return (idx === (((clauses as unknown as readonly unknown[])).length - 1)) && (inferExprType(((clause as unknown as readonly unknown[])).at(1), env) === "boolean");
    }
    if (((((clause as unknown as readonly unknown[])).at(1) !== true) && (((clause as unknown as readonly unknown[])).at(1) !== false)) || (inferExprType(((clause as unknown as readonly unknown[])).at(0), env) !== "boolean")) {
      return false;
    }
    idx += 1;
  }
};

/** True when a cond has >= 2 flat clauses whose non-else results are boolean literals and else result is boolean. */
const isFlatBoolCond = (clauses: unknown, env: unknown): boolean =>
  !((((clauses as unknown as readonly unknown[])).length < 2) || hasNestedControl(clauses)) && isFlatBoolCondLoop(clauses, 0, env);

/** Emits a top-level `cond` function as O(1) lookup table, `if`-chain, or ternary. */
const emitCondFunction = (fn: unknown, fnBody: unknown, header: unknown, env: unknown): string => {
  const clauses = ((fnBody as unknown as readonly unknown[])).slice(1);
  const matched = matchStringTableCond(clauses, env);
  if (matched !== undefined) {
    return emitTableFunction(fn, matched, header, env);
  }
  if (((((fnBody as unknown as readonly unknown[])).length >= 4) || hasNestedControl(clauses)) && !(isFlatBoolCond(clauses, env))) {
    return `${header}${" {\n"}${emitCondStatements(clauses, env, "  ", undefined)}${"\n};"}`;
  }
  const exprTs = coerceReturnExpr(fnBody, stripOuterParens(compileExpr(fnBody, env)), env);
  return `${header}${"\n  "}${exprTs}${";"}`;
};

/** Emits a `function` or `function*` declaration. */
const emitFuncDecl = (fn: unknown, fnParams: unknown, fnBody: unknown, env: unknown): string => {
  const paramsTs = ((((fnParams as unknown as readonly unknown[])).map(((p: unknown) => emitParam(p, env))) as unknown as readonly unknown[])).join(", ");
  const exp = __get(fn, "export", true) === false ? "" : "export ";
  const docStr = Object.hasOwn((fn as unknown as Record<string, unknown>), "doc") ? `${"/** "}${escapeJsDoc((__get(fn, "doc", "") as unknown as string))}${" */\n"}` : "";
  const tpStr = Object.hasOwn((fn as unknown as Record<string, unknown>), "typeParams") ? `${"<"}${__get(fn, "typeParams", "")}${">"}` : "";
  const asyncKw = __get(fn, "async", false) === true ? "async " : "";
  const star = __get(fn, "generator", false) === true ? "*" : "";
  const stmtTs = emitStmtOrBlockBody(fnBody, env, "  ");
  const bodyTs = stmtTs !== undefined ? stmtTs : emitStatementReturn(fnBody, env, "  ", undefined);
  const fnRet = __get(fn, "returns", "unknown");
  const retAnn = fnRet === "" ? "" : `${": "}${fnRet}`;
  return `${docStr}${exp}${asyncKw}${"function"}${star}${" "}${__get(fn, "name", "")}${tpStr}${"("}${paramsTs}${")"}${retAnn}${" {\n"}${bodyTs}${"\n}"}`;
};

/** Compiles a single `LionFunctionSpec` into a TypeScript declaration. */
const emitFunction = (fn: unknown, siblings: unknown, imported: unknown, modNumMode: unknown, dynTypes: unknown, fnReturns: unknown, fnParamTypes: unknown): string => {
  const numMode = __get(fn, "numericMode", modNumMode);
  const fnParams = __get(fn, "params", []);
  const paramLocals = ((fnParams as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, p: unknown) => ({ ...((acc as unknown as Record<string, unknown>)), [(paramLocalName((((p as unknown as readonly unknown[])).at(0) ?? "")) as unknown as string)]: true })), {  });
  const locals = ((__get(fn, "localNames", []) as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, n: unknown) => ({ ...((acc as unknown as Record<string, unknown>)), [(n as unknown as string)]: true })), paramLocals);
  const paramTypes = ((fnParams as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, p: unknown) => ({ ...((acc as unknown as Record<string, unknown>)), [(paramLocalName((((p as unknown as readonly unknown[])).at(0) ?? "")) as unknown as string)]: (((p as unknown as readonly unknown[])).at(1) ?? "unknown") })), {  });
  const env = { "dynamicTypes": dynTypes, fnParamTypes, fnReturns, imported, locals, "nullAsUndefined": (__get(fn, "nullAsUndefined", false) === true), "numericMode": numMode, paramTypes, "returnAsNumber": ((numMode === "bigint") && (__get(fn, "returns", "") === "number")), "returnType": __get(fn, "returns", "unknown"), siblings };
  const fnBody = __get(fn, "body", undefined);
  if ((__get(fn, "generator", false) === true) || (__get(fn, "functionDecl", false) === true)) {
    return emitFuncDecl(fn, fnParams, fnBody, env);
  }
  const fnName = __get(fn, "name", "");
  const calls = countSelfCalls(fnBody, fnName, true);
  if (((__get(calls, "tail", 0) as unknown as number) > 0) && (__get(calls, "nonTail", 0) === 0)) {
    return emitTailRecursiveFunction(fn, env);
  }
  const header = emitFunctionHeader(fn, fnParams, env);
  if (Array.isArray(fnBody) && (((fnBody as unknown as readonly unknown[])).at(0) === "cond")) {
    return emitCondFunction(fn, fnBody, header, env);
  }
  const stmtTs = emitStmtOrBlockBody(fnBody, env, "  ");
  if (stmtTs !== undefined) {
    return `${header}${" {\n"}${stmtTs}${"\n};"}`;
  }
  const exprTs = coerceReturnExpr(fnBody, stripOuterParens(compileExpr(fnBody, env)), env);
  const safeExpr = (exprTs).startsWith("{") ? `${"("}${exprTs}${")"}` : exprTs;
  return `${header}${"\n  "}${safeExpr}${";"}`;
};

/** Reads the sort key of an import specifier entry. */
const keyOfEntry = (entry: unknown): string =>
  ((__get(entry, "key", "")) as unknown as string);

/** Extracts the local binding name from an import specifier (handling `a as b`). */
const importLocalName = (specStr: unknown): string => {
  const at = ((specStr as unknown as string)).indexOf(" as ");
  if (at >= 0) {
    return ((specStr as unknown as string)).slice(((at + 4) as unknown as number));
  }
  return ((specStr) as unknown as string);
};

/** Case-insensitive import key ordering matching Biome organizeImports. */
const importKeyBefore = (a: unknown, b: unknown): boolean => {
  const al = ((a as unknown as string)).toLowerCase();
  const bl = ((b as unknown as string)).toLowerCase();
  if (al !== bl) {
    return al < bl;
  }
  return (a as unknown as string) < (b as unknown as string);
};

/** Emits a Biome-sorted TypeScript import or re-export declaration. An import that names nothing is a side-effect import, `import "x";`, which bundlers keep: `import {  } from "x"` they drop. */
const emitImportOrExportLine = (keyword: unknown, imp: unknown): string => {
  const defName = keyword === "import" ? __get(imp, "defaultName", "") : "";
  const vNames = __get(imp, "names", []);
  const tNames = __get(imp, "typeNames", []);
  const fromStr = JSON.stringify(__get(imp, "from", ""));
  if ((((defName as unknown as string)).length === 0) && (((vNames as unknown as readonly unknown[])).length === 0) && (((tNames as unknown as readonly unknown[])).length === 0)) {
    return `${keyword}${" "}${fromStr}${";"}`;
  }
  if ((((defName as unknown as string)).length > 0) && (((vNames as unknown as readonly unknown[])).length === 0) && (((tNames as unknown as readonly unknown[])).length === 0)) {
    return `${keyword}${" "}${defName}${" from "}${fromStr}${";"}`;
  }
  if ((((defName as unknown as string)).length === 0) && (((vNames as unknown as readonly unknown[])).length === 0) && (((tNames as unknown as readonly unknown[])).length > 0)) {
    return `${keyword}${" type { "}${(([...((tNames as unknown as readonly unknown[]))].sort((__a, __b) => { const __before = ((a: unknown, b: unknown) => importKeyBefore(a, b)); if (__before(__a, __b)) { return -1; } return __before(__b, __a) ? 1 : 0; }) as unknown as readonly unknown[])).join(", ")}${" } from "}${fromStr}${";"}`;
  }
  const entries = [...(([...((((vNames as unknown as readonly unknown[])).map(((n: unknown) => ({ "key": n, "text": n }))) as unknown as readonly unknown[])), ...((((tNames as unknown as readonly unknown[])).map(((t: unknown) => ({ "key": t, "text": `${"type "}${t}` }))) as unknown as readonly unknown[]))] as unknown as readonly unknown[]))].sort((__a, __b) => { const __before = ((a: unknown, b: unknown) => importKeyBefore(keyOfEntry(a), keyOfEntry(b))); if (__before(__a, __b)) { return -1; } return __before(__b, __a) ? 1 : 0; });
  const defPrefix = ((defName as unknown as string)).length > 0 ? `${defName}${", "}` : "";
  return `${keyword}${" "}${defPrefix}${"{ "}${(((entries).map(((e: unknown) => __get(e, "text", ""))) as unknown as readonly unknown[])).join(", ")}${" } from "}${fromStr}${";"}`;
};

/** Emits a Biome-sorted TypeScript import declaration. */
const emitImportLine = (imp: unknown): string =>
  emitImportOrExportLine("import", imp);

/** Emits a Biome-sorted TypeScript re-export declaration. */
const emitReExportLine = (re: unknown): string =>
  emitImportOrExportLine("export", re);

/** Emits a module-level constant declaration. */
const emitConstant = (c: unknown, siblings: unknown, imported: unknown, modNumMode: unknown): string => {
  const env = { "dynamicTypes": false, imported, "locals": {  }, "nullAsUndefined": false, "numericMode": __get(c, "numericMode", modNumMode), siblings };
  const exp = __get(c, "export", true) === false ? "" : "export ";
  const docStr = Object.hasOwn((c as unknown as Record<string, unknown>), "doc") ? `${"/** "}${escapeJsDoc((__get(c, "doc", "") as unknown as string))}${" */\n"}` : "";
  const kw = __get(c, "mutable", false) === true ? "let" : "const";
  const typeAnn = Object.hasOwn((c as unknown as Record<string, unknown>), "type") ? `${": "}${__get(c, "type", "")}` : "";
  if (!(Object.hasOwn((c as unknown as Record<string, unknown>), "value"))) {
    return `${docStr}${exp}${kw}${" "}${__get(c, "name", "")}${typeAnn}${";"}`;
  }
  return `${docStr}${exp}${kw}${" "}${__get(c, "name", "")}${typeAnn}${" = "}${stripOuterParens(compileExpr(__get(c, "value", null), env))}${";"}`;
};

/** Emits a single field declaration inside a TypeScript class. */
const emitClassField = (f: unknown, env: unknown): string => {
  const docStr = Object.hasOwn((f as unknown as Record<string, unknown>), "doc") ? `${"  /** "}${escapeJsDoc((__get(f, "doc", "") as unknown as string))}${" */\n"}` : "";
  const mods = Object.hasOwn((f as unknown as Record<string, unknown>), "modifiers") ? `${__get(f, "modifiers", "")}${" "}` : "";
  const opt = __get(f, "optional", false) === true ? "?" : "";
  const typeAnn = Object.hasOwn((f as unknown as Record<string, unknown>), "type") ? `${": "}${__get(f, "type", "")}` : "";
  const initPart = Object.hasOwn((f as unknown as Record<string, unknown>), "init") ? `${" = "}${stripOuterParens(compileExpr(__get(f, "init", null), env))}` : "";
  return `${docStr}${"  "}${mods}${__get(f, "name", "")}${opt}${typeAnn}${initPart}${";"}`;
};

/** Formats a class constructor, getter, setter, or method signature. */
const emitMethodSig = (m: unknown, paramsTs: unknown): string => {
  const mods = Object.hasOwn((m as unknown as Record<string, unknown>), "modifiers") ? `${__get(m, "modifiers", "")}${" "}` : "";
  const retAnn = Object.hasOwn((m as unknown as Record<string, unknown>), "returns") ? `${": "}${__get(m, "returns", "")}` : "";
  const mKind = __get(m, "kind", "method");
  if (mKind === "constructor") {
    return `${mods}${"constructor("}${paramsTs}${")"}`;
  }
  if (mKind === "get") {
    return `${mods}${"get "}${__get(m, "name", "")}${"()"}${retAnn}`;
  }
  if (mKind === "set") {
    return `${mods}${"set "}${__get(m, "name", "")}${"("}${paramsTs}${")"}`;
  }
  if (mKind === "method") {
    const tpStr = Object.hasOwn((m as unknown as Record<string, unknown>), "typeParams") ? `${"<"}${__get(m, "typeParams", "")}${">"}` : "";
    const asyncKw = __get(m, "async", false) === true ? "async " : "";
    const star = __get(m, "generator", false) === true ? "*" : "";
    return `${mods}${asyncKw}${star}${__get(m, "name", "")}${tpStr}${"("}${paramsTs}${")"}${retAnn}`;
  }
  return ((((): never => { throw new Error(String(`${"Invalid classMethod.kind "}${JSON.stringify(mKind)}${" on "}${JSON.stringify(__get(m, "name", ""))}${" (allowed: constructor, get, method, set)"}`)); })()) as unknown as string);
};

/** Attaches returnType to a class method compile environment. */
const attachMethodReturn = (envBase: unknown, m: unknown, isVoid: boolean): Record<string, unknown> => {
  if (isVoid) {
    return { ...((envBase as unknown as Record<string, unknown>)), returnType: "void" };
  }
  if (Object.hasOwn((m as unknown as Record<string, unknown>), "returns")) {
    return { ...((envBase as unknown as Record<string, unknown>)), returnType: __get(m, "returns", "unknown") };
  }
  return ((envBase) as unknown as Record<string, unknown>);
};

/** Emits the indented body of a class constructor, getter, setter, or method. */
const emitMethodBody = (mBody: unknown, env: unknown, isVoid: boolean): string => {
  const stmtTs = emitStmtOrBlockBody(mBody, env, "    ");
  if (stmtTs !== undefined) {
    return ((stmtTs) as unknown as string);
  }
  if (isVoid) {
    return emitStmt(mBody, env, "    ", undefined);
  }
  return emitStatementReturn(mBody, env, "    ", undefined);
};

/** Emits a single constructor, getter, setter, or method inside a TypeScript class. */
const emitClassMethod = (m: unknown, baseEnv: unknown): string => {
  const mParams = __get(m, "params", []);
  const baseLocs = { ...(({ ...((__get(baseEnv, "locals", {  }) as unknown as Record<string, unknown>)), this: true } as unknown as Record<string, unknown>)), super: true };
  const pLocs = ((mParams as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, p: unknown) => ({ ...((acc as unknown as Record<string, unknown>)), [(paramLocalName((((p as unknown as readonly unknown[])).at(0) ?? "")) as unknown as string)]: true })), baseLocs);
  const mLocals = ((__get(m, "localNames", []) as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, n: unknown) => ({ ...((acc as unknown as Record<string, unknown>)), [(n as unknown as string)]: true })), pLocs);
  const mParamTypes = ((mParams as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, p: unknown) => ({ ...((acc as unknown as Record<string, unknown>)), [(paramLocalName((((p as unknown as readonly unknown[])).at(0) ?? "")) as unknown as string)]: (((p as unknown as readonly unknown[])).at(1) ?? "unknown") })), {  });
  const mKind = __get(m, "kind", "method");
  const isVoid = (mKind === "constructor") || (mKind === "set") || (__get(m, "returns", "") === "void");
  const envBase = { ...(({ ...((baseEnv as unknown as Record<string, unknown>)), locals: mLocals } as unknown as Record<string, unknown>)), paramTypes: mParamTypes };
  const env = attachMethodReturn(envBase, m, isVoid);
  const docStr = Object.hasOwn((m as unknown as Record<string, unknown>), "doc") ? `${"  /** "}${escapeJsDoc((__get(m, "doc", "") as unknown as string))}${" */\n"}` : "";
  const paramsTs = ((((mParams as unknown as readonly unknown[])).map(((p: unknown) => emitParam(p, env))) as unknown as readonly unknown[])).join(", ");
  const sig = emitMethodSig(m, paramsTs);
  const mBody = __get(m, "body", undefined);
  const bodyTs = emitMethodBody(mBody, env, isVoid);
  return `${docStr}${"  "}${sig}${" {\n"}${bodyTs}${"\n  }"}`;
};

/** Compiles a `LionClassSpec` into a TypeScript class declaration. */
const emitClass = (cls: unknown, siblings: unknown, imported: unknown, modNumMode: unknown, dynTypes: unknown, fnReturns: unknown, fnParamTypes: unknown): string => {
  const baseEnv = { "dynamicTypes": dynTypes, fnParamTypes, fnReturns, imported, "locals": { "super": true, "this": true }, "nullAsUndefined": false, "numericMode": modNumMode, siblings };
  const docStr = Object.hasOwn((cls as unknown as Record<string, unknown>), "doc") ? `${"/** "}${escapeJsDoc((__get(cls, "doc", "") as unknown as string))}${" */\n"}` : "";
  const exp = __get(cls, "export", true) === false ? "" : "export ";
  const absKw = __get(cls, "abstract", false) === true ? "abstract " : "";
  const tpStr = Object.hasOwn((cls as unknown as Record<string, unknown>), "typeParams") ? `${"<"}${__get(cls, "typeParams", "")}${">"}` : "";
  const extStr = Object.hasOwn((cls as unknown as Record<string, unknown>), "extends") ? `${" extends "}${__get(cls, "extends", "")}` : "";
  const implStr = Object.hasOwn((cls as unknown as Record<string, unknown>), "implements") ? `${" implements "}${__get(cls, "implements", "")}` : "";
  const fieldLines = ((__get(cls, "fields", []) as unknown as readonly unknown[])).map(((f: unknown) => emitClassField(f, baseEnv)));
  const methodLines = ((__get(cls, "methods", []) as unknown as readonly unknown[])).map(((m: unknown) => emitClassMethod(m, baseEnv)));
  const members = [...(fieldLines), ...(methodLines)];
  const headStr = `${docStr}${exp}${absKw}${"class "}${__get(cls, "name", "")}${tpStr}${extStr}${implStr}`;
  if ((members).length === 0) {
    return `${headStr}${" {}"}`;
  }
  return `${headStr}${" {\n"}${(members).join("\n\n")}${"\n}"}`;
};

/** Canonical sort key for deterministic declarative ESM barrel entries. */
const barrelEntryKey = (entry: unknown): string =>
  `${__get(entry, "from", "")}${"\u0000"}${__get(entry, "registry", "")}${"\u0000"}${__get(entry, "key", "")}${"\u0000"}${__get(entry, "export", "")}`;

/** Emits a single static ESM array or record registry export for a declarative barrel. */
const emitBarrelRegistry = (reg: unknown, regEntries: unknown): string => {
  const regName = __get(reg, "name", "");
  const matched = ((regEntries as unknown as readonly unknown[])).filter(((item: unknown) => __get(__get(item, "entry", {  }), "registry", "") === regName));
  const rawDoc = __get(reg, "doc", "");
  const docStr = ((rawDoc as unknown as string)).length > 0 ? `${"/** "}${escapeJsDoc((rawDoc as unknown as string))}${" */\n"}` : "";
  const rawType = __get(reg, "type", "");
  const typeAnn = ((rawType as unknown as string)).length > 0 ? `${": "}${rawType}` : "";
  if (__get(reg, "kind", "array") === "record") {
    const body = (((matched).map(((item: unknown) => {
  const ent = __get(item, "entry", {  });
  const k = __get(ent, "key", __get(ent, "export", ""));
  return `${JSON.stringify(k)}${": "}${__get(item, "alias", "")}`;
})) as unknown as readonly unknown[])).join(", ");
    const obj = (body).length > 0 ? `${"{ "}${body}${" }"}` : "{}";
    return `${docStr}${"export const "}${regName}${typeAnn}${" = "}${obj}${";"}`;
  }
  return `${docStr}${"export const "}${regName}${typeAnn}${" = ["}${(((matched).map(((item: unknown) => __get(item, "alias", ""))) as unknown as readonly unknown[])).join(", ")}${"];"}`;
};

/** Synthesizes deterministic static ESM imports, re-exports, and array/record registries from a LionBarrelSpec. */
const emitBarrel = (barrel: unknown): Record<string, unknown> => {
  if (!((typeof (barrel) === "object" && (barrel) !== null && !Array.isArray(barrel)))) {
    return (({ "imports": [], "reExports": [], "registries": [] }) as unknown as Record<string, unknown>);
  }
  const sorted = [...((__get(barrel, "entries", []) as unknown as readonly unknown[]))].sort((__a, __b) => { const __before = ((a: unknown, b: unknown) => importKeyBefore(barrelEntryKey(a), barrelEntryKey(b))); if (__before(__a, __b)) { return -1; } return __before(__b, __a) ? 1 : 0; });
  const regRaw = (sorted).filter(((e: unknown) => (((__get(e, "export", "") as unknown as string)).length > 0) && (((__get(e, "registry", "") as unknown as string)).length > 0)));
  const indexed = (regRaw).reduce<unknown>(((acc: unknown, entry: unknown) => {
  const i = __get(acc, "idx", 0);
  return { "idx": ((i as unknown as number) + 1), "items": [...((__get(acc, "items", []) as unknown as readonly unknown[])), { "alias": `${"__barrel_"}${String(i)}`, entry }] };
}), { "idx": 0, "items": [] });
  const regEntries = __get(indexed, "items", []);
  const impLines = ((regEntries as unknown as readonly unknown[])).map(((item: unknown) => {
  const ent = __get(item, "entry", {  });
  return emitImportLine({ "from": __get(ent, "from", ""), "names": [`${__get(ent, "export", "")}${" as "}${__get(item, "alias", "")}`] });
}));
  const reExpLines = (((sorted).filter(((e: unknown) => ((((__get(e, "reExportNames", []) as unknown as readonly unknown[])).length + ((__get(e, "reExportTypeNames", []) as unknown as readonly unknown[])).length) as unknown as number) > 0)) as unknown as readonly unknown[])).map(((e: unknown) => emitReExportLine({ "from": __get(e, "from", ""), "names": __get(e, "reExportNames", []), "typeNames": __get(e, "reExportTypeNames", []) })));
  const regBlocks = ((__get(barrel, "registries", []) as unknown as readonly unknown[])).map(((reg: unknown) => emitBarrelRegistry(reg, regEntries)));
  return (({ "imports": impLines, "reExports": reExpLines, "registries": regBlocks }) as unknown as Record<string, unknown>);
};

/** Self-hosted compiler entrypoint: compiles a verified LionModuleSpec into TypeScript source. */
export const emitModuleRaw = (spec: Record<string, unknown>, specRelPath: string, theorems: readonly Record<string, unknown>[]): string => {
  const modNumMode = __get(spec, "numericMode", "number");
  const dynTypes = __get(spec, "dynamicTypes", false) === true;
  const fns = __get(spec, "functions", []);
  const consts = __get(spec, "constants", []);
  const clsList = __get(spec, "classes", []);
  const imps = __get(spec, "imports", []);
  const reExps = __get(spec, "reExports", []);
  const siblings = (([...((fns as unknown as readonly unknown[])), ...((consts as unknown as readonly unknown[])), ...((clsList as unknown as readonly unknown[]))] as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, item: unknown) => ({ ...((acc as unknown as Record<string, unknown>)), [(__get(item, "name", "") as unknown as string)]: true })), {  });
  const imported = ((imps as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, imp: unknown) => {
  const defName = __get(imp, "defaultName", "");
  const accWithDef = ((defName as unknown as string)).length > 0 ? { ...((acc as unknown as Record<string, unknown>)), [(defName as unknown as string)]: true } : acc;
  return ((__get(imp, "names", []) as unknown as readonly unknown[])).reduce<unknown>(((inner: unknown, n: unknown) => ({ ...((inner as unknown as Record<string, unknown>)), [(importLocalName(n) as unknown as string)]: true })), accWithDef);
}), {  });
  const thmLines = (theorems).map(((t: unknown) => `${" * - ["}${__get(t, "kind", "prove")}${"] "}${escapeJsDoc((__get(t, "name", "") as unknown as string))}${" (proved: "}${__get(t, "proved", false)}${", proof/valid?: "}${__get(t, "proofValid", false)}${")"}`));
  const header = (([`${"// Generated from "}${specRelPath}${" by `bun run extract`. Do not edit by hand."}`, ...((__get(spec, "fileDirectives", []) as unknown as readonly unknown[])), "/**", `${" * "}${escapeJsDoc((__get(spec, "description", "") as unknown as string))}`, " *", " * Formally verified in Lion (`proof/valid?` = true):", ...(thmLines), " */"] as unknown as readonly unknown[])).join("\n");
  const barrelSec = emitBarrel(__get(spec, "barrel", null));
  const allImpLines = [...((((imps as unknown as readonly unknown[])).map(((i: unknown) => emitImportLine(i))) as unknown as readonly unknown[])), ...((__get(barrelSec, "imports", []) as unknown as readonly unknown[]))];
  const impBlocks = (allImpLines).length > 0 ? [(allImpLines).join("\n")] : [];
  const allReExpLines = [...((((reExps as unknown as readonly unknown[])).map(((r: unknown) => emitReExportLine(r))) as unknown as readonly unknown[])), ...((__get(barrelSec, "reExports", []) as unknown as readonly unknown[]))];
  const reExpBlocks = (allReExpLines).length > 0 ? [(allReExpLines).join("\n")] : [];
  const barrelRegBlocks = __get(barrelSec, "registries", []);
  const ifaceBlocks = (Object.entries((__get(spec, "interfaces", {  }) as unknown as Record<string, unknown>))).map(((e: unknown) => {
  const iName = ((e as unknown as readonly unknown[])).at(0) ?? "";
  const iBody = ((e as unknown as readonly unknown[])).at(1) ?? "";
  if (((iName as unknown as string)).startsWith("private:")) {
    return `${"interface "}${((iName as unknown as string)).slice(8)}${" "}${iBody}`;
  }
  return `${"export interface "}${iName}${" "}${iBody}`;
}));
  const typeBlocks = (Object.entries((__get(spec, "types", {  }) as unknown as Record<string, unknown>))).map(((e: unknown) => {
  const tName = ((e as unknown as readonly unknown[])).at(0) ?? "";
  const tDef = ((e as unknown as readonly unknown[])).at(1) ?? "";
  if (((tName as unknown as string)).startsWith("private:")) {
    return `${"type "}${((tName as unknown as string)).slice(8)}${" = "}${tDef}${";"}`;
  }
  return `${"export type "}${tName}${" = "}${tDef}${";"}`;
}));
  const constBlocks = ((((consts as unknown as readonly unknown[])).filter(((c: unknown) => __get(c, "afterFunctions", false) !== true)) as unknown as readonly unknown[])).map(((c: unknown) => emitConstant(c, siblings, imported, modNumMode)));
  const lateConstBlocks = ((((consts as unknown as readonly unknown[])).filter(((c: unknown) => __get(c, "afterFunctions", false) === true)) as unknown as readonly unknown[])).map(((c: unknown) => emitConstant(c, siblings, imported, modNumMode)));
  const fnReturns = ((fns as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, f: unknown) => {
  const r = __get(f, "returns", "unknown");
  return { ...((acc as unknown as Record<string, unknown>)), [(__get(f, "name", "") as unknown as string)]: (((r as unknown as string)).includes(" is ") ? "boolean" : r) };
}), {  });
  const fnParamTypes = ((fns as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, f: unknown) => ({ ...((acc as unknown as Record<string, unknown>)), [(__get(f, "name", "") as unknown as string)]: ((__get(f, "params", []) as unknown as readonly unknown[])).map(((p: unknown) => ((p as unknown as readonly unknown[])).at(1) ?? "unknown")) })), {  });
  const classBlocks = ((((clsList as unknown as readonly unknown[])).filter(((c: unknown) => __get(c, "afterFunctions", false) !== true)) as unknown as readonly unknown[])).map(((c: unknown) => emitClass(c, siblings, imported, modNumMode, dynTypes, fnReturns, fnParamTypes)));
  const lateClassBlocks = ((((clsList as unknown as readonly unknown[])).filter(((c: unknown) => __get(c, "afterFunctions", false) === true)) as unknown as readonly unknown[])).map(((c: unknown) => emitClass(c, siblings, imported, modNumMode, dynTypes, fnReturns, fnParamTypes)));
  const fnBlocks = ((fns as unknown as readonly unknown[])).map(((f: unknown) => emitFunction(f, siblings, imported, modNumMode, dynTypes, fnReturns, fnParamTypes)));
  const helperBlocks = dynTypes && (fnBlocks).some(((b: unknown) => ((b as unknown as string)).includes("__get("))) ? ["const __get = (o: unknown, k: string, fb: unknown): unknown =>\n  Object.hasOwn(o as Record<string, unknown>, k)\n    ? (o as Record<string, unknown>)[k]\n    : fb;"] : [];
  const topEnv = { "dynamicTypes": dynTypes, fnParamTypes, fnReturns, imported, "locals": {  }, "nullAsUndefined": false, "numericMode": modNumMode, siblings };
  const stmtBlocks = ((__get(spec, "statements", []) as unknown as readonly unknown[])).map(((s: unknown) => emitStmt(s, topEnv, "", null)));
  const expNames = __get(spec, "exportNames", []);
  const expNamesBlock = ((expNames as unknown as readonly unknown[])).length > 0 ? [`${"export { "}${((expNames as unknown as readonly unknown[])).join(", ")}${" };"}`] : [];
  return `${(([header, ...(impBlocks), ...(reExpBlocks), ...(ifaceBlocks), ...(typeBlocks), ...(constBlocks), ...(classBlocks), ...(helperBlocks), ...(fnBlocks), ...(lateClassBlocks), ...(lateConstBlocks), ...(stmtBlocks), ...((barrelRegBlocks as unknown as readonly unknown[])), ...(expNamesBlock)] as unknown as readonly unknown[])).join("\n\n")}${"\n"}`;
};
