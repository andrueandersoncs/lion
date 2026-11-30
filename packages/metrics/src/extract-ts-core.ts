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

export interface LionImportSpec {
  readonly from: string;
  readonly fromSpec?: string;
  readonly lionAliases?: Readonly<Record<string, string>>;
  readonly names?: readonly string[];
  readonly typeNames?: readonly string[];
}

export interface LionConstantSpec {
  readonly doc?: string;
  readonly export?: boolean;
  readonly name: string;
  readonly numericMode?: "bigint" | "number";
  readonly type?: string;
  readonly value: unknown;
}

export interface LionFunctionSpec {
  readonly body: unknown;
  readonly doc?: string;
  readonly export?: boolean;
  readonly name: string;
  readonly nullAsUndefined?: boolean;
  readonly numericMode?: "bigint" | "number";
  readonly params: readonly (readonly [string, string])[];
  readonly returns: string;
  readonly typeParams?: string;
}

export interface LionTheoremSpec {
  readonly goal?: unknown;
  readonly kind?: "calc" | "invariant" | "prove";
  readonly name: string;
  readonly spec?: unknown;
}

export interface LionModuleSpec {
  readonly constants?: readonly LionConstantSpec[];
  readonly description: string;
  readonly dynamicTypes?: boolean;
  readonly functions: readonly LionFunctionSpec[];
  readonly imports?: readonly LionImportSpec[];
  readonly interfaces?: Readonly<Record<string, string>>;
  readonly module: string;
  readonly numericMode?: "bigint" | "number";
  readonly target: string;
  readonly theorems: readonly LionTheoremSpec[];
  readonly types?: Readonly<Record<string, string>>;
}

export interface TheoremVerificationSummary {
  readonly error?: string;
  readonly kind: "calc" | "invariant" | "prove";
  readonly name: string;
  readonly proofValid: boolean;
  readonly proved: boolean;
}

export interface CompileEnv {
  readonly dynamicTypes?: boolean;
  readonly fnParamTypes?: Readonly<Record<string, readonly string[]>>;
  readonly fnReturns?: Readonly<Record<string, string>>;
  readonly imported: ReadonlySet<string>;
  readonly locals: ReadonlySet<string>;
  readonly nullAsUndefined: boolean;
  readonly numericMode: "bigint" | "number";
  readonly paramTypes?: Readonly<Record<string, string>>;
  readonly returnAsNumber?: boolean;
  readonly returnType?: string;
  readonly siblings: ReadonlySet<string>;
}

const BINARY_OPS: Readonly<Record<string, string>> = {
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

const isKnownIdent = (name: string, env: CompileEnv): boolean =>
  env.locals.has(name) || env.siblings.has(name) || env.imported.has(name);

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

const groupThousands = (digits: string): string => {
  if (digits.length <= 3) {
    return digits;
  }
  const split = digits.length - 3;
  return `${groupThousands(digits.slice(0, split))}_${digits.slice(split)}`;
};

const compileNumberLiteral = (value: number, env: CompileEnv): string => {
  if (env.numericMode === "bigint" && Number.isInteger(value)) {
    return `${value}n`;
  }
  if (Number.isInteger(value) && Math.abs(value) >= 10_000) {
    const sign = value < 0 ? "-" : "";
    return `${sign}${groupThousands(String(Math.abs(value)))}`;
  }
  return JSON.stringify(value);
};

const compileLiteral = (value: unknown, env: CompileEnv): string => {
  if (value === null) {
    return env.nullAsUndefined ? "undefined" : "null";
  }
  if (typeof value === "number") {
    return compileNumberLiteral(value, env);
  }
  return JSON.stringify(value);
};

export const stripOuterParens = (ts: string): string => {
  if (!(ts.startsWith("(") && ts.endsWith(")"))) {
    return ts;
  }
  let depth = 0;
  for (let i = 0; i < ts.length - 1; i += 1) {
    if (ts[i] === "(") {
      depth += 1;
    } else if (ts[i] === ")") {
      depth -= 1;
      if (depth === 0) {
        return ts;
      }
    }
  }
  return ts.slice(1, -1);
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
  const testTs = stripOuterParens(rawTest);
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

const DIGIT_CHARS = "0123456789";

const isNumberLitStr = (text: string): boolean => {
  const digits = text.startsWith("-") ? text.slice(1) : text;
  return (
    digits.length > 0 &&
    Array.from(digits).every((ch) => DIGIT_CHARS.includes(ch))
  );
};

const isSimpleStrLit = (text: string): boolean =>
  text.length >= 2 &&
  text.startsWith('"') &&
  text.endsWith('"') &&
  !text.slice(1, -1).includes('"');

const alreadyTypedAs = (ts: string, ty: string): boolean => {
  if (ty === "boolean") {
    return (
      ts === "true" ||
      ts === "false" ||
      ts.startsWith("Array.isArray(") ||
      ts.startsWith("Object.hasOwn(") ||
      ts.startsWith("Number.isInteger(") ||
      ts.startsWith("(typeof (") ||
      ts.startsWith("!(")
    );
  }
  if (ty === "number") {
    return (
      isNumberLitStr(ts) ||
      ts.endsWith(".length") ||
      ts.startsWith("Math.") ||
      ts.startsWith("Number(")
    );
  }
  if (ty === "string") {
    return (
      isSimpleStrLit(ts) ||
      (ts.length >= 2 && ts.startsWith("`") && ts.endsWith("`")) ||
      ts.startsWith("String(") ||
      ts.startsWith("JSON.stringify(")
    );
  }
  if (ty === "readonly unknown[]") {
    return (
      ts.startsWith("Object.keys(") ||
      ts.startsWith("Object.values(") ||
      ts.startsWith("Object.entries(") ||
      ts.startsWith("Array.from(")
    );
  }
  return false;
};

const paramMatchesType = (ts: string, ty: string, env: CompileEnv): boolean => {
  const pTy = env.paramTypes?.[ts];
  if (pTy === undefined) {
    return false;
  }
  return (
    pTy === ty ||
    (ty === "readonly unknown[]" && pTy.endsWith("[]")) ||
    (ty === "Record<string, unknown>" &&
      pTy === "Readonly<Record<string, unknown>>")
  );
};

const asDyn = (ts: string, type: string, env: CompileEnv): string =>
  env.dynamicTypes === true &&
  !alreadyTypedAs(ts, type) &&
  !paramMatchesType(ts, type, env)
    ? `(${ts} as unknown as ${type})`
    : ts;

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

const compileLambda = (args: readonly unknown[], env: CompileEnv): string => {
  if (args.length !== 2 || !Array.isArray(args[0])) {
    throw new Error(`Invalid lambda form: ${JSON.stringify(args)}`);
  }
  const params = args[0] as readonly string[];
  const paramList =
    env.dynamicTypes === true
      ? params.map((p) => `${p}: unknown`).join(", ")
      : params.join(", ");
  const nextLocals = new Set(env.locals);
  const nextParamTypes: Record<string, string> = {
    ...(env.paramTypes ?? {}),
  };
  for (const p of params) {
    nextLocals.add(p);
    nextParamTypes[p] = "unknown";
  }
  const nextEnv: CompileEnv = {
    ...env,
    locals: nextLocals,
    paramTypes: nextParamTypes,
  };
  const body = args[1];
  if (Array.isArray(body) && body[0] === "begin" && body.length >= 2) {
    return `((${paramList}) => {\n${emitBlockBody(body.slice(1), nextEnv, "  ")}\n})`;
  }
  if (
    Array.isArray(body) &&
    body[0] === "cond" &&
    (body.length >= 4 || hasNestedControl(body.slice(1)))
  ) {
    return `((${paramList}) => {\n${emitCondStatements(body.slice(1), nextEnv, "  ")}\n})`;
  }
  const bodyTs = stripOuterParens(compileExpr(body, nextEnv));
  const safeBody = bodyTs.startsWith("{") ? `(${bodyTs})` : bodyTs;
  return `((${paramList}) => ${safeBody})`;
};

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
  return `(() => {\n${emitBlockBody(args, env, "  ")}\n})()`;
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
  "array/every?": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).every(${compileExpr(args[1], env)})`,
  "array/filter": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).filter(${compileExpr(args[1], env)})`,
  "array/find": (args, env) => {
    const base = `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).find(${compileExpr(args[1], env)})`;
    return args.length >= 3
      ? `(${base} ?? ${compileExpr(args[2], env)})`
      : base;
  },
  "array/flat-map": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).flatMap(${compileExpr(args[1], env)})`,
  "array/includes?": (args, env) => {
    const needle = compileExpr(args[1], env);
    return `(${asSearchArray(compileExpr(args[0], env), needle, env)}).includes(${needle})`;
  },
  "array/indexOf": (args, env) => {
    const needle = compileExpr(args[1], env);
    return `(${asSearchArray(compileExpr(args[0], env), needle, env)}).indexOf(${needle})`;
  },
  "array/make": (args, env) =>
    `[${args.map((a) => compileExpr(a, env)).join(", ")}]`,
  "array/map": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).map(${compileExpr(args[1], env)})`,
  "array/reduce": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).reduce${env.dynamicTypes === true ? "<unknown>" : ""}(${compileExpr(args[2], env)}, ${compileExpr(args[1], env)})`,
  "array/slice": (args, env) =>
    args.length >= 3
      ? `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).slice(${asDyn(compileExpr(args[1], env), "number", env)}, ${asDyn(compileExpr(args[2], env), "number", env)})`
      : `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).slice(${asDyn(compileExpr(args[1], env), "number", env)})`,
  "array/some?": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).some(${compileExpr(args[1], env)})`,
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
  "boolean/xor": (args, env) =>
    `(${compileExpr(args[0], env)} !== ${compileExpr(args[1], env)})`,
  cond: (args, env) => compileCondExpr(args, env),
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
      : `Math.max(${args
          .map((a) =>
            inferExprType(a, env) === "number"
              ? compileExpr(a, env)
              : asDyn(compileExpr(a, env), "number", env)
          )
          .join(", ")})`,
  "number/min": (args, env) =>
    env.numericMode === "bigint"
      ? compileBigintMinMax("<", args, env)
      : `Math.min(${args
          .map((a) =>
            inferExprType(a, env) === "number"
              ? compileExpr(a, env)
              : asDyn(compileExpr(a, env), "number", env)
          )
          .join(", ")})`,
  "number/multiply": (args, env) =>
    compileVariadicArith(
      "*",
      env.numericMode === "bigint" ? "1n" : "1",
      args,
      env
    ),
  "number/power": (args, env) =>
    `(${compileExpr(args[0], env)} ** ${compileExpr(args[1], env)})`,
  "object/get": compileObjectGet,
  "object/has?": (args, env) =>
    `Object.hasOwn(${asDyn(compileExpr(args[0], env), "Record<string, unknown>", env)}, ${asDyn(compileExpr(args[1], env), "string", env)})`,
  "object/merge": (args, env) =>
    `{ ${args.map((a) => `...(${asDyn(compileExpr(a, env), "Record<string, unknown>", env)})`).join(", ")} }`,
  "object/remove": (args, env) =>
    `Object.fromEntries(Object.entries(${asDyn(compileExpr(args[0], env), "Record<string, unknown>", env)}).filter(([__k]) => __k !== ${asDyn(compileExpr(args[1], env), "string", env)}))`,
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
  "string/endsWith": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "string", env)}).endsWith(${asDyn(compileExpr(args[1], env), "string", env)})`,
  "string/includes": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "string", env)}).includes(${asDyn(compileExpr(args[1], env), "string", env)})`,
  "string/indexOf": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "string", env)}).indexOf(${asDyn(compileExpr(args[1], env), "string", env)})`,
  "string/join": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "readonly unknown[]", env)}).join(${asDyn(compileExpr(args[1], env), "string", env)})`,
  "string/replaceAll": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "string", env)}).replaceAll(${asDyn(compileExpr(args[1], env), "string", env)}, ${asDyn(compileExpr(args[2], env), "string", env)})`,
  "string/slice": (args, env) =>
    args.length >= 3
      ? `(${asDyn(compileExpr(args[0], env), "string", env)}).slice(${asDyn(compileExpr(args[1], env), "number", env)}, ${asDyn(compileExpr(args[2], env), "number", env)})`
      : `(${asDyn(compileExpr(args[0], env), "string", env)}).slice(${asDyn(compileExpr(args[1], env), "number", env)})`,
  "string/split": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "string", env)}).split(${asDyn(compileExpr(args[1], env), "string", env)})`,
  "string/startsWith": (args, env) =>
    `(${asDyn(compileExpr(args[0], env), "string", env)}).startsWith(${asDyn(compileExpr(args[1], env), "string", env)})`,
};

const compileCall = (
  head: string,
  args: readonly unknown[],
  env: CompileEnv
): string => {
  const special = SPECIAL_CALLS[head];
  if (special !== undefined) {
    return special(args, env);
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

const HEAD_RETURN_TYPES: Readonly<Record<string, string>> = {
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
  not: "boolean",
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

const inferCallbackReturn = (fnTy: string): string | undefined => {
  if (fnTy.endsWith(") => boolean")) {
    return "boolean";
  }
  if (fnTy.endsWith(") => string")) {
    return "string";
  }
  if (fnTy.endsWith(") => number")) {
    return "number";
  }
  return undefined;
};

const inferCondType = (
  clauses: readonly unknown[],
  env: CompileEnv
): string | undefined => {
  const last = clauses.at(-1);
  if (
    clauses.length === 0 ||
    !Array.isArray(last) ||
    last[0] !== "else" ||
    !Array.isArray(clauses[0])
  ) {
    return undefined;
  }
  const firstTy = inferExprType(clauses[0][1], env);
  return firstTy !== undefined &&
    clauses.every(
      (c) => Array.isArray(c) && inferExprType(c[1], env) === firstTy
    )
    ? firstTy
    : undefined;
};

const inferCallType = (
  head: string,
  args: readonly unknown[],
  env: CompileEnv
): string | undefined => {
  if (head === "quote") {
    if (typeof args[0] === "string") {
      return "string";
    }
    return typeof args[0] === "boolean" ? "boolean" : undefined;
  }
  if (
    head === "and" ||
    head === "or" ||
    head === "boolean/and" ||
    head === "boolean/or"
  ) {
    return args.every((a) => inferExprType(a, env) === "boolean")
      ? "boolean"
      : undefined;
  }
  if (head === "cond") {
    return inferCondType(args, env);
  }
  const direct = HEAD_RETURN_TYPES[head];
  if (direct !== undefined) {
    if (direct === "num") {
      return env.numericMode === "bigint" ? "bigint" : "number";
    }
    return direct;
  }
  const sibRet = env.fnReturns?.[head];
  if (sibRet !== undefined) {
    return sibRet;
  }
  const pTy = env.paramTypes?.[head];
  return pTy === undefined ? undefined : inferCallbackReturn(pTy);
};

const inferExprType = (expr: unknown, env: CompileEnv): string | undefined => {
  if (expr === null) {
    return env.nullAsUndefined ? "undefined" : "null";
  }
  if (typeof expr === "boolean") {
    return "boolean";
  }
  if (typeof expr === "number") {
    return env.numericMode === "bigint" ? "bigint" : "number";
  }
  if (typeof expr === "string") {
    return isKnownIdent(expr, env) ? env.paramTypes?.[expr] : "string";
  }
  if (Array.isArray(expr) && expr.length > 0 && typeof expr[0] === "string") {
    return inferCallType(expr[0], expr.slice(1), env);
  }
  return undefined;
};

const returnTypeMatches = (inferred: string, target: string): boolean =>
  inferred === target ||
  target === `${inferred} | undefined` ||
  (inferred === "undefined" && target.endsWith(" | undefined"));

const BIGINT_LIT_REGEX = /^-?\d+n$/;

const isAtomicReturnOfType = (exprTs: string, returnType: string): boolean =>
  (returnType === "boolean" && (exprTs === "true" || exprTs === "false")) ||
  (returnType === "number" && isNumberLitStr(exprTs)) ||
  (returnType === "string" && isSimpleStrLit(exprTs));

const coerceReturnExpr = (
  expr: unknown,
  exprTs: string,
  env: CompileEnv
): string => {
  if (env.returnAsNumber === true) {
    if (BIGINT_LIT_REGEX.test(exprTs)) {
      return exprTs.slice(0, -1);
    }
    return `Number(${exprTs})`;
  }
  const ret = env.returnType;
  if (
    env.dynamicTypes === true &&
    ret !== undefined &&
    ret !== "unknown" &&
    !ret.includes(" is ") &&
    !isAtomicReturnOfType(exprTs, ret) &&
    !paramMatchesType(exprTs, ret, env)
  ) {
    const inferred = inferExprType(expr, env);
    if (inferred !== undefined && returnTypeMatches(inferred, ret)) {
      return exprTs;
    }
    return `((${exprTs}) as unknown as ${ret})`;
  }
  return exprTs;
};

const emitStatementReturn = (
  expr: unknown,
  env: CompileEnv,
  indent: string,
  tailTarget?: { readonly name: string; readonly params: readonly string[] }
): string => {
  if (Array.isArray(expr) && expr[0] === "begin" && expr.length >= 2) {
    return emitBlockBody(expr.slice(1), env, indent, tailTarget);
  }
  if (Array.isArray(expr) && expr[0] === "cond" && expr.length >= 3) {
    return emitCondStatements(expr.slice(1), env, indent, tailTarget);
  }
  if (
    tailTarget !== undefined &&
    Array.isArray(expr) &&
    expr[0] === tailTarget.name &&
    expr.length - 1 === tailTarget.params.length
  ) {
    const argExprs = expr
      .slice(1)
      .map((a) => stripOuterParens(compileExpr(a, env)));
    const changed = tailTarget.params
      .map((p, i) => ({ expr: argExprs[i] ?? p, param: p }))
      .filter(({ expr: e, param: p }) => e !== p);
    if (changed.length === 1) {
      const only = changed[0] as {
        readonly expr: string;
        readonly param: string;
      };
      const addPrefix = `${only.param} + `;
      const subPrefix = `${only.param} - `;
      let assign = `${only.param} = ${only.expr};`;
      if (only.expr.startsWith(addPrefix)) {
        assign = `${only.param} += ${only.expr.slice(addPrefix.length)};`;
      } else if (only.expr.startsWith(subPrefix)) {
        assign = `${only.param} -= ${only.expr.slice(subPrefix.length)};`;
      }
      return `${indent}${assign}\n${indent}continue;`;
    }
    const lhs = changed.map(({ param: p }) => p).join(", ");
    const rhs = changed.map(({ expr: e }) => e).join(", ");
    return `${indent}[${lhs}] = [${rhs}];\n${indent}continue;`;
  }
  const valueTs = coerceReturnExpr(
    expr,
    stripOuterParens(compileExpr(expr, env)),
    env
  );
  return `${indent}return ${valueTs};`;
};

const isMergeableCondRhs = (rhs: unknown): boolean =>
  rhs === false || rhs === true || rhs === null;

const flushNegRun = (neg: readonly string[], out: string[]): void => {
  if (neg.length === 1) {
    out.push(neg[0] as string);
  } else if (neg.length >= 2) {
    const inner = neg
      .map((t) => stripOuterParens(stripOuterParens(t.slice(1))))
      .join(" && ");
    out.push(`!(${inner})`);
  }
};

const joinMergedCond = (tests: readonly string[]): string => {
  if (tests.length === 1) {
    return stripOuterParens(tests[0] as string);
  }
  const out: string[] = [];
  let neg: string[] = [];
  for (const t of tests) {
    if (t.startsWith("!")) {
      neg.push(t);
    } else {
      flushNegRun(neg, out);
      neg = [];
      out.push(t);
    }
  }
  flushNegRun(neg, out);
  return out.join(" || ");
};

const emitCondStatements = (
  clauses: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: { readonly name: string; readonly params: readonly string[] }
): string => {
  const lines: string[] = [];
  let i = 0;
  while (i < clauses.length) {
    const clause = clauses[i];
    if (!Array.isArray(clause) || clause.length !== 2) {
      throw new Error(`Unsupported cond clause: ${JSON.stringify(clause)}`);
    }
    if (clause[0] === "else") {
      lines.push(emitStatementReturn(clause[1], env, indent, tailTarget));
      i += 1;
      continue;
    }
    const tests: string[] = [compileExpr(clause[0], env)];
    let j = i + 1;
    while (j < clauses.length && isMergeableCondRhs(clause[1])) {
      const next = clauses[j];
      if (
        !Array.isArray(next) ||
        next.length !== 2 ||
        next[0] === "else" ||
        next[1] !== clause[1]
      ) {
        break;
      }
      tests.push(compileExpr(next[0], env));
      j += 1;
    }
    lines.push(`${indent}if (${joinMergedCond(tests)}) {`);
    lines.push(emitStatementReturn(clause[1], env, `${indent}  `, tailTarget));
    lines.push(`${indent}}`);
    i = j;
  }
  return lines.join("\n");
};

const emitBlockBody = (
  forms: readonly unknown[],
  env: CompileEnv,
  indent: string,
  tailTarget?: { readonly name: string; readonly params: readonly string[] }
): string => {
  const stmts: string[] = [];
  const blockLocals = new Set(env.locals);
  const blockParamTypes: Record<string, string> = { ...(env.paramTypes ?? {}) };
  const blockEnv: CompileEnv = {
    ...env,
    locals: blockLocals,
    paramTypes: blockParamTypes,
  };
  for (let i = 0; i < forms.length - 1; i += 1) {
    const form = forms[i];
    if (
      !(
        Array.isArray(form) &&
        form[0] === "define" &&
        typeof form[1] === "string" &&
        form.length === 3
      )
    ) {
      throw new Error(`Unsupported begin statement: ${JSON.stringify(form)}`);
    }
    stmts.push(
      `${indent}const ${form[1]} = ${stripOuterParens(compileExpr(form[2], blockEnv))};`
    );
    blockLocals.add(form[1]);
    blockParamTypes[form[1]] = inferExprType(form[2], blockEnv) ?? "unknown";
  }
  stmts.push(emitStatementReturn(forms.at(-1), blockEnv, indent, tailTarget));
  return stmts.join("\n");
};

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
    paramTypes[name] = type;
  }
  const env: CompileEnv = {
    dynamicTypes,
    fnParamTypes,
    fnReturns,
    imported,
    locals: new Set(fn.params.map(([name]) => name)),
    nullAsUndefined: fn.nullAsUndefined === true,
    numericMode,
    paramTypes,
    returnAsNumber: numericMode === "bigint" && fn.returns === "number",
    returnType: fn.returns,
    siblings,
  };
  const paramsTs = fn.params
    .map(([name, type]) => `${name}: ${type}`)
    .join(", ");
  const exp = fn.export === false ? "" : "export ";
  const doc = fn.doc ? `/** ${fn.doc} */\n` : "";
  const typeParams = fn.typeParams ? `<${fn.typeParams}>` : "";
  const header = `${doc}${exp}const ${fn.name} = ${typeParams}(${paramsTs}): ${fn.returns} =>`;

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
  if (Array.isArray(fn.body) && fn.body[0] === "begin" && fn.body.length >= 2) {
    return `${header} {\n${emitBlockBody(fn.body.slice(1), env, "  ")}\n};`;
  }
  const exprTs = coerceReturnExpr(
    fn.body,
    stripOuterParens(compileExpr(fn.body, env)),
    env
  );
  const safeExpr = exprTs.startsWith("{") ? `(${exprTs})` : exprTs;
  return `${header}\n  ${safeExpr};`;
};

const emitImportLine = (imp: LionImportSpec): string => {
  const valueNames = imp.names ?? [];
  const typeNames = imp.typeNames ?? [];
  if (valueNames.length === 0 && typeNames.length > 0) {
    const sortedTypes = [...typeNames].sort((a, b) => a.localeCompare(b));
    return `import type { ${sortedTypes.join(", ")} } from ${JSON.stringify(imp.from)};`;
  }
  const entries = [
    ...valueNames.map((n) => ({ key: n, text: n })),
    ...typeNames.map((t) => ({ key: t, text: `type ${t}` })),
  ].sort((a, b) => a.key.localeCompare(b.key));
  return `import { ${entries.map((e) => e.text).join(", ")} } from ${JSON.stringify(imp.from)};`;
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
  const doc = c.doc ? `/** ${c.doc} */\n` : "";
  const typeAnn = c.type ? `: ${c.type}` : "";
  return `${doc}${exp}const ${c.name}${typeAnn} = ${stripOuterParens(compileExpr(c.value, env))};`;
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
  ]);
  const imported = new Set<string>();
  for (const imp of spec.imports ?? []) {
    for (const name of imp.names ?? []) {
      imported.add(name);
    }
  }
  const theoremLines = theorems.map(
    (t) =>
      ` * - [${t.kind}] ${t.name} (proved: ${t.proved}, proof/valid?: ${t.proofValid})`
  );
  const header = [
    `// Generated from ${specRelPath} by \`bun run extract\`. Do not edit by hand.`,
    "/**",
    ` * ${spec.description}`,
    " *",
    " * Formally verified in Lion (`proof/valid?` = true):",
    ...theoremLines,
    " */",
  ].join("\n");

  const importBlocks = (spec.imports ?? []).map(emitImportLine);
  const interfaceBlocks = Object.entries(spec.interfaces ?? {}).map(
    ([name, body]) => `export interface ${name} ${body}`
  );
  const typeBlocks = Object.entries(spec.types ?? {}).map(
    ([name, def]) => `export type ${name} = ${def};`
  );
  const constBlocks = (spec.constants ?? []).map((c) =>
    emitConstant(c, siblings, imported, moduleNumericMode)
  );
  const dynamicTypes = spec.dynamicTypes === true;
  const fnReturns: Record<string, string> = {};
  const fnParamTypes: Record<string, readonly string[]> = {};
  for (const fn of spec.functions) {
    fnReturns[fn.name] = fn.returns.includes(" is ") ? "boolean" : fn.returns;
    fnParamTypes[fn.name] = fn.params.map(([, type]) => type);
  }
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

  const sections = [
    header,
    ...(importBlocks.length > 0 ? [importBlocks.join("\n")] : []),
    ...interfaceBlocks,
    ...typeBlocks,
    ...constBlocks,
    ...helperBlocks,
    ...fnBlocks,
  ];
  return `${sections.join("\n\n")}\n`;
};
