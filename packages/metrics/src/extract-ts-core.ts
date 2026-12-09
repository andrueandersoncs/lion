/**
 * Pure Lion Core -> TypeScript compiler backend (zero I/O, zero Effect).
 *
 * Compiles verified Pure Lion Core module specs into strict, Biome-compatible
 * TypeScript source code, supporting:
 * - Cross-module imports, interfaces, type aliases, and constants
 * - Number and exact `bigint` numeric modes
 * - O(1) lookup table compilation for string-keyed `cond` dispatch
 * - Self-tail-recursive -> `while (true)` loop compilation
 * - Higher-order functions (`lambda`, `array/map`, `filter`, `reduce`, `every?`, `some?`)
 * - Full pure stdlib lowering (`array/*`, `string/*`, `object/*`, `value/*`, `number/*`, `boolean/*`)
 */

import {
  alreadyTypedAs,
  asDyn,
  BINARY_OPS,
  type CompileEnv,
  coerceReturnExpr,
  collectImportedSet,
  compareImportKey,
  compileLiteral,
  compileNumberLiteral,
  EXTRA_SLASH_OPERATORS,
  emitBarrel,
  emitImportLine,
  emitModuleHeader,
  emitReExportLine,
  emitTypeDeclBlocks,
  escapeJsDoc,
  escapeTemplateChunk,
  inferExprType,
  isKnownIdent,
  isNumberLitStr,
  isSimpleStrLit,
  type LionClassFieldSpec,
  type LionClassMethodSpec,
  type LionClassSpec,
  type LionConstantSpec,
  type LionFunctionSpec,
  type LionModuleSpec,
  type LionParamSpec,
  paramMatchesType,
  returnTypeMatches,
  SPEC_DIALECT_TABLE as SPEC_DIALECT_TABLE_IMPL,
  type SpecDialectTable,
  STATEMENT_ONLY_FORMS as STATEMENT_ONLY_FORMS_IMPL,
  stripOuterParens as stripOuterParensImpl,
  type TheoremVerificationSummary,
} from "./extract-ts-barrel.ts";
import { createStmtEmitter, wrapRecv } from "./extract-ts-stmts.ts";

export type {
  CompileEnv,
  LionBarrelEntrySpec,
  LionBarrelRegistrySpec,
  LionBarrelSpec,
  LionClassFieldSpec,
  LionClassMethodSpec,
  LionClassSpec,
  LionConstantSpec,
  LionFunctionSpec,
  LionImportSpec,
  LionModuleSpec,
  LionParamSpec,
  LionReExportSpec,
  LionRegisterInSpec,
  LionTheoremSpec,
  SpecDialectTable,
  TheoremVerificationSummary,
} from "./extract-ts-barrel.ts";
export const SPEC_DIALECT_TABLE: SpecDialectTable = SPEC_DIALECT_TABLE_IMPL;

export const STATEMENT_ONLY_FORMS: ReadonlySet<string> =
  STATEMENT_ONLY_FORMS_IMPL;

export const stripOuterParens = (ts: string): string =>
  stripOuterParensImpl(ts);

const isStringLiteralExpr = (
  expr: unknown,
  env: CompileEnv
): expr is string | readonly ["quote", string] => {
  if (typeof expr === "string") {
    return !isKnownIdent(expr, env);
  }
  return (
    Array.isArray(expr) && expr[0] === "quote" && typeof expr[1] === "string"
  );
};

const stringLiteralValue = (
  expr: string | readonly ["quote", string]
): string => (typeof expr === "string" ? expr : expr[1]);

const isPureLiteralValue = (expr: unknown, env: CompileEnv): boolean => {
  if (expr === null || typeof expr === "boolean" || typeof expr === "number") {
    return true;
  }
  if (typeof expr === "string") {
    return !isKnownIdent(expr, env);
  }
  return Array.isArray(expr) && expr[0] === "quote";
};

interface CondDispatchMatch {
  readonly fallback: unknown;
  readonly keyVar: string;
  readonly table: readonly (readonly [string, unknown])[];
}

const parseStringMatchClause = (
  clause: unknown,
  env: CompileEnv
): readonly [string, string, unknown] | undefined => {
  if (!Array.isArray(clause) || clause.length !== 2) {
    return undefined;
  }
  const [test, result] = clause;
  if (
    !Array.isArray(test) ||
    test.length !== 3 ||
    (test[0] !== "value/equals?" &&
      test[0] !== "=" &&
      test[0] !== "string/equals?") ||
    !isPureLiteralValue(result, env)
  ) {
    return undefined;
  }
  const [, lhs, rhs] = test;
  if (
    typeof lhs === "string" &&
    env.locals.has(lhs) &&
    isStringLiteralExpr(rhs, env)
  ) {
    return [lhs, stringLiteralValue(rhs), result];
  }
  if (
    typeof rhs === "string" &&
    env.locals.has(rhs) &&
    isStringLiteralExpr(lhs, env)
  ) {
    return [rhs, stringLiteralValue(lhs), result];
  }
  return undefined;
};

const matchStringTableCond = (
  clauses: readonly unknown[],
  env: CompileEnv
): CondDispatchMatch | undefined => {
  if (clauses.length < 3) {
    return undefined;
  }
  const last = clauses.at(-1);
  if (
    !Array.isArray(last) ||
    last[0] !== "else" ||
    last.length !== 2 ||
    !isPureLiteralValue(last[1], env)
  ) {
    return undefined;
  }
  let keyVar: string | undefined;
  const table: [string, unknown][] = [];
  for (let i = 0; i < clauses.length - 1; i += 1) {
    const parsed = parseStringMatchClause(clauses[i], env);
    if (parsed === undefined) {
      return undefined;
    }
    const [v, lit, result] = parsed;
    if (keyVar !== undefined && keyVar !== v) {
      return undefined;
    }
    keyVar = v;
    table.push([lit, result]);
  }
  return keyVar === undefined
    ? undefined
    : { fallback: last[1], keyVar, table };
};

const compileIfExpr = (args: readonly unknown[], env: CompileEnv): string => {
  if (args.length !== 3) {
    throw new Error(
      `Expression-position if requires 3 arguments; got ${args.length}`
    );
  }
  return compileCondExpr(
    [
      [args[0], args[1]],
      ["else", args[2]],
    ],
    env
  );
};

const compileCondExpr = (
  clauses: readonly unknown[],
  env: CompileEnv
): string => {
  if (clauses.length === 0) {
    return "undefined";
  }
  const [first, ...rest] = clauses;
  if (!Array.isArray(first) || first.length !== 2) {
    throw new Error(`Unsupported cond clause: ${JSON.stringify(first)}`);
  }
  if (first[0] === "else") {
    return compileExpr(first[1], env);
  }
  const rawTest = compileExpr(first[0], env);
  const elseTs = rest.length === 0 ? "undefined" : compileCondExpr(rest, env);
  if (
    rest.length > 0 &&
    (first[1] === true || first[1] === false) &&
    inferExprType(first[0], env) === "boolean"
  ) {
    if (first[1] === true) {
      return elseTs === "false" ? rawTest : `(${rawTest} || ${elseTs})`;
    }
    const negTest = rawTest.startsWith("!")
      ? rawTest.slice(1)
      : `!(${stripOuterParens(rawTest)})`;
    return elseTs === "true" ? negTest : `(${negTest} && ${elseTs})`;
  }
  const testTs = rawTest.startsWith("(yield")
    ? rawTest
    : stripOuterParens(rawTest);
  const thenTs = compileExpr(first[1], env);
  return `(${testTs} ? ${thenTs} : ${elseTs})`;
};

const compileLogical = (
  op: "&&" | "||",
  args: readonly unknown[],
  env: CompileEnv
): string => {
  if (args.length === 0) {
    return op === "&&" ? "true" : "false";
  }
  if (args.length === 1) {
    return compileExpr(args[0], env);
  }
  return `(${args.map((a) => compileExpr(a, env)).join(` ${op} `)})`;
};

const compileVariadicArith = (
  op: "+" | "*",
  identity: string,
  args: readonly unknown[],
  env: CompileEnv
): string => {
  if (args.length === 0) {
    return identity;
  }
  const numTy = env.numericMode === "bigint" ? "bigint" : "number";
  if (args.length === 1) {
    return asDyn(compileExpr(args[0], env), numTy, env);
  }
  return `(${args.map((a) => asDyn(compileExpr(a, env), numTy, env)).join(` ${op} `)})`;
};

const asSearchArray = (
  arrTs: string,
  needleTs: string,
  env: CompileEnv
): string => {
  if (env.dynamicTypes !== true) {
    return arrTs;
  }
  const pTy = env.paramTypes?.[arrTs];
  if (
    (pTy === "readonly string[]" || pTy === "string[]") &&
    !alreadyTypedAs(needleTs, "string") &&
    !paramMatchesType(needleTs, "string", env)
  ) {
    return `(${arrTs} as unknown as readonly unknown[])`;
  }
  return asDyn(arrTs, "readonly unknown[]", env);
};

const compileLambdaParam = (p: unknown, env: CompileEnv): string => {
  if (Array.isArray(p)) {
    return emitParam(p as unknown as LionParamSpec, env);
  }
  const name = String(p);
  return env.dynamicTypes === true ? `${name}: unknown` : name;
};

const buildFnEnv = (
  params: readonly unknown[],
  env: CompileEnv,
  extraLocals: readonly string[],
  includeThis: boolean
): CompileEnv => {
  const nextLocals = new Set(env.locals);
  const nextParamTypes: Record<string, string> = {
    ...(env.paramTypes ?? {}),
  };
  if (includeThis) {
    nextLocals.add("this");
  }
  for (const extra of extraLocals) {
    nextLocals.add(extra);
  }
  for (const p of params) {
    const rawName = Array.isArray(p) ? String(p[0]) : String(p);
    const name = paramLocalName(rawName);
    const ty = Array.isArray(p) ? String(p[1]) : "unknown";
    nextLocals.add(name);
    nextParamTypes[name] = ty;
  }
  return {
    ...env,
    locals: nextLocals,
    paramTypes: nextParamTypes,
  };
};

const emitFnLikeBody = (
  kind: "async-lambda" | "fn-expr" | "gen-expr" | "lambda",
  tpStr: string,
  paramList: string,
  retAnn: string,
  body: unknown,
  bodyEnv: CompileEnv
): string => {
  if (kind === "fn-expr" || kind === "gen-expr") {
    const kw = kind === "gen-expr" ? "function*" : "function";
    const blockTs =
      emitStmtOrBlockBody(body, bodyEnv, "  ") ??
      emitStatementReturn(body, bodyEnv, "  ");
    return `(${kw} ${tpStr}(${paramList})${retAnn} {\n${blockTs}\n})`;
  }
  const asyncPrefix = kind === "async-lambda" ? "async " : "";
  const blockTs = emitStmtOrBlockBody(body, bodyEnv, "  ");
  if (blockTs !== undefined) {
    return `(${asyncPrefix}${tpStr}(${paramList})${retAnn} => {\n${blockTs}\n})`;
  }
  if (
    Array.isArray(body) &&
    body[0] === "cond" &&
    (body.length >= 4 || hasNestedControl(body.slice(1)))
  ) {
    return `(${asyncPrefix}${tpStr}(${paramList})${retAnn} => {\n${emitCondStatements(body.slice(1), bodyEnv, "  ")}\n})`;
  }
  const bodyTs = stripOuterParens(compileExpr(body, bodyEnv));
  const safeBody = bodyTs.startsWith("{") ? `(${bodyTs})` : bodyTs;
  return `(${asyncPrefix}${tpStr}(${paramList})${retAnn} => ${safeBody})`;
};

const compileFnLike = (
  kind: "async-lambda" | "fn-expr" | "gen-expr" | "lambda",
  args: readonly unknown[],
  env: CompileEnv
): string => {
  if (args.length < 2 || !Array.isArray(args[0])) {
    throw new Error(`Invalid ${kind} form: ${JSON.stringify(args)}`);
  }
  const params = args[0] as readonly unknown[];
  const paramList = params.map((p) => compileLambdaParam(p, env)).join(", ");
  const retTy =
    args.length >= 3 && typeof args[2] === "string" && args[2].length > 0
      ? args[2]
      : undefined;
  const extraLocals =
    args.length >= 4 && Array.isArray(args[3])
      ? (args[3] as readonly string[])
      : [];
  const tpStr =
    args.length >= 5 && typeof args[4] === "string" && args[4].length > 0
      ? `<${args[4]}>`
      : "";
  const isFunc = kind === "fn-expr" || kind === "gen-expr";
  const nextEnv = buildFnEnv(params, env, extraLocals, isFunc);
  const { returnType: _dropRet, returnAsNumber: _dropNum, ...rawEnv } = nextEnv;
  const bodyEnv: CompileEnv =
    retTy === undefined ? rawEnv : { ...rawEnv, returnType: retTy };
  const retAnn = retTy === undefined ? "" : `: ${retTy}`;
  return emitFnLikeBody(kind, tpStr, paramList, retAnn, args[1], bodyEnv);
};

const compileLambda = (args: readonly unknown[], env: CompileEnv): string =>
  compileFnLike("lambda", args, env);

const compileBeginExpr = (
  args: readonly unknown[],
  env: CompileEnv
): string => {
  if (args.length === 0) {
    return "undefined";
  }
  if (args.length === 1) {
    return compileExpr(args[0], env);
  }
  const { returnType: _dropRet, returnAsNumber: _dropNum, ...beginEnv } = env;
  return `(() => {\n${emitBlockBody(args, beginEnv, "  ")}\n})()`;
};

const compileArrayAt = (args: readonly unknown[], env: CompileEnv): string => {
  const arr = asDyn(compileExpr(args[0], env), "readonly unknown[]", env);
  const idx = asDyn(compileExpr(args[1], env), "number", env);
  if (args.length >= 3) {
    const fallback = compileExpr(args[2], env);
    return `((${arr}).at(${idx}) ?? ${fallback})`;
  }
  return `(${arr}).at(${idx})`;
};

const IDENT_REGEX = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const compileObjectGet = (
  args: readonly unknown[],
  env: CompileEnv
): string => {
  if (env.dynamicTypes === true && args.length >= 3) {
    const obj = compileExpr(args[0], env);
    const keyTs = asDyn(compileExpr(args[1], env), "string", env);
    const fb = compileExpr(args[2], env);
    const getFn = env.imported.has("ownGet") ? "ownGet" : "__get";
    return `${getFn}(${obj}, ${keyTs}, ${fb})`;
  }
  const obj = asDyn(compileExpr(args[0], env), "Record<string, unknown>", env);
  const key = args[1];
  const keyTs = asDyn(compileExpr(key, env), "string", env);
  const access =
    isStringLiteralExpr(key, env) && IDENT_REGEX.test(stringLiteralValue(key))
      ? `(${obj}).${stringLiteralValue(key)}`
      : `(${obj})[${keyTs}]`;
  if (args.length >= 3) {
    const fb = compileExpr(args[2], env);
    return `(Object.hasOwn(${obj}, ${keyTs}) ? ${access} : ${fb})`;
  }
  return access;
};

const compileBigintAbs = (argTs: string): string => {
  const clean = stripOuterParens(argTs);
  if (IDENT_REGEX.test(clean)) {
    return `(${clean} < 0n ? -${clean} : ${clean})`;
  }
  return `((__v) => (__v < 0n ? -__v : __v))(${argTs})`;
};

const compileBigintMinMax = (
  cmp: "<" | ">",
  args: readonly unknown[],
  env: CompileEnv
): string => {
  const a = compileExpr(args[0], env);
  const b = compileExpr(args[1], env);
  return `((__a, __b) => (__a ${cmp} __b ? __a : __b))(${a}, ${b})`;
};

const compileNot = (args: readonly unknown[], env: CompileEnv): string => {
  const inner = args[0];
  if (
    Array.isArray(inner) &&
    inner.length === 3 &&
    (inner[0] === "=" ||
      inner[0] === "value/equals?" ||
      inner[0] === "number/equals?" ||
      inner[0] === "string/equals?" ||
      inner[0] === "boolean/equals?")
  ) {
    return `(${compileExpr(inner[1], env)} !== ${compileExpr(inner[2], env)})`;
  }
  return `!(${compileExpr(inner, env)})`;
};

const UNARY_CALLS: Readonly<
  Record<string, (arg: string, env: CompileEnv) => string>
> = {
  "array/head": (a, env) => `(${asDyn(a, "readonly unknown[]", env)})[0]`,
  "array/length": (a, env) => `(${asDyn(a, "readonly unknown[]", env)}).length`,
  "array/reverse": (a, env) =>
    `[...(${asDyn(a, "readonly unknown[]", env)})].reverse()`,
  "array/tail": (a, env) => `(${asDyn(a, "readonly unknown[]", env)}).slice(1)`,
  "bit/not": (a) => `(~(${a}))`,
  "number/absolute": (a, env) =>
    env.numericMode === "bigint"
      ? compileBigintAbs(a)
      : `Math.abs(${asDyn(a, "number", env)})`,
  "number/ceiling": (a, env) => `Math.ceil(${asDyn(a, "number", env)})`,
  "number/floor": (a, env) => `Math.floor(${asDyn(a, "number", env)})`,
  "number/fromString": (a) => `Number(${a})`,
  "number/negate": (a, env) => `-(${asDyn(a, "number", env)})`,
  "number/round": (a, env) => `Math.round(${asDyn(a, "number", env)})`,
  "number/toString": (a) => `String(${a})`,
  "object/entries": (a, env) =>
    `Object.entries(${asDyn(a, "Record<string, unknown>", env)})`,
  "object/fromEntries": (a, env) =>
    `Object.fromEntries(${asDyn(a, "readonly (readonly [string, unknown])[]", env)})`,
  "object/json-parse": (a, env) => `JSON.parse(${asDyn(a, "string", env)})`,
  "object/json-stringify": (a) => `JSON.stringify(${a})`,
  "object/keys": (a, env) =>
    `Object.keys(${asDyn(a, "Record<string, unknown>", env)})`,
  "object/values": (a, env) =>
    `Object.values(${asDyn(a, "Record<string, unknown>", env)})`,
  "string/chars": (a, env) => `Array.from(${asDyn(a, "string", env)})`,
  "string/length": (a, env) => `(${asDyn(a, "string", env)}).length`,
  "string/toLowerCase": (a, env) =>
    `(${asDyn(a, "string", env)}).toLowerCase()`,
  "string/toUpperCase": (a, env) =>
    `(${asDyn(a, "string", env)}).toUpperCase()`,
  "string/trim": (a, env) => `(${asDyn(a, "string", env)}).trim()`,
  "value/array?": (a) => `Array.isArray(${a})`,
  "value/boolean?": (a) => `(typeof (${a}) === "boolean")`,
  "value/function?": (a) => `(typeof (${a}) === "function")`,
  "value/integer?": (a) => `Number.isInteger(${a})`,
  "value/null?": (a) => `((${a}) === null)`,
  "value/number?": (a) =>
    `(typeof (${a}) === "number" && Number.isFinite(${a}))`,
  "value/object?": (a) =>
    `(typeof (${a}) === "object" && (${a}) !== null && !Array.isArray(${a}))`,
  "value/string?": (a) => `(typeof (${a}) === "string")`,
  "value/undefined?": (a) => `((${a}) === undefined)`,
};

const compileArrayHigherOrder =
  (method: "every" | "filter" | "flatMap" | "map" | "some") =>
  (args: readonly unknown[], env: CompileEnv): string =>
    `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).${method}(${compileExpr(args[1], env)})`;

const compileArraySearch =
  (method: "includes" | "indexOf") =>
  (args: readonly unknown[], env: CompileEnv): string => {
    const needle = compileExpr(args[1], env);
    return `(${asSearchArray(compileExpr(args[0], env), needle, env)}).${method}(${needle})`;
  };

const compileStringBinary =
  (method: "endsWith" | "includes" | "indexOf" | "split" | "startsWith") =>
  (args: readonly unknown[], env: CompileEnv): string =>
    `(${asDyn(compileExpr(args[0], env), "string", env)}).${method}(${asDyn(compileExpr(args[1], env), "string", env)})`;

const compileBinaryInfix =
  (op: "!==" | "**") =>
  (args: readonly unknown[], env: CompileEnv): string =>
    `(${compileExpr(args[0], env)} ${op} ${compileExpr(args[1], env)})`;

const compileNumericArg = (a: unknown, env: CompileEnv): string =>
  inferExprType(a, env) === "number"
    ? compileExpr(a, env)
    : asDyn(compileExpr(a, env), "number", env);

const compileRecordKeyCall =
  (format: (objTs: string, keyTs: string) => string) =>
  (args: readonly unknown[], env: CompileEnv): string =>
    format(
      asDyn(compileExpr(args[0], env), "Record<string, unknown>", env),
      asDyn(compileExpr(args[1], env), "string", env)
    );

const SPECIAL_CALLS: Readonly<
  Record<string, (args: readonly unknown[], env: CompileEnv) => string>
> = {
  and: (args, env) => compileLogical("&&", args, env),
  "array/at": compileArrayAt,
  "array/concat": (args, env) =>
    args.length === 0
      ? "[]"
      : `[${args
          .flatMap((a) =>
            Array.isArray(a) && a[0] === "array/make"
              ? a.slice(1).map((item) => compileExpr(item, env))
              : [
                  `...(${asDyn(compileExpr(a, env), "readonly unknown[]", env)})`,
                ]
          )
          .join(", ")}]`,
  "array/every?": compileArrayHigherOrder("every"),
  "array/filter": compileArrayHigherOrder("filter"),
  "array/find": (args, env) => {
    const base = `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).find(${compileExpr(args[1], env)})`;
    return args.length >= 3
      ? `(${base} ?? ${compileExpr(args[2], env)})`
      : base;
  },
  "array/flat-map": compileArrayHigherOrder("flatMap"),
  "array/includes?": compileArraySearch("includes"),
  "array/indexOf": compileArraySearch("indexOf"),
  "array/make": (args, env) =>
    `[${args.map((a) => compileExpr(a, env)).join(", ")}]`,
  "array/map": compileArrayHigherOrder("map"),
  "array/reduce": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).reduce${env.dynamicTypes === true ? "<unknown>" : ""}(${compileExpr(args[2], env)}, ${compileExpr(args[1], env)})`,
  "array/slice": (args, env) =>
    args.length >= 3
      ? `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).slice(${asDyn(compileExpr(args[1], env), "number", env)}, ${asDyn(compileExpr(args[2], env), "number", env)})`
      : `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).slice(${asDyn(compileExpr(args[1], env), "number", env)})`,
  "array/some?": compileArrayHigherOrder("some"),
  "array/sort": (args, env) => {
    const list = asDyn(compileExpr(args[0], env), "readonly unknown[]", env);
    if (args.length < 2) {
      return `[...(${list})].sort()`;
    }
    const cmp = compileExpr(args[1], env);
    return `[...(${list})].sort((__a, __b) => { const __before = ${cmp}; if (__before(__a, __b)) { return -1; } return __before(__b, __a) ? 1 : 0; })`;
  },
  begin: compileBeginExpr,
  "boolean/and": (args, env) => compileLogical("&&", args, env),
  "boolean/not": compileNot,
  "boolean/or": (args, env) => compileLogical("||", args, env),
  "boolean/xor": compileBinaryInfix("!=="),
  cond: (args, env) => compileCondExpr(args, env),
  if: compileIfExpr,
  lambda: compileLambda,
  not: compileNot,
  "number/add": (args, env) =>
    compileVariadicArith(
      "+",
      env.numericMode === "bigint" ? "0n" : "0",
      args,
      env
    ),
  "number/max": (args, env) =>
    env.numericMode === "bigint"
      ? compileBigintMinMax(">", args, env)
      : `Math.max(${args.map((a) => compileNumericArg(a, env)).join(", ")})`,
  "number/min": (args, env) =>
    env.numericMode === "bigint"
      ? compileBigintMinMax("<", args, env)
      : `Math.min(${args.map((a) => compileNumericArg(a, env)).join(", ")})`,
  "number/multiply": (args, env) =>
    compileVariadicArith(
      "*",
      env.numericMode === "bigint" ? "1n" : "1",
      args,
      env
    ),
  "number/power": compileBinaryInfix("**"),
  "object/get": compileObjectGet,
  "object/has?": compileRecordKeyCall(
    (objTs, keyTs) => `Object.hasOwn(${objTs}, ${keyTs})`
  ),
  "object/merge": (args, env) =>
    `{ ${args.map((a) => `...(${asDyn(compileExpr(a, env), "Record<string, unknown>", env)})`).join(", ")} }`,
  "object/remove": compileRecordKeyCall(
    (objTs, keyTs) =>
      `Object.fromEntries(Object.entries(${objTs}).filter(([__k]) => __k !== ${keyTs}))`
  ),
  "object/set": (args, env) => {
    const objTs = asDyn(
      compileExpr(args[0], env),
      "Record<string, unknown>",
      env
    );
    const valTs = compileExpr(args[2], env);
    if (isStringLiteralExpr(args[1], env)) {
      const k = stringLiteralValue(args[1]);
      if (IDENT_REGEX.test(k)) {
        return `{ ...(${objTs}), ${valTs === k ? k : `${k}: ${valTs}`} }`;
      }
      return `{ ...(${objTs}), ${JSON.stringify(k)}: ${valTs} }`;
    }
    return `{ ...(${objTs}), [${asDyn(compileExpr(args[1], env), "string", env)}]: ${valTs} }`;
  },
  or: (args, env) => compileLogical("||", args, env),
  quote: (args, env) => compileLiteral(args[0], env),
  "string/concat": (args, env) =>
    `\`${args.map((a) => `\${${compileExpr(a, env)}}`).join("")}\``,
  "string/endsWith": compileStringBinary("endsWith"),
  "string/includes": compileStringBinary("includes"),
  "string/indexOf": compileStringBinary("indexOf"),
  "string/join": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).join(${asDyn(compileExpr(args[1], env), "string", env)})`,
  "string/replaceAll": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "string", env)}).replaceAll(${asDyn(compileExpr(args[1], env), "string", env)}, ${asDyn(compileExpr(args[2], env), "string", env)})`,
  "string/slice": (args, env) =>
    args.length >= 3
      ? `(${asDyn(compileExpr(args[0], env), "string", env)}).slice(${asDyn(compileExpr(args[1], env), "number", env)}, ${asDyn(compileExpr(args[2], env), "number", env)})`
      : `(${asDyn(compileExpr(args[0], env), "string", env)}).slice(${asDyn(compileExpr(args[1], env), "number", env)})`,
  "string/split": compileStringBinary("split"),
  "string/startsWith": compileStringBinary("startsWith"),
};

const compileContainerCall = (
  head: string,
  args: readonly unknown[],
  env: CompileEnv
): string | undefined => {
  switch (head) {
    case "map/new":
      return args.length >= 1 ? `new Map<${String(args[0])}>()` : "new Map()";
    case "map/from":
      return args.length >= 2
        ? `new Map<${String(args[1])}>(${compileExpr(args[0], env)})`
        : `new Map(${compileExpr(args[0], env)})`;
    case "map/get":
      return `(${compileExpr(args[0], env)}).get(${compileExpr(args[1], env)})`;
    case "map/set!":
      return `(${compileExpr(args[0], env)}).set(${compileExpr(args[1], env)}, ${compileExpr(args[2], env)})`;
    case "map/has?":
      return `(${compileExpr(args[0], env)}).has(${compileExpr(args[1], env)})`;
    case "map/delete!":
      return `(${compileExpr(args[0], env)}).delete(${compileExpr(args[1], env)})`;
    case "map/clear!":
      return `(${compileExpr(args[0], env)}).clear()`;
    case "map/size":
      return `(${compileExpr(args[0], env)}).size`;
    case "map/keys":
      return `[...(${compileExpr(args[0], env)}).keys()]`;
    case "map/values":
      return `[...(${compileExpr(args[0], env)}).values()]`;
    case "map/entries":
      return `[...(${compileExpr(args[0], env)}).entries()]`;
    case "weakmap/new":
      return args.length >= 1
        ? `new WeakMap<${String(args[0])}>()`
        : "new WeakMap()";
    case "set/new":
      return args.length >= 1 ? `new Set<${String(args[0])}>()` : "new Set()";
    case "set/from":
      return args.length >= 2
        ? `new Set<${String(args[1])}>(${compileExpr(args[0], env)})`
        : `new Set(${compileExpr(args[0], env)})`;
    case "set/add!":
      return `(${compileExpr(args[0], env)}).add(${compileExpr(args[1], env)})`;
    case "set/has?":
      return `(${compileExpr(args[0], env)}).has(${compileExpr(args[1], env)})`;
    case "set/delete!":
      return `(${compileExpr(args[0], env)}).delete(${compileExpr(args[1], env)})`;
    case "set/size":
      return `(${compileExpr(args[0], env)}).size`;
    case "set/values":
      return `[...(${compileExpr(args[0], env)}).values()]`;
    case "array/push!":
      return `(${compileExpr(args[0], env)}).push(${args
        .slice(1)
        .map((a) => compileExpr(a, env))
        .join(", ")})`;
    case "array/pop!":
      return `(${compileExpr(args[0], env)}).pop()`;
    case "array/set!":
      return `((${compileExpr(args[0], env)})[${compileExpr(args[1], env)}] = ${compileExpr(args[2], env)})`;
    case "array/sort-by":
      return `[...(${compileExpr(args[0], env)})].sort(${compileExpr(args[1], env)})`;
    default:
      return undefined;
  }
};

const compileEffectCall = (
  head: string,
  args: readonly unknown[],
  env: CompileEnv
): string | undefined => {
  switch (head) {
    case "effect/gen": {
      const { returnType: _drop, ...genEnv } = env;
      return `Effect.gen(function* () {\n${emitBlockBody(args, genEnv, "  ")}\n})`;
    }
    case "effect/gen-self": {
      const { returnType: _drop, ...genEnv } = env;
      return `Effect.gen({ self: ${compileExpr(args[0], env)} }, function* () {\n${emitBlockBody(args.slice(1), genEnv, "  ")}\n})`;
    }
    case "yield*":
      return `(yield* ${compileExpr(args[0], env)})`;
    case "yield":
      return args.length === 0
        ? "(yield)"
        : `(yield ${compileExpr(args[0], env)})`;
    case "effect/succeed":
      return `Effect.succeed(${compileExpr(args[0], env)})`;
    case "effect/fail":
      return `Effect.fail(${compileExpr(args[0], env)})`;
    case "effect/map":
      return `Effect.map(${compileExpr(args[0], env)}, ${compileExpr(args[1], env)})`;
    case "effect/flatMap":
      return `Effect.flatMap(${compileExpr(args[0], env)}, ${compileExpr(args[1], env)})`;
    case "effect/forEach":
      return `Effect.forEach(${args.map((a) => compileExpr(a, env)).join(", ")})`;
    case "effect/try":
      return `Effect.try({ catch: ${compileExpr(args[1], env)}, try: ${compileExpr(args[0], env)} })`;
    case "effect/sync":
      return `Effect.sync(${compileExpr(args[0], env)})`;
    case "effect/suspend":
      return `Effect.suspend(${compileExpr(args[0], env)})`;
    case "effect/void":
      return "Effect.void";
    default:
      return undefined;
  }
};

const compileTemplate = (args: readonly unknown[], env: CompileEnv): string => {
  const parts = args.map((part) => {
    if (typeof part === "string" && !isKnownIdent(part, env)) {
      return escapeTemplateChunk(part);
    }
    if (
      Array.isArray(part) &&
      part[0] === "quote" &&
      typeof part[1] === "string"
    ) {
      return escapeTemplateChunk(part[1]);
    }
    return `\${${stripOuterParens(compileExpr(part, env))}}`;
  });
  return `\`${parts.join("")}\``;
};

const formatKeyProp = (k: string, valTs: string): string =>
  IDENT_REGEX.test(k) && valTs === k ? k : `${JSON.stringify(k)}: ${valTs}`;

const compileObjectSpreadTuple = (
  entry: readonly unknown[],
  env: CompileEnv
): string | undefined => {
  const [tag] = entry;
  if (tag === "...") {
    return `...(${compileExpr(entry[1], env)})`;
  }
  if (tag === "computed" && entry.length === 3) {
    return `[${stripOuterParens(compileExpr(entry[1], env))}]: ${stripOuterParens(compileExpr(entry[2], env))}`;
  }
  if (tag === "getter" && entry.length === 3) {
    const bodyTs =
      emitStmtOrBlockBody(entry[2], env, "  ") ??
      emitStatementReturn(entry[2], env, "  ");
    return `get ${String(entry[1])}() {\n${bodyTs}\n}`;
  }
  if ((tag === "when" || tag === "unless") && entry.length === 4) {
    const keyProp = formatKeyProp(
      String(entry[2]),
      stripOuterParens(compileExpr(entry[3], env))
    );
    const condTs = stripOuterParens(compileExpr(entry[1], env));
    return tag === "unless"
      ? `...(${condTs} ? {} : { ${keyProp} })`
      : `...(${condTs} ? { ${keyProp} } : {})`;
  }
  if ((tag === "kv" || tag === "prop") && entry.length === 3) {
    return formatKeyProp(
      String(entry[1]),
      stripOuterParens(compileExpr(entry[2], env))
    );
  }
  return undefined;
};

const compileObjectSpreadEntry = (entry: unknown, env: CompileEnv): string => {
  if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
    return Object.entries(entry)
      .map(([k, v]) => formatKeyProp(k, stripOuterParens(compileExpr(v, env))))
      .join(", ");
  }
  if (Array.isArray(entry) && entry.length >= 2) {
    const compiled = compileObjectSpreadTuple(entry, env);
    if (compiled !== undefined) {
      return compiled;
    }
  }
  return `...(${compileExpr(entry, env)})`;
};

const compileObjectSpread = (
  entries: readonly unknown[],
  env: CompileEnv
): string =>
  `{ ${entries
    .map((e) => compileObjectSpreadEntry(e, env))
    .filter((s) => s.length > 0)
    .join(", ")} }`;

const compileInteropCall = (
  head: string,
  args: readonly unknown[],
  env: CompileEnv
): string | undefined => {
  switch (head) {
    case "as":
      return `(${compileExpr(args[0], env)} as ${String(args[1])})`;
    case "??": {
      if (args.length < 2) {
        throw new Error(`"??" takes at least 2 arguments, got ${args.length}`);
      }
      let acc = compileExpr(args[0], env);
      for (let i = 1; i < args.length; i += 1) {
        acc = `(${acc} ?? ${compileExpr(args[i], env)})`;
      }
      return acc;
    }
    case "in-op":
      return `(${compileExpr(args[0], env)} in ${compileExpr(args[1], env)})`;
    case "instanceof":
      return `(${compileExpr(args[0], env)} instanceof ${String(args[1])})`;
    case "typeof":
      return `(typeof ${compileExpr(args[0], env)})`;
    case "new":
      return `new ${String(args[0])}(${args
        .slice(1)
        .map((a) => compileExpr(a, env))
        .join(", ")})`;
    case "regex":
      return `/${String(args[0])}/${args.length >= 2 ? String(args[1]) : ""}`;
    case ".": {
      if (args.length !== 2) {
        throw new Error(
          `"." takes exactly 2 arguments (object, property), got ${args.length}`
        );
      }
      const objTs = compileExpr(args[0], env);
      return objTs === "super"
        ? `super.${String(args[1])}`
        : `${wrapRecv(objTs)}.${String(args[1])}`;
    }
    case "?.": {
      if (args.length !== 2) {
        throw new Error(
          `"?." takes exactly 2 arguments (object, property), got ${args.length}`
        );
      }
      return `${wrapRecv(compileExpr(args[0], env))}?.${String(args[1])}`;
    }
    case ".call": {
      const objTs = compileExpr(args[0], env);
      const recv =
        objTs === "super"
          ? `super.${String(args[1])}`
          : `${wrapRecv(objTs)}.${String(args[1])}`;
      return `${recv}(${args
        .slice(2)
        .map((a) => compileExpr(a, env))
        .join(", ")})`;
    }
    case "index":
      return `${wrapRecv(compileExpr(args[0], env))}[${compileExpr(args[1], env)}]`;
    case "template":
      return compileTemplate(args, env);
    case "undefined":
      return "undefined";
    case "null":
      return "null";
    case "global":
      return String(args[0]);
    case "spread":
      return `...(${compileExpr(args[0], env)})`;
    case "object/spread":
      return compileObjectSpread(args, env);
    case "ts/bigint":
      return `${String(args[0])}n`;
    case "ts/satisfies":
      return `(${compileExpr(args[0], env)} satisfies ${String(args[1])})`;
    case "ts/call":
      return `${wrapRecv(compileExpr(args[0], env))}(${args
        .slice(1)
        .map((a) => compileExpr(a, env))
        .join(", ")})`;
    case "ts/call-t":
      return `${stripOuterParens(compileExpr(args[0], env))}<${String(args[1])}>(${args
        .slice(2)
        .map((a) => compileExpr(a, env))
        .join(", ")})`;
    case "ts/inst":
      return `${stripOuterParens(compileExpr(args[0], env))}<${String(args[1])}>`;
    case "ts/opt-call":
      return `(${compileExpr(args[0], env)})?.(${args
        .slice(1)
        .map((a) => compileExpr(a, env))
        .join(", ")})`;
    case "ts/opt-mcall":
      return `${wrapRecv(compileExpr(args[0], env))}?.${String(args[1])}(${args
        .slice(2)
        .map((a) => compileExpr(a, env))
        .join(", ")})`;
    case "ts/opt-index":
      return `${wrapRecv(compileExpr(args[0], env))}?.[${compileExpr(args[1], env)}]`;
    case "ts/async-lambda":
      return compileFnLike("async-lambda", args, env);
    case "ts/fn":
      return compileFnLike("fn-expr", args, env);
    case "ts/gen":
      return compileFnLike("gen-expr", args, env);
    case "ts/await":
      return `(await ${compileExpr(args[0], env)})`;
    case "bigint/from":
      return `BigInt(${compileExpr(args[0], env)})`;
    case "number/fromBigint":
      return `Number(${compileExpr(args[0], env)})`;
    case "number/isFinite":
      return `Number.isFinite(${compileExpr(args[0], env)})`;
    case "number/isSafeInteger":
      return `Number.isSafeInteger(${compileExpr(args[0], env)})`;
    case "func/raise":
      return `((): never => { throw new Error(String(${compileExpr(args[0], env)})); })()`;
    default:
      return undefined;
  }
};

/** Sorted canonical list of every slash-qualified operator compiled by extract-ts-core. */
export const SUPPORTED_SPEC_OPERATORS: readonly string[] = [
  ...new Set(
    [
      ...Object.keys(BINARY_OPS),
      ...Object.keys(UNARY_CALLS),
      ...Object.keys(SPECIAL_CALLS),
      ...EXTRA_SLASH_OPERATORS,
    ].filter((op) => op.includes("/"))
  ),
].sort();

const compileCall = (
  head: string,
  args: readonly unknown[],
  env: CompileEnv
): string => {
  const special = SPECIAL_CALLS[head];
  if (special !== undefined) {
    return special(args, env);
  }
  const host =
    compileContainerCall(head, args, env) ??
    compileEffectCall(head, args, env) ??
    compileInteropCall(head, args, env);
  if (host !== undefined) {
    return host;
  }
  const unary = UNARY_CALLS[head];
  if (unary !== undefined && args.length === 1) {
    return unary(compileExpr(args[0], env), env);
  }
  const binOp = BINARY_OPS[head];
  if (binOp !== undefined && args.length === 2) {
    const isNumBin = head.startsWith("number/");
    const isStrBin = head.startsWith("string/");
    let lhs = compileExpr(args[0], env);
    let rhs = compileExpr(args[1], env);
    if (isNumBin) {
      const numTy = env.numericMode === "bigint" ? "bigint" : "number";
      lhs = asDyn(lhs, numTy, env);
      rhs = asDyn(rhs, numTy, env);
    } else if (isStrBin) {
      lhs = asDyn(lhs, "string", env);
      rhs = asDyn(rhs, "string", env);
    }
    return `(${lhs} ${binOp} ${rhs})`;
  }
  if (isKnownIdent(head, env)) {
    const expectedTys = env.fnParamTypes?.[head];
    return `${head}(${args
      .map((a, idx) => {
        const compiled = compileExpr(a, env);
        const expected = expectedTys?.[idx];
        if (
          env.dynamicTypes !== true ||
          expected === undefined ||
          expected === "unknown" ||
          expected.includes("=>")
        ) {
          return compiled;
        }
        const inferred = inferExprType(a, env);
        if (inferred !== undefined && returnTypeMatches(inferred, expected)) {
          return compiled;
        }
        return asDyn(compiled, expected, env);
      })
      .join(", ")})`;
  }
  throw new Error(
    `Unsupported Pure Lion Core call head: ${JSON.stringify(head)}`
  );
};

/** Compiles a Pure Lion Core expression into a TypeScript expression string. */
export const compileExpr = (expr: unknown, env: CompileEnv): string => {
  if (expr === null) {
    return env.nullAsUndefined ? "undefined" : "null";
  }
  if (typeof expr === "boolean") {
    return JSON.stringify(expr);
  }
  if (typeof expr === "number") {
    return compileNumberLiteral(expr, env);
  }
  if (typeof expr === "string") {
    return isKnownIdent(expr, env) ? expr : JSON.stringify(expr);
  }
  if (Array.isArray(expr)) {
    if (expr.length === 0 || typeof expr[0] !== "string") {
      throw new Error(`Invalid Pure Lion Core form: ${JSON.stringify(expr)}`);
    }
    return compileCall(expr[0], expr.slice(1), env);
  }
  if (typeof expr === "object") {
    const entries = Object.entries(expr as Record<string, unknown>).map(
      ([k, v]) => {
        const valTs = compileExpr(v, env);
        return IDENT_REGEX.test(k) && valTs === k
          ? k
          : `${JSON.stringify(k)}: ${valTs}`;
      }
    );
    return `{ ${entries.join(", ")} }`;
  }
  throw new Error(`Unsupported Pure Lion Core literal: ${String(expr)}`);
};

const {
  emitBlockBody,
  emitCondStatements,
  emitStatementReturn,
  emitStmt,
  emitStmtOrBlockBody,
} = createStmtEmitter((expr, env) => compileExpr(expr, env));

interface CallCounts {
  readonly nonTail: number;
  readonly tail: number;
}

const ZERO_CALLS: CallCounts = { nonTail: 0, tail: 0 };

const addCounts = (a: CallCounts, b: CallCounts): CallCounts => ({
  nonTail: a.nonTail + b.nonTail,
  tail: a.tail + b.tail,
});

const countListCalls = (
  items: readonly unknown[],
  fnName: string,
  inTail: boolean
): CallCounts =>
  items.reduce<CallCounts>(
    (acc, item) => addCounts(acc, countSelfCalls(item, fnName, inTail)),
    ZERO_CALLS
  );

const countCondCalls = (
  clauses: readonly unknown[],
  fnName: string,
  inTail: boolean
): CallCounts =>
  clauses.reduce<CallCounts>((acc, clause) => {
    if (!Array.isArray(clause) || clause.length !== 2) {
      return acc;
    }
    const testCounts =
      clause[0] === "else"
        ? ZERO_CALLS
        : countSelfCalls(clause[0], fnName, false);
    const bodyCounts = countSelfCalls(clause[1], fnName, inTail);
    return addCounts(acc, addCounts(testCounts, bodyCounts));
  }, ZERO_CALLS);

/** Checks whether all self-calls to `fnName` inside `expr` are in tail position. */
const countSelfCalls = (
  expr: unknown,
  fnName: string,
  inTail: boolean
): CallCounts => {
  if (!Array.isArray(expr) || expr.length === 0) {
    if (expr !== null && typeof expr === "object" && !Array.isArray(expr)) {
      return countListCalls(Object.values(expr), fnName, false);
    }
    return ZERO_CALLS;
  }
  const head = expr[0];
  if (head === "quote" || head === "lambda") {
    return ZERO_CALLS;
  }
  if (head === "begin" && expr.length >= 2) {
    return addCounts(
      countListCalls(expr.slice(1, -1), fnName, false),
      countSelfCalls(expr.at(-1), fnName, inTail)
    );
  }
  if (head === "cond") {
    return countCondCalls(expr.slice(1), fnName, inTail);
  }
  const own: CallCounts = {
    nonTail: head === fnName && !inTail ? 1 : 0,
    tail: head === fnName && inTail ? 1 : 0,
  };
  return addCounts(own, countListCalls(expr.slice(1), fnName, false));
};

const tableConstName = (fnName: string): string =>
  `${fnName.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase()}_TABLE`;

const emitTableFunction = (
  fn: LionFunctionSpec,
  matched: CondDispatchMatch,
  header: string,
  env: CompileEnv
): string => {
  const tableName = tableConstName(fn.name);
  const sortedTable = [...matched.table].sort(([a], [b]) => a.localeCompare(b));
  const rows = sortedTable
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${compileExpr(v, env)},`)
    .join("\n");
  const fallbackTs = compileExpr(matched.fallback, env);
  const keyExpr = asDyn(matched.keyVar, "string", env);
  const lookup =
    fallbackTs === "undefined"
      ? `${tableName}[${keyExpr}]`
      : `${tableName}[${keyExpr}] ?? ${fallbackTs}`;
  return [
    `const ${tableName}: Readonly<Record<string, ${fn.returns}>> = {`,
    rows,
    "};",
    "",
    `${header}\n  ${lookup};`,
  ].join("\n");
};

const TRAILING_CONTINUE_REGEX = /\n {4}continue;$/;

const collectMutatedTailParams = (
  expr: unknown,
  fnName: string,
  params: readonly string[],
  mutated: Set<string>
): void => {
  if (!Array.isArray(expr) || expr.length === 0) {
    return;
  }
  const head = expr[0];
  if (head === fnName && expr.length - 1 === params.length) {
    for (let i = 0; i < params.length; i += 1) {
      if (expr[i + 1] !== params[i]) {
        mutated.add(params[i] as string);
      }
    }
    return;
  }
  if (head === "begin") {
    collectMutatedTailParams(expr.at(-1), fnName, params, mutated);
    return;
  }
  if (head === "cond") {
    for (let i = 1; i < expr.length; i += 1) {
      const clause = expr[i];
      if (Array.isArray(clause) && clause.length === 2) {
        collectMutatedTailParams(clause[1], fnName, params, mutated);
      }
    }
  }
};

const emitTailRecursiveFunction = (
  fn: LionFunctionSpec,
  header: string,
  env: CompileEnv
): string => {
  const paramNames = fn.params.map(([p]) => p);
  const mutated = new Set<string>();
  collectMutatedTailParams(fn.body, fn.name, paramNames, mutated);
  const renamedHeader = header.replace(
    `(${fn.params.map(([n, t]) => `${n}: ${t}`).join(", ")})`,
    `(${fn.params
      .map(([n, t]) => `${mutated.has(n) ? `__init_${n}` : n}: ${t}`)
      .join(", ")})`
  );
  const initLets = paramNames
    .filter((p) => mutated.has(p))
    .map((p) => `  let ${p} = __init_${p};`);
  const loopBody = emitStatementReturn(fn.body, env, "    ", {
    name: fn.name,
    params: paramNames,
  }).replace(TRAILING_CONTINUE_REGEX, "");
  return [
    `${renamedHeader} {`,
    ...initLets,
    "  while (true) {",
    loopBody,
    "  }",
    "};",
  ].join("\n");
};

const hasNestedControl = (clauses: readonly unknown[]): boolean =>
  clauses.some(
    (c) =>
      Array.isArray(c) &&
      Array.isArray(c[1]) &&
      (c[1][0] === "begin" || c[1][0] === "cond")
  );

const isFlatBoolCond = (
  clauses: readonly unknown[],
  env: CompileEnv
): boolean => {
  if (clauses.length < 2 || hasNestedControl(clauses)) {
    return false;
  }
  for (let i = 0; i < clauses.length; i += 1) {
    const clause = clauses[i];
    if (!Array.isArray(clause) || clause.length !== 2) {
      return false;
    }
    if (clause[0] === "else") {
      return (
        i === clauses.length - 1 && inferExprType(clause[1], env) === "boolean"
      );
    }
    if (
      (clause[1] !== true && clause[1] !== false) ||
      inferExprType(clause[0], env) !== "boolean"
    ) {
      return false;
    }
  }
  return false;
};

const paramLocalName = (raw: string): string => {
  const noRest = raw.startsWith("...") ? raw.slice(3) : raw;
  return noRest.endsWith("?") ? noRest.slice(0, -1) : noRest;
};

const isInferrableDefault = (type: string, defTs: string): boolean =>
  (type === "boolean" && (defTs === "true" || defTs === "false")) ||
  (type === "number" && isNumberLitStr(defTs)) ||
  (type === "string" && isSimpleStrLit(defTs));

const emitParam = (param: LionParamSpec, env: CompileEnv): string => {
  const [name, type] = param;
  if (param.length === 3) {
    const defTs = stripOuterParens(compileExpr(param[2], env));
    if (type === "" || isInferrableDefault(type, defTs)) {
      return `${name} = ${defTs}`;
    }
    return `${name}: ${type} = ${defTs}`;
  }
  return type === "" ? name : `${name}: ${type}`;
};

const emitArrowFunctionBody = (
  fn: LionFunctionSpec,
  header: string,
  env: CompileEnv
): string => {
  const selfCalls = countSelfCalls(fn.body, fn.name, true);
  if (selfCalls.tail > 0 && selfCalls.nonTail === 0) {
    return emitTailRecursiveFunction(fn, header, env);
  }
  if (Array.isArray(fn.body) && fn.body[0] === "cond") {
    const clauses = fn.body.slice(1);
    const matched = matchStringTableCond(clauses, env);
    if (matched !== undefined) {
      return emitTableFunction(fn, matched, header, env);
    }
    if (
      (fn.body.length >= 4 || hasNestedControl(clauses)) &&
      !isFlatBoolCond(clauses, env)
    ) {
      return `${header} {\n${emitCondStatements(clauses, env, "  ")}\n};`;
    }
  }
  const blockTs = emitStmtOrBlockBody(fn.body, env, "  ");
  if (blockTs !== undefined) {
    return `${header} {\n${blockTs}\n};`;
  }
  const exprTs = coerceReturnExpr(
    fn.body,
    stripOuterParens(compileExpr(fn.body, env)),
    env
  );
  const safeExpr = exprTs.startsWith("{") ? `(${exprTs})` : exprTs;
  return `${header}\n  ${safeExpr};`;
};

const emitFunction = (
  fn: LionFunctionSpec,
  siblings: ReadonlySet<string>,
  imported: ReadonlySet<string>,
  moduleNumericMode: "bigint" | "number",
  dynamicTypes: boolean,
  fnReturns: Readonly<Record<string, string>>,
  fnParamTypes: Readonly<Record<string, readonly string[]>>
): string => {
  const numericMode = fn.numericMode ?? moduleNumericMode;
  const paramTypes: Record<string, string> = {};
  for (const [name, type] of fn.params) {
    paramTypes[paramLocalName(name)] = type;
  }
  const locals = new Set(fn.params.map(([name]) => paramLocalName(name)));
  for (const extra of fn.localNames ?? []) {
    locals.add(extra);
  }
  const env: CompileEnv = {
    dynamicTypes,
    fnParamTypes,
    fnReturns,
    imported,
    locals,
    nullAsUndefined: fn.nullAsUndefined === true,
    numericMode,
    paramTypes,
    returnAsNumber: numericMode === "bigint" && fn.returns === "number",
    returnType: fn.returns,
    siblings,
  };
  const paramsTs = fn.params.map((p) => emitParam(p, env)).join(", ");
  const exp = fn.export === false ? "" : "export ";
  const doc = fn.doc ? `/** ${escapeJsDoc(fn.doc)} */\n` : "";
  const typeParams = fn.typeParams ? `<${fn.typeParams}>` : "";
  const retAnn = fn.returns === "" ? "" : `: ${fn.returns}`;
  if (fn.generator === true || fn.functionDecl === true) {
    const asyncKw = fn.async === true ? "async " : "";
    const star = fn.generator === true ? "*" : "";
    const declHeader = `${doc}${exp}${asyncKw}function${star} ${fn.name}${typeParams}(${paramsTs})${retAnn}`;
    const bodyTs =
      emitStmtOrBlockBody(fn.body, env, "  ") ??
      emitStatementReturn(fn.body, env, "  ");
    return `${declHeader} {\n${bodyTs}\n}`;
  }
  const asyncPrefix = fn.async === true ? "async " : "";
  const header = `${doc}${exp}const ${fn.name} = ${asyncPrefix}${typeParams}(${paramsTs})${retAnn} =>`;
  return emitArrowFunctionBody(fn, header, env);
};

const emitConstant = (
  c: LionConstantSpec,
  siblings: ReadonlySet<string>,
  imported: ReadonlySet<string>,
  moduleNumericMode: "bigint" | "number"
): string => {
  const env: CompileEnv = {
    imported,
    locals: new Set(),
    nullAsUndefined: false,
    numericMode: c.numericMode ?? moduleNumericMode,
    siblings,
  };
  const exp = c.export === false ? "" : "export ";
  const doc = c.doc ? `/** ${escapeJsDoc(c.doc)} */\n` : "";
  const kw = c.mutable === true ? "let" : "const";
  const typeAnn = c.type ? `: ${c.type}` : "";
  if (!Object.hasOwn(c, "value")) {
    return `${doc}${exp}${kw} ${c.name}${typeAnn};`;
  }
  return `${doc}${exp}${kw} ${c.name}${typeAnn} = ${stripOuterParens(compileExpr(c.value, env))};`;
};

const emitClassField = (f: LionClassFieldSpec, env: CompileEnv): string => {
  const doc = f.doc ? `  /** ${escapeJsDoc(f.doc)} */\n` : "";
  const mods = f.modifiers ? `${f.modifiers} ` : "";
  const opt = f.optional === true ? "?" : "";
  const typeAnn = f.type ? `: ${f.type}` : "";
  const initPart = Object.hasOwn(f, "init")
    ? ` = ${stripOuterParens(compileExpr(f.init, env))}`
    : "";
  return `${doc}  ${mods}${f.name}${opt}${typeAnn}${initPart};`;
};

const emitMethodSig = (m: LionClassMethodSpec, paramsTs: string): string => {
  const mods = m.modifiers ? `${m.modifiers} ` : "";
  const retAnn = m.returns === undefined ? "" : `: ${m.returns}`;
  const mKind: unknown = m.kind ?? "method";
  if (mKind === "constructor") {
    return `${mods}constructor(${paramsTs})`;
  }
  if (mKind === "get") {
    return `${mods}get ${m.name}()${retAnn}`;
  }
  if (mKind === "set") {
    return `${mods}set ${m.name}(${paramsTs})`;
  }
  if (mKind !== "method") {
    throw new Error(
      `Invalid classMethod.kind ${JSON.stringify(mKind)} on ${JSON.stringify(m.name)} (allowed: constructor, get, method, set)`
    );
  }
  const typeParams = m.typeParams ? `<${m.typeParams}>` : "";
  const asyncKw = m.async === true ? "async " : "";
  const star = m.generator === true ? "*" : "";
  return `${mods}${asyncKw}${star}${m.name}${typeParams}(${paramsTs})${retAnn}`;
};

const methodReturnType = (
  m: LionClassMethodSpec,
  isVoid: boolean
): string | undefined => {
  if (isVoid) {
    return "void";
  }
  return m.returns;
};

const emitClassMethod = (
  m: LionClassMethodSpec,
  baseEnv: CompileEnv
): string => {
  const locals = new Set(baseEnv.locals);
  locals.add("this");
  locals.add("super");
  const paramTypes: Record<string, string> = {};
  for (const [name, type] of m.params) {
    const clean = paramLocalName(name);
    locals.add(clean);
    paramTypes[clean] = type;
  }
  for (const extra of m.localNames ?? []) {
    locals.add(extra);
  }
  const isVoid =
    m.kind === "constructor" || m.kind === "set" || m.returns === "void";
  const retTy = methodReturnType(m, isVoid);
  const env: CompileEnv = {
    ...baseEnv,
    locals,
    paramTypes,
    ...(retTy === undefined ? {} : { returnType: retTy }),
  };
  const doc = m.doc ? `  /** ${escapeJsDoc(m.doc)} */\n` : "";
  const paramsTs = m.params.map((p) => emitParam(p, env)).join(", ");
  const sig = emitMethodSig(m, paramsTs);
  const blockTs = emitStmtOrBlockBody(m.body, env, "    ");
  let bodyTs: string;
  if (blockTs !== undefined) {
    bodyTs = blockTs;
  } else if (isVoid) {
    bodyTs = emitStmt(m.body, env, "    ");
  } else {
    bodyTs = emitStatementReturn(m.body, env, "    ");
  }
  return `${doc}  ${sig} {\n${bodyTs}\n  }`;
};

const emitClass = (
  cls: LionClassSpec,
  siblings: ReadonlySet<string>,
  imported: ReadonlySet<string>,
  moduleNumericMode: "bigint" | "number",
  dynamicTypes: boolean,
  fnReturns: Readonly<Record<string, string>>,
  fnParamTypes: Readonly<Record<string, readonly string[]>>
): string => {
  const baseEnv: CompileEnv = {
    dynamicTypes,
    fnParamTypes,
    fnReturns,
    imported,
    locals: new Set(["this", "super"]),
    nullAsUndefined: false,
    numericMode: moduleNumericMode,
    siblings,
  };
  const doc = cls.doc ? `/** ${escapeJsDoc(cls.doc)} */\n` : "";
  const exp = cls.export === false ? "" : "export ";
  const abs = cls.abstract === true ? "abstract " : "";
  const typeParams = cls.typeParams ? `<${cls.typeParams}>` : "";
  const ext = cls.extends ? ` extends ${cls.extends}` : "";
  const impl = cls.implements ? ` implements ${cls.implements}` : "";
  const fieldLines = (cls.fields ?? []).map((f) => emitClassField(f, baseEnv));
  const methodLines = (cls.methods ?? []).map((m) =>
    emitClassMethod(m, baseEnv)
  );
  const members = [...fieldLines, ...methodLines];
  if (members.length === 0) {
    return `${doc}${exp}${abs}class ${cls.name}${typeParams}${ext}${impl} {}`;
  }
  return `${doc}${exp}${abs}class ${cls.name}${typeParams}${ext}${impl} {\n${members.join("\n\n")}\n}`;
};

/** Emits unformatted TypeScript source for a verified `LionModuleSpec`. */
export const emitModuleRaw = (
  spec: LionModuleSpec,
  specRelPath: string,
  theorems: readonly TheoremVerificationSummary[]
): string => {
  const moduleNumericMode = spec.numericMode ?? "number";
  const siblings = new Set([
    ...spec.functions.map((f) => f.name),
    ...(spec.constants ?? []).map((c) => c.name),
    ...(spec.classes ?? []).map((c) => c.name),
  ]);
  const imported = collectImportedSet(spec.imports);
  const header = emitModuleHeader(spec, specRelPath, theorems);
  const barrel = emitBarrel(spec.barrel, {
    compareKey: compareImportKey,
    emitImport: emitImportLine,
    emitReExport: emitReExportLine,
  });
  const importBlocks = [
    ...(spec.imports ?? []).map(emitImportLine),
    ...barrel.imports,
  ];
  const reExportBlocks = [
    ...(spec.reExports ?? []).map(emitReExportLine),
    ...barrel.reExports,
  ];
  const typeDeclBlocks = emitTypeDeclBlocks(spec);
  const constBlocks = (spec.constants ?? [])
    .filter((c) => c.afterFunctions !== true)
    .map((c) => emitConstant(c, siblings, imported, moduleNumericMode));
  const lateConstBlocks = (spec.constants ?? [])
    .filter((c) => c.afterFunctions === true)
    .map((c) => emitConstant(c, siblings, imported, moduleNumericMode));
  const dynamicTypes = spec.dynamicTypes === true;
  const fnReturns: Record<string, string> = {};
  const fnParamTypes: Record<string, readonly string[]> = {};
  for (const fn of spec.functions) {
    fnReturns[fn.name] = fn.returns.includes(" is ") ? "boolean" : fn.returns;
    fnParamTypes[fn.name] = fn.params.map(([, type]) => type);
  }
  const emitCls = (c: LionClassSpec): string =>
    emitClass(
      c,
      siblings,
      imported,
      moduleNumericMode,
      dynamicTypes,
      fnReturns,
      fnParamTypes
    );
  const classBlocks = (spec.classes ?? [])
    .filter((c) => c.afterFunctions !== true)
    .map(emitCls);
  const lateClassBlocks = (spec.classes ?? [])
    .filter((c) => c.afterFunctions === true)
    .map(emitCls);
  const fnBlocks = spec.functions.map((fn) =>
    emitFunction(
      fn,
      siblings,
      imported,
      moduleNumericMode,
      dynamicTypes,
      fnReturns,
      fnParamTypes
    )
  );
  const helperBlocks =
    dynamicTypes && fnBlocks.some((b) => b.includes("__get("))
      ? [
          "const __get = (o: unknown, k: string, fb: unknown): unknown =>\n  Object.hasOwn(o as Record<string, unknown>, k)\n    ? (o as Record<string, unknown>)[k]\n    : fb;",
        ]
      : [];
  const topEnv: CompileEnv = {
    dynamicTypes,
    fnParamTypes,
    fnReturns,
    imported,
    locals: new Set(),
    nullAsUndefined: false,
    numericMode: moduleNumericMode,
    siblings,
  };
  const stmtBlocks = (spec.statements ?? []).map((s) =>
    emitStmt(s, topEnv, "")
  );
  const exportNamesBlock =
    (spec.exportNames ?? []).length > 0
      ? [`export { ${(spec.exportNames ?? []).join(", ")} };`]
      : [];

  const sections = [
    header,
    ...(importBlocks.length > 0 ? [importBlocks.join("\n")] : []),
    ...(reExportBlocks.length > 0 ? [reExportBlocks.join("\n")] : []),
    ...typeDeclBlocks,
    ...constBlocks,
    ...classBlocks,
    ...helperBlocks,
    ...fnBlocks,
    ...lateClassBlocks,
    ...lateConstBlocks,
    ...stmtBlocks,
    ...barrel.registries,
    ...exportNamesBlock,
  ];
  return `${sections.join("\n\n")}\n`;
};
