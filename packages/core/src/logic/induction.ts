/**
 * Structural and numeric induction for universal proofs in Lion.
 *
 * Inspired by the Calculus of Inductive Constructions (CIC):
 * - A recursive named schema or unbounded `schema/arrayOf` directly generates
 *   its structural induction scheme (one base case per non-recursive branch,
 *   one inductive step per recursive branch with the induction hypothesis on
 *   every strictly smaller inductive sub-value).
 * - A lower-bounded integer (`n >= base`) generates mathematical induction
 *   (`n = base`, and `n = k + 1` with `k >= base` and IH at `k`).
 * - Before admitting any recursive lambda into an inductive proof, the CIC
 *   guard condition verifies purity and termination (structural descent on
 *   strict sub-parts, or arithmetic measure descent proved by the solver) and
 *   verifies the lambda's return sort inductively.
 */
import { Effect, Result } from "effect";
import { errorMessage } from "@/errors/evaluation";
import { lookup, UNBOUND } from "@/evaluation/environment";
import {
  contradictionCertificate,
  type ProofCertificate,
} from "@/logic/certificate";
import type { Literal, Solved } from "@/logic/compile";
import {
  type NumberSym,
  numberSym,
  polyIntegral,
  polyScale,
  polySub,
  sameLinear,
} from "@/logic/polynomial";
import {
  type Constraint,
  constant,
  firstWhole,
  type Linear,
  minus,
  plus,
  type Sort,
  times,
  toNumber,
  variable,
} from "@/logic/solver";
import {
  applyCallable,
  type Context,
  callableOf,
  checkFormulaUnsat,
  cloneContext,
  fitsOf,
  formulaOf,
  inlineLambda,
  isClosure,
  isFormulaSat,
  shapeFor,
  term as symbolicTerm,
} from "@/logic/symbolic";
import {
  and,
  applyPolySubs,
  atom,
  boundedShapeOf,
  type Cases,
  cleanVar,
  evalNumberSym,
  type Formula,
  isInductiveSchema,
  isRecursiveNamedSchema,
  isStructurallyUninhabited,
  not,
  one,
  or,
  product,
  type Sym,
  symKey,
  TRUE,
  throughNames,
  truthSym,
} from "@/logic/symbols";
import {
  buildOf,
  DeferredCall,
  getOrSet,
  isArgumentsOnly,
  isForm,
  isPlainObject,
  type LambdaInfo,
  type LogicForm,
  type LogicVariable,
  lambdaInfo,
  nameOf,
  show,
} from "@/logic/terms";
import {
  divide,
  isZero,
  negate,
  ONE,
  type Rational,
  ratio,
} from "@/numbers/exact";

const errorText = errorMessage;

const sortMatches = (
  got: ReturnSort | undefined,
  candidate: ReturnSort
): boolean => {
  if (got === undefined) {
    return false;
  }
  if (candidate === "integer") {
    return got === "integer";
  }
  if (candidate === "real") {
    return got === "integer" || got === "real";
  }
  return got === candidate;
};

/** Guard verification record for a recursive lambda admitted to induction. */
export interface GuardInfo {
  readonly function: string;
  readonly kind: "structural" | "numeric";
  readonly parameter: string;
}

/** Proof certificate for one case of an induction proof. */
export interface InductionCaseProof {
  readonly case: string;
  readonly certificates?: readonly ProofCertificate[];
}

/** Structured proof object produced by structural or numeric induction. */
export interface InductionProof {
  readonly basis: "schema" | "list" | "integer";
  readonly cases: readonly InductionCaseProof[];
  readonly guards: readonly GuardInfo[];
  readonly kind: "induction";
  readonly target: string;
}

export type InductionResult =
  | { readonly proof: InductionProof; readonly status: "proved" }
  | {
      readonly status: "disproved";
      readonly witness?: Record<string, unknown>;
    }
  | { readonly reason: string; readonly status: "refused" };

/** Special forms that are impure or cannot participate in pure inductive proofs. */
const IMPURE_FORMS = new Set([
  "assuming",
  "delay",
  "eval",
  "fact",
  "find",
  "invariant",
  "proof/bounds",
  "proof/optimize",
  "proof/prove",
  "proof/sensitivity",
  "query",
  "relation",
  "retract",
  "rule",
  "schema",
  "set!",
  "why",
]);

const scopeOf = (fn: unknown): ReadonlyMap<string, Cases> | undefined =>
  isClosure(fn) ? fn.scope : undefined;

const lambdaInfoOf = (fn: unknown): LambdaInfo | undefined =>
  isClosure(fn) ? fn.info : lambdaInfo(fn);

const resolveIn = (
  name: string,
  env: LambdaInfo["environment"],
  scope?: ReadonlyMap<string, Cases>
): unknown => {
  const fromScope = scope?.get(name);
  if (fromScope !== undefined && fromScope.length === 1) {
    const sym = fromScope[0]?.sym;
    if (sym?.kind === "value") {
      return sym.value;
    }
    if (sym?.kind === "closure") {
      return sym;
    }
  }
  return env === undefined ? UNBOUND : lookup(env, name);
};

const PURE_PASS_FORMS = new Set(["begin", "and", "or", "not", "=", "match"]);

const isPureResolvedHead = (
  resolved: unknown,
  seenBodies: Set<unknown>
): boolean => {
  if (resolved === UNBOUND) {
    return true;
  }
  const info = lambdaInfoOf(resolved);
  if (info !== undefined) {
    if (seenBodies.has(info.body)) {
      return true;
    }
    seenBodies.add(info.body);
    return isPureExpr(
      info.body,
      info.environment,
      seenBodies,
      scopeOf(resolved)
    );
  }
  return typeof resolved !== "function" || isArgumentsOnly(resolved);
};

/** Checks that a lambda body (and its pure helpers) has no side effects. */
const isPureExpr = (
  expr: unknown,
  env: LambdaInfo["environment"],
  seenBodies: Set<unknown>,
  scope?: ReadonlyMap<string, Cases>
): boolean => {
  if (!Array.isArray(expr)) {
    return isPlainObject(expr)
      ? Object.values(expr).every((v) => isPureExpr(v, env, seenBodies, scope))
      : true;
  }
  const [head, ...rest] = expr;
  if (expr.length === 0 || head === "quote") {
    return true;
  }
  if (typeof head === "string" && IMPURE_FORMS.has(head)) {
    return false;
  }
  if (head === "lambda" || head === "define") {
    return rest.length >= 2 && isPureExpr(rest[1], env, seenBodies, scope);
  }
  if (head === "cond") {
    return rest.every(
      (clause) =>
        Array.isArray(clause) &&
        clause.length === 2 &&
        clause.every((part) => isPureExpr(part, env, seenBodies, scope))
    );
  }
  const headPure =
    typeof head !== "string" ||
    PURE_PASS_FORMS.has(head) ||
    isPureResolvedHead(resolveIn(head, env, scope), seenBodies);
  return (
    headPure && rest.every((part) => isPureExpr(part, env, seenBodies, scope))
  );
};

export const isPureLambda = (fn: unknown, info: LambdaInfo): boolean =>
  isPureExpr(info.body, info.environment, new Set([info.body]), scopeOf(fn));

const isIntegralLinear = (
  linear: Linear,
  sorts: ReadonlyMap<string, Sort>
): boolean => polyIntegral(numberSym(linear), sorts);

type ReturnSort = "integer" | "real" | "truth" | "list";

const sortOfSym = (
  sym: Sym,
  sorts: ReadonlyMap<string, Sort>
): ReturnSort | undefined => {
  if (sym.kind === "truth") {
    return "truth";
  }
  if (sym.kind === "number") {
    return polyIntegral(sym, sorts) ? "integer" : "real";
  }
  if (
    sym.kind === "list" ||
    (sym.kind === "value" && Array.isArray(sym.value)) ||
    (sym.kind === "inductive" && sym.length !== undefined)
  ) {
    return "list";
  }
  return undefined;
};

const makeInductiveSym = (
  name: string,
  length: Linear,
  schema: unknown
): Extract<Sym, { readonly kind: "inductive" }> => ({
  depth: 1,
  kind: "inductive",
  length,
  name,
  schema,
});

const freshReturnSym = (
  sort: ReturnSort,
  name: string,
  sorts: Map<string, Sort>,
  listSchema?: unknown,
  assumptions?: Constraint[]
): Sym => {
  if (sort === "truth") {
    sorts.set(name, "integer");
    // A symbolic boolean encoded via a 0/1 integer constraint.
    return truthSym(
      atom({ linear: minus(variable(name), constant(ONE)), relation: "=" })
    );
  }
  if (sort === "list") {
    const lenName = `${name}#len`;
    sorts.set(lenName, "integer");
    assumptions?.push({ linear: variable(lenName), relation: ">=" });
    return makeInductiveSym(name, variable(lenName), listSchema);
  }
  sorts.set(name, sort);
  return numberSym(variable(name));
};

/** True when `recArg` is strictly structurally smaller than `ctorSym`. */
const isStrictlySmaller = (
  recArg: Sym | undefined,
  ctorSym: Sym,
  subNames: ReadonlySet<string>
): boolean => {
  if (recArg === undefined) {
    return false;
  }
  if (recArg.kind === "inductive") {
    return subNames.has(recArg.name);
  }
  return (
    ctorSym.kind === "list" &&
    ctorSym.tail !== undefined &&
    recArg.kind === "list" &&
    recArg.tail?.name === ctorSym.tail.name &&
    recArg.items.length < ctorSym.items.length
  );
};

const isSelfCall = (
  targetFn: unknown,
  targetInfo: LambdaInfo,
  calledFn: unknown,
  calledInfo: LambdaInfo
): boolean =>
  calledFn === targetFn ||
  calledInfo === targetInfo ||
  calledInfo.body === targetInfo.body;

const fnLabel = (fn: unknown, info: LambdaInfo): string => {
  if (typeof fn === "function") {
    const n = nameOf(fn);
    if (n !== undefined) {
      return n;
    }
  }
  const scope = scopeOf(fn);
  if (scope !== undefined) {
    for (const [k, cases] of scope) {
      const s = cases[0]?.sym;
      if (
        s?.kind === "value" &&
        typeof s.value === "function" &&
        lambdaInfo(s.value)?.body === info.body
      ) {
        return k;
      }
    }
  }
  return `lambda(${info.parameters.join(",")})`;
};

/** Collects every `inductive` sub-value inside a constructor shape. */
const collectInductive = (
  sym: Sym,
  out: Extract<Sym, { readonly kind: "inductive" }>[] = []
): Extract<Sym, { readonly kind: "inductive" }>[] => {
  switch (sym.kind) {
    case "inductive":
      out.push(sym);
      return out;
    case "record":
      for (const field of sym.fields.values()) {
        collectInductive(field, out);
      }
      return out;
    case "list":
      for (const item of sym.items) {
        collectInductive(item, out);
      }
      if (sym.tail !== undefined) {
        out.push(sym.tail);
      }
      return out;
    default:
      return out;
  }
};

interface VerifiedFunction {
  readonly guard: GuardInfo;
  readonly lookahead?: 1 | 2;
  readonly paramIndex: number;
  readonly returnSort: ReturnSort;
}

const concreteItemsOf = (sym: Sym): readonly Sym[] | undefined => {
  if (sym.kind === "list") {
    return sym.items;
  }
  if (sym.kind === "value" && Array.isArray(sym.value)) {
    return sym.value.map((v) => ({ kind: "value" as const, value: v }));
  }
  return undefined;
};

const listItemsFitSchema = (
  sym: Sym,
  when: Formula,
  elemSchema: unknown,
  guardCtx: Context
): Effect.Effect<boolean, never> =>
  Effect.gen(function* () {
    if (sym.kind === "inductive") {
      return true;
    }
    const items = concreteItemsOf(sym);
    if (items === undefined) {
      return false;
    }
    for (const item of items) {
      const fitRes = yield* Effect.result(
        fitsOf(item, elemSchema, guardCtx, 0)
      );
      if (Result.isFailure(fitRes)) {
        return false;
      }
      if (
        !checkFormulaUnsat(
          and(when, not(fitRes.success)),
          guardCtx.definitions,
          guardCtx.sorts
        ).unsat
      ) {
        return false;
      }
    }
    return true;
  });

interface GuardTarget {
  readonly baseContext: Context;
  readonly fn: unknown;
  readonly info: LambdaInfo;
  readonly otherArgs: readonly Sym[];
  readonly paramIndex: number;
}

const checkStructuralSort = (
  target: GuardTarget,
  paramName: string,
  fnName: string,
  candidateSort: ReturnSort,
  constructors: readonly { readonly sym: Sym; readonly when: Formula }[],
  listSchema?: unknown
): Effect.Effect<
  "ok" | "wrong-sort" | { readonly guardError: string },
  never
> =>
  Effect.gen(function* () {
    const { baseContext, fn, info, otherArgs, paramIndex } = target;
    const extraScope = scopeOf(fn);
    const elemSchema =
      listSchema === undefined
        ? undefined
        : buildOf(throughNames(listSchema))?.args[0];
    let counter = 0;
    for (const ctor of constructors) {
      const subNames = new Set(collectInductive(ctor.sym).map((s) => s.name));
      const localSorts = new Map(baseContext.sorts);
      const callArgs = [...otherArgs];
      callArgs[paramIndex] = ctor.sym;
      let guardFailed: string | undefined;
      const guardCtx = cloneContext(baseContext, {
        inductive: {
          call: (calledFn, calledInfo, args) => {
            if (!isSelfCall(fn, info, calledFn, calledInfo)) {
              return Effect.succeed(undefined);
            }
            if (!isStrictlySmaller(args[paramIndex], ctor.sym, subNames)) {
              guardFailed = `${fnName} recurses on an argument that is not a strictly smaller sub-part of ${paramName}`;
              return Effect.fail(new Error(guardFailed));
            }
            counter += 1;
            return Effect.succeed(
              one(
                freshReturnSym(
                  candidateSort,
                  `guard$r${counter}`,
                  localSorts,
                  listSchema
                )
              )
            );
          },
        },
        sorts: localSorts,
      });
      const res = yield* Effect.result(
        inlineLambda(info, callArgs, guardCtx, 0, ctor.when, extraScope)
      );
      if (Result.isFailure(res)) {
        return { guardError: guardFailed ?? errorText(res.failure) };
      }
      for (const each of res.success) {
        if (!sortMatches(sortOfSym(each.sym, localSorts), candidateSort)) {
          return "wrong-sort";
        }
        if (
          candidateSort === "list" &&
          elemSchema !== undefined &&
          !(yield* listItemsFitSchema(
            each.sym,
            and(ctor.when, each.when),
            elemSchema,
            guardCtx
          ))
        ) {
          return "wrong-sort";
        }
      }
    }
    return "ok";
  });

const verifyGuardedFunction = (
  target: GuardTarget,
  kind: "structural" | "numeric",
  candidateSorts: readonly ReturnSort[],
  checkSort: (
    paramName: string,
    fnName: string,
    candidateSort: ReturnSort
  ) => Effect.Effect<
    "ok" | "wrong-sort" | { readonly guardError: string },
    never
  >,
  lookahead?: 1 | 2
): Effect.Effect<VerifiedFunction | string, never> =>
  Effect.gen(function* () {
    const { fn, info, paramIndex } = target;
    const params = Array.isArray(info.parameters) ? info.parameters : [];
    const paramName = params[paramIndex] ?? `arg${paramIndex}`;
    const fnName = fnLabel(fn, info);
    if (!isPureLambda(fn, info)) {
      return `${fnName} is not pure and cannot be admitted to induction`;
    }
    for (const candidateSort of candidateSorts) {
      const outcome = yield* checkSort(paramName, fnName, candidateSort);
      if (typeof outcome === "object") {
        return outcome.guardError;
      }
      if (outcome === "ok") {
        return {
          guard: { function: fnName, kind, parameter: paramName },
          ...(lookahead === undefined ? {} : { lookahead }),
          paramIndex,
          returnSort: candidateSort,
        };
      }
    }
    return kind === "structural"
      ? `${fnName} does not return a uniform number, truth, or list sort`
      : `${fnName} does not return a uniform number or truth sort`;
  });

/**
 * Verifies the CIC structural guard condition and infers return sort for a
 * recursive lambda over constructor shapes (recursive schema or `arrayOf`).
 */
const verifyStructuralFunction = (
  target: GuardTarget,
  constructors: readonly { readonly sym: Sym; readonly when: Formula }[],
  listSchema?: unknown,
  lookahead: 1 | 2 = 1
): Effect.Effect<VerifiedFunction | string, never> =>
  verifyGuardedFunction(
    target,
    "structural",
    listSchema === undefined
      ? ["integer", "real", "truth"]
      : ["integer", "real", "truth", "list"],
    (paramName, fnName, candidateSort) =>
      checkStructuralSort(
        target,
        paramName,
        fnName,
        candidateSort,
        constructors,
        listSchema
      ),
    lookahead
  );

interface RecordedNumericCall {
  readonly allArgs: readonly Sym[];
  readonly arg: Linear;
  readonly guard: Formula;
}

interface NumericGuardEnv {
  readonly base: bigint;
  readonly baseRat: Rational;
  readonly definitions: ReadonlyMap<string, readonly Constraint[]>;
  readonly fnName: string;
  readonly localSorts: ReadonlyMap<string, Sort>;
  readonly otherArgs: readonly Sym[];
  readonly paramIndex: number;
  readonly paramName: string;
  readonly pGeBase: Constraint;
  readonly pLinear: Linear;
  readonly pLtBase: Constraint;
}

const isLinearIntSym = (
  sym: Sym | undefined,
  sorts: ReadonlyMap<string, Sort>
): sym is Extract<Sym, { readonly kind: "number" }> =>
  sym !== undefined &&
  sym.kind === "number" &&
  sym.nonlinear === undefined &&
  isIntegralLinear(sym.linear, sorts);

const callDecreasesLex = (
  call: RecordedNumericCall,
  j: number,
  qLinear: Linear,
  qGeBase: Constraint,
  env: NumericGuardEnv
): boolean => {
  const qArg = call.allArgs[j];
  if (!isLinearIntSym(qArg, env.localSorts)) {
    return false;
  }
  const { baseRat, definitions, localSorts, pGeBase, pLinear } = env;
  const checks: readonly (readonly Constraint[])[] = [
    [pGeBase, qGeBase, { linear: minus(call.arg, pLinear), relation: ">" }],
    [
      pGeBase,
      qGeBase,
      { linear: minus(call.arg, pLinear), relation: "=" },
      { linear: minus(qArg.linear, qLinear), relation: ">=" },
    ],
    [
      pGeBase,
      qGeBase,
      { linear: minus(constant(baseRat), call.arg), relation: ">" },
    ],
    [
      pGeBase,
      qGeBase,
      { linear: minus(constant(baseRat), qArg.linear), relation: ">" },
    ],
  ];
  return !checks.some((extra) =>
    isFormulaSat(call.guard, definitions, localSorts, extra)
  );
};

const checkLexicographicCalls = (
  recorded: readonly RecordedNumericCall[],
  env: NumericGuardEnv
): boolean => {
  for (let j = 0; j < env.otherArgs.length; j += 1) {
    if (j === env.paramIndex) {
      continue;
    }
    const qSym = env.otherArgs[j];
    if (!isLinearIntSym(qSym, env.localSorts)) {
      continue;
    }
    const qGeBase: Constraint = {
      linear: minus(qSym.linear, constant(env.baseRat)),
      relation: ">=",
    };
    if (
      recorded.every((call) =>
        callDecreasesLex(call, j, qSym.linear, qGeBase, env)
      )
    ) {
      return true;
    }
  }
  return false;
};

const checkNumericCalls = (
  recorded: readonly RecordedNumericCall[],
  env: NumericGuardEnv
): string | undefined => {
  const {
    base,
    baseRat,
    definitions,
    fnName,
    localSorts,
    paramName,
    pGeBase,
    pLinear,
    pLtBase,
  } = env;
  const neverBelowBase = recorded.every(
    ({ guard }) => !isFormulaSat(guard, definitions, localSorts, [pLtBase])
  );
  for (const { arg, guard } of recorded) {
    const notDecreasing: Constraint = {
      linear: minus(arg, pLinear),
      relation: ">=",
    };
    const belowBase: Constraint = {
      linear: minus(constant(baseRat), arg),
      relation: ">",
    };
    if (
      isFormulaSat(guard, definitions, localSorts, [pGeBase, notDecreasing])
    ) {
      return checkLexicographicCalls(recorded, env)
        ? undefined
        : `${fnName} does not strictly decrease ${paramName} on every recursive call`;
    }
    if (
      !neverBelowBase &&
      isFormulaSat(guard, definitions, localSorts, [pGeBase, belowBase])
    ) {
      return `${fnName} can pass a value below ${base} to a recursive call`;
    }
  }
  return undefined;
};

const numericReturnMatches = (
  cases: Cases,
  candidateSort: ReturnSort,
  env: NumericGuardEnv
): boolean =>
  cases.every(
    (each) =>
      !isFormulaSat(each.when, env.definitions, env.localSorts, [
        env.pGeBase,
      ]) || sortMatches(sortOfSym(each.sym, env.localSorts), candidateSort)
  );

const checkNumericSort = (
  target: GuardTarget,
  paramName: string,
  fnName: string,
  base: bigint,
  candidateSort: ReturnSort,
  paramGuard: Formula = TRUE
): Effect.Effect<
  "ok" | "wrong-sort" | { readonly guardError: string },
  never
> =>
  Effect.gen(function* () {
    const { baseContext, fn, info, otherArgs, paramIndex } = target;
    const baseRat = ratio(base);
    const pName = `guard$${paramName}`;
    const pLinear = variable(pName);
    const pGeBase: Constraint = {
      linear: minus(pLinear, constant(baseRat)),
      relation: ">=",
    };
    const pLtBase: Constraint = {
      linear: minus(constant(baseRat), pLinear),
      relation: ">",
    };
    const extraScope = scopeOf(fn);
    const localSorts = new Map(baseContext.sorts);
    localSorts.set(pName, "integer");
    const recorded: RecordedNumericCall[] = [];
    let guardFailed: string | undefined;
    let counter = 0;
    const callArgs = [...otherArgs];
    callArgs[paramIndex] = numberSym(pLinear);
    const initGuard = and(atom(pGeBase), paramGuard);
    const guardCtx = cloneContext(baseContext, {
      guard: initGuard,
      inductive: {
        call: (calledFn, calledInfo, args, _ctx, guard = TRUE) => {
          if (!isSelfCall(fn, info, calledFn, calledInfo)) {
            return Effect.succeed(undefined);
          }
          const recArg = args[paramIndex];
          if (!isLinearIntSym(recArg, localSorts)) {
            guardFailed = `${fnName} recurses on an argument that is not a linear integer expression in ${paramName}`;
            return Effect.fail(new Error(guardFailed));
          }
          recorded.push({ allArgs: args, arg: recArg.linear, guard });
          counter += 1;
          return Effect.succeed(
            one(freshReturnSym(candidateSort, `guard$r${counter}`, localSorts))
          );
        },
      },
      sorts: localSorts,
    });
    const res = yield* Effect.result(
      inlineLambda(info, callArgs, guardCtx, 0, initGuard, extraScope)
    );
    if (Result.isFailure(res)) {
      return { guardError: guardFailed ?? errorText(res.failure) };
    }
    const env: NumericGuardEnv = {
      base,
      baseRat,
      definitions: guardCtx.definitions,
      fnName,
      localSorts,
      otherArgs,
      paramIndex,
      paramName,
      pGeBase,
      pLinear,
      pLtBase,
    };
    const callError = checkNumericCalls(recorded, env);
    if (callError !== undefined) {
      return { guardError: callError };
    }
    return numericReturnMatches(res.success, candidateSort, env)
      ? "ok"
      : "wrong-sort";
  });

/**
 * Verifies the CIC numeric well-founded guard condition (`base <= arg' < n`,
 * or `arg' < n` with no recursion below `base`, or lexicographic descent) and
 * infers return sort.
 */
const verifyNumericFunction = (
  target: GuardTarget,
  base: bigint,
  paramGuard: Formula = TRUE
): Effect.Effect<VerifiedFunction | string, never> =>
  verifyGuardedFunction(
    target,
    "numeric",
    ["integer", "real", "truth"],
    (paramName, fnName, candidateSort) =>
      checkNumericSort(
        target,
        paramName,
        fnName,
        base,
        candidateSort,
        paramGuard
      )
  );

/** Evaluates a list of goals under a symbolic context into a single DNF formula. */
const evaluateGoals = (
  goals: readonly Literal[],
  defines: Solved["defines"],
  context: Context
): Effect.Effect<Formula, Error> =>
  Effect.gen(function* () {
    let formula: Formula = TRUE;
    for (const [name, value, by] of defines) {
      if (isForm(by, "in")) {
        return yield* Effect.fail(
          new Error("inductive proof does not support `in` over symbolic lists")
        );
      }
      const cases = yield* symbolicTerm(value, context);
      (context.symbols as Map<string, Cases>).set(name, cases);
    }
    for (const goal of goals) {
      const cases = yield* symbolicTerm(goal, context);
      const goalFormula = yield* formulaOf(cases);
      formula = and(formula, goalFormula);
      if (formula.length === 0) {
        return [];
      }
    }
    return formula;
  });

/**
 * Extracts a linear/polynomial equality `r = poly` when `a` and `b` equate a
 * fresh IH variable `r` (coefficient ±1) to a polynomial not mentioning `r`.
 */
const extractPolyEquality = (
  a: NumberSym,
  b: NumberSym,
  ihVars: ReadonlySet<string>
): readonly [string, NumberSym] | undefined => {
  const diff = polySub(a, b);
  for (const v of ihVars) {
    const coeff = diff.linear.coefficients.get(v);
    if (coeff === undefined || isZero(coeff)) {
      continue;
    }
    const appearsNonlinear =
      diff.nonlinear !== undefined &&
      [...diff.nonlinear.keys()].some((k) => k.split("*").includes(v));
    if (appearsNonlinear) {
      continue;
    }
    // coeff * v + rest = 0  ==>  v = -rest / coeff
    const rest = polySub(diff, numberSym(times(variable(v), coeff)));
    const rhs = polyScale(rest, divide(negate(ONE), coeff));
    return [v, rhs];
  }
  return undefined;
};

const constraintLowerBound = (
  c: Constraint,
  varName: string
): bigint | undefined => {
  if (
    c.linear.coefficients.size !== 1 ||
    !c.linear.coefficients.has(varName) ||
    (c.relation !== ">=" && c.relation !== ">" && c.relation !== "=")
  ) {
    return undefined;
  }
  const a = c.linear.coefficients.get(varName) as Rational;
  if (a.n <= 0n) {
    return undefined;
  }
  return firstWhole({
    strict: c.relation === ">",
    value: divide(negate(c.linear.constant), a),
  });
};

const conjunctionLowerBound = (
  conj: readonly Constraint[],
  varName: string
): bigint | undefined => {
  let conjBest: bigint | undefined;
  for (const c of conj) {
    const lb = constraintLowerBound(c, varName);
    if (lb !== undefined && (conjBest === undefined || lb > conjBest)) {
      conjBest = lb;
    }
  }
  return conjBest;
};

/**
 * Extracts a tight integer lower bound `base` for integer variable `varName`
 * from the non-recursive goals of `step`.
 */
const findIntegerLowerBound = (
  varName: string,
  schema: unknown,
  goals: readonly Literal[],
  baseContext: Context
): Effect.Effect<bigint | undefined, never> =>
  Effect.gen(function* () {
    const sorts = new Map(baseContext.sorts);
    sorts.set(varName, "integer");
    const sym = numberSym(variable(varName));
    const ctx = cloneContext(baseContext, {
      sorts,
      symbols: new Map([[varName, one(sym)]]),
    });
    let formula: Formula = TRUE;
    const fitRes = yield* Effect.result(fitsOf(sym, schema, ctx, 0));
    if (Result.isSuccess(fitRes)) {
      formula = and(formula, fitRes.success);
    }
    for (const goal of goals) {
      const res = yield* Effect.result(
        Effect.flatMap(symbolicTerm(goal, ctx), formulaOf)
      );
      if (Result.isSuccess(res)) {
        formula = and(formula, res.success);
      }
    }
    let best: bigint | undefined;
    for (const conj of formula) {
      const conjBest = conjunctionLowerBound(conj, varName);
      if (conjBest === undefined) {
        return undefined;
      }
      if (best === undefined || conjBest < best) {
        best = conjBest;
      }
    }
    return best;
  });

const witnessValueOf = (
  domainKind: "schema" | "list" | "integer",
  sym: Sym
): unknown => {
  if (domainKind === "integer" && sym.kind === "number") {
    return toNumber(sym.linear.constant);
  }
  return sym.kind === "value" ? sym.value : undefined;
};

type BoundedDomain =
  | { readonly kind: "schema"; readonly schema: unknown }
  | { readonly kind: "list"; readonly schema: unknown }
  | {
      readonly base: bigint;
      readonly kind: "integer";
      readonly schema: unknown;
    };

const boundedInstancesFor = (
  varName: string,
  domain: BoundedDomain,
  sorts: Map<string, Sort>
): Cases => {
  if (domain.kind === "integer") {
    return [0n, 1n, 2n, 3n, 4n].map((d) => ({
      sym: numberSym(constant(ratio(domain.base + d))),
      when: TRUE,
    }));
  }
  return boundedShapeOf(
    domain.schema,
    varName,
    sorts,
    3,
    domain.kind === "list" ? 8 : 3
  );
};

type VerifiedMap = Map<unknown, VerifiedFunction & { readonly id: number }>;

interface InductionProblem {
  readonly baseContext: Context;
  readonly defines: Solved["defines"];
  readonly goals: readonly Literal[];
  readonly otherSymbols: ReadonlyMap<string, Cases>;
  readonly schema: unknown;
  readonly varName: string;
}

const caseProof = (
  label: string,
  certificates?: readonly ProofCertificate[]
): InductionCaseProof => ({
  case: label,
  ...(certificates === undefined ? {} : { certificates }),
});

type FitAndGoalsResult =
  | { readonly formula: Formula; readonly ok: true }
  | { readonly error: string; readonly ok: false };

const evalFitAndGoals = (
  sym: Sym,
  schema: unknown,
  goals: readonly Literal[],
  defines: Solved["defines"],
  ctx: Context
): Effect.Effect<FitAndGoalsResult, never> =>
  Effect.flatMap(
    Effect.result(fitsOf(sym, schema, ctx, 0)),
    (fitRes): Effect.Effect<FitAndGoalsResult, never> => {
      if (Result.isFailure(fitRes)) {
        return Effect.succeed({
          error: errorText(fitRes.failure),
          ok: false,
        });
      }
      return Effect.map(
        Effect.result(evaluateGoals(goals, defines, ctx)),
        (goalRes): FitAndGoalsResult =>
          Result.isFailure(goalRes)
            ? { error: errorText(goalRes.failure), ok: false }
            : { formula: and(fitRes.success, goalRes.success), ok: true }
      );
    }
  );

/**
 * Checks if any bounded concrete unfolding of the inducted variable satisfies
 * `goals` (i.e. yields a genuine counterexample).
 */
const findBoundedCounterexample = (
  problem: InductionProblem,
  domain: BoundedDomain
): Effect.Effect<Record<string, unknown> | undefined, never> =>
  Effect.gen(function* () {
    const { baseContext, defines, goals, otherSymbols, varName } = problem;
    const sorts = new Map(baseContext.sorts);
    const instances = boundedInstancesFor(varName, domain, sorts);
    for (const inst of instances) {
      const localSorts = new Map(sorts);
      const ctx = cloneContext(baseContext, {
        sorts: localSorts,
        symbols: new Map([...otherSymbols, [varName, [inst]]]),
      });
      const evaled = yield* evalFitAndGoals(
        inst.sym,
        domain.schema,
        goals,
        defines,
        ctx
      );
      if (!evaled.ok) {
        continue;
      }
      if (
        !checkFormulaUnsat(
          and(inst.when, evaled.formula),
          ctx.definitions,
          localSorts
        ).unsat
      ) {
        const val = witnessValueOf(domain.kind, inst.sym);
        return val === undefined ? {} : { [`?${varName}`]: val };
      }
    }
    return undefined;
  });

const disproveOrRefuse = (
  problem: InductionProblem,
  domain: BoundedDomain,
  fallback: InductionResult
): Effect.Effect<InductionResult, never> =>
  Effect.map(findBoundedCounterexample(problem, domain), (witness) =>
    witness === undefined ? fallback : { status: "disproved" as const, witness }
  );

const unfoldFailure = (what: string, error: unknown): InductionResult => ({
  reason: `cannot unfold ${what}: ${errorMessage(error)}`,
  status: "refused",
});

const stepUnproved = (label: string): InductionResult => ({
  reason: `induction step "${label}" could not be proved (the property may need a stronger invariant)`,
  status: "refused",
});

interface StructuralCtor {
  readonly label: string;
  readonly sym: Sym;
  readonly when: Formula;
}

const makeShapeContext = (
  baseContext: Context,
  sorts: Map<string, Sort>
): Context =>
  cloneContext(baseContext, { broad: true, sorts, symbols: new Map() });

const makeInductiveTail = (
  name: string,
  schema: unknown,
  sorts: Map<string, Sort>
): {
  readonly lenNonNeg: Formula;
  readonly tailSym: Extract<Sym, { readonly kind: "inductive" }>;
} => {
  const lenName = `${name}#len`;
  sorts.set(lenName, "integer");
  return {
    lenNonNeg: atom({ linear: variable(lenName), relation: ">=" }),
    tailSym: makeInductiveSym(name, variable(lenName), schema),
  };
};

const buildListConstructors = (
  varName: string,
  schema: unknown,
  lookahead: 1 | 2,
  ctorSorts: Map<string, Sort>,
  baseContext: Context
): Effect.Effect<readonly StructuralCtor[] | InductionResult, never> =>
  Effect.gen(function* () {
    const shapeCtx = makeShapeContext(baseContext, ctorSorts);
    const elemSchema = buildOf(throughNames(schema))?.args[0];
    const elem1 = yield* Effect.result(
      shapeFor(
        `${varName}.${lookahead === 1 ? "head" : "h1"}`,
        elemSchema,
        shapeCtx
      )
    );
    if (Result.isFailure(elem1)) {
      return unfoldFailure("list element schema", elem1.failure);
    }
    const { lenNonNeg, tailSym } = makeInductiveTail(
      `${varName}.${lookahead === 1 ? "tail" : "t2"}`,
      schema,
      ctorSorts
    );
    const empty: StructuralCtor = {
      label: "base: []",
      sym: { items: [], kind: "list" },
      when: TRUE,
    };
    if (lookahead === 1) {
      return [
        empty,
        ...elem1.success.cases.map((ec, i) => ({
          label:
            elem1.success.cases.length === 1
              ? "step(cons)"
              : `step(${i + 1}:cons)`,
          sym: {
            items: [ec.sym],
            kind: "list" as const,
            rest: elemSchema,
            tail: tailSym,
          },
          when: and(ec.when, lenNonNeg),
        })),
      ];
    }
    const elem2 = yield* Effect.result(
      shapeFor(`${varName}.h2`, elemSchema, shapeCtx)
    );
    if (Result.isFailure(elem2)) {
      return unfoldFailure("list element schema", elem2.failure);
    }
    const singletons: StructuralCtor[] = elem1.success.cases.map((ec, i) => ({
      label:
        elem1.success.cases.length === 1 ? "base: [h]" : `base(${i + 1}:[h])`,
      sym: { items: [ec.sym], kind: "list" as const },
      when: ec.when,
    }));
    const cons2: StructuralCtor[] = elem1.success.cases.flatMap((e1) =>
      elem2.success.cases.map((e2) => ({
        label: "step(cons2)",
        sym: {
          items: [e1.sym, e2.sym],
          kind: "list" as const,
          rest: elemSchema,
          tail: tailSym,
        },
        when: and(and(e1.when, e2.when), lenNonNeg),
      }))
    );
    return [empty, ...singletons, ...cons2];
  });

const buildStructuralConstructors = (
  varName: string,
  schema: unknown,
  isList: boolean,
  ctorSorts: Map<string, Sort>,
  baseContext: Context
): Effect.Effect<readonly StructuralCtor[] | InductionResult, never> =>
  isList
    ? buildListConstructors(varName, schema, 1, ctorSorts, baseContext)
    : Effect.map(
        Effect.result(
          shapeFor(varName, schema, makeShapeContext(baseContext, ctorSorts))
        ),
        (shaped) =>
          Result.isFailure(shaped)
            ? unfoldFailure("recursive schema", shaped.failure)
            : shaped.success.cases.map((c, i) => ({
                label:
                  collectInductive(c.sym).length === 0
                    ? `base ${i + 1}`
                    : `step ${i + 1}`,
                sym: c.sym,
                when: c.when,
              }))
      );

const recordVerified = (
  verified: VerifiedMap,
  guards: GuardInfo[],
  info: LambdaInfo,
  check: VerifiedFunction | string
): Effect.Effect<VerifiedFunction & { readonly id: number }, Error> => {
  if (typeof check === "string") {
    return Effect.fail(new Error(check));
  }
  const created = { ...check, id: verified.size };
  verified.set(info.body, created);
  guards.push(check.guard);
  return Effect.succeed(created);
};

interface StructuralEnv {
  readonly constructors: readonly StructuralCtor[];
  readonly constructors2?: readonly StructuralCtor[];
  readonly ctorSorts: ReadonlyMap<string, Sort>;
  readonly guards: GuardInfo[];
  readonly isList: boolean;
  readonly problem: InductionProblem;
  readonly verified: VerifiedMap;
}

const ensureStructuralVerified = (
  fn: unknown,
  info: LambdaInfo,
  idx: number,
  args: readonly Sym[],
  env: StructuralEnv,
  localCtx: Context
): Effect.Effect<VerifiedFunction & { readonly id: number }, Error> =>
  Effect.gen(function* () {
    const existing = env.verified.get(info.body);
    if (existing !== undefined) {
      return existing;
    }
    const listSchema = env.isList ? env.problem.schema : undefined;
    const target: GuardTarget = {
      baseContext: localCtx,
      fn,
      info,
      otherArgs: args,
      paramIndex: idx,
    };
    let check = yield* verifyStructuralFunction(
      target,
      env.constructors,
      listSchema,
      1
    );
    if (typeof check === "string" && env.constructors2 !== undefined) {
      const check2 = yield* verifyStructuralFunction(
        target,
        env.constructors2,
        listSchema,
        2
      );
      if (typeof check2 !== "string") {
        check = check2;
      }
    }
    return yield* recordVerified(env.verified, env.guards, info, check);
  });

const makeStructuralInterceptor = (
  subNames: ReadonlySet<string>,
  env: StructuralEnv,
  localSorts: Map<string, Sort>,
  localCtx: Context,
  assumptions: Constraint[]
): NonNullable<Context["inductive"]> => {
  const memo = new Map<string, Sym>();
  const listSchema = env.isList ? env.problem.schema : undefined;
  let callCounter = 0;
  return {
    call: (rawFn, rawInfo, rawArgs) =>
      Effect.gen(function* () {
        const unwrapped = unwrapRecursiveCall(rawFn, rawInfo, rawArgs);
        if (unwrapped === undefined) {
          return undefined;
        }
        const { args, fn, info } = unwrapped;
        const idx = args.findIndex(
          (a) =>
            (a.kind === "inductive" &&
              (subNames.has(a.name) ||
                (env.isList && a.length !== undefined))) ||
            (env.constructors2 !== undefined &&
              a.kind === "list" &&
              a.tail !== undefined &&
              a.items.length === 1)
        );
        if (idx < 0) {
          return undefined;
        }
        const targetArg = args[idx] as Sym;
        const infoVerified = yield* ensureStructuralVerified(
          fn,
          info,
          idx,
          args,
          env,
          localCtx
        );
        if (
          targetArg.kind === "list" &&
          ((infoVerified.lookahead ?? 1) < 2 ||
            infoVerified.returnSort === "list")
        ) {
          return undefined;
        }
        const key = `f${infoVerified.id}#${args.map(symKey).join(",")}`;
        const sym = getOrSet(memo, key, () => {
          callCounter += 1;
          return freshReturnSym(
            infoVerified.returnSort,
            `ih$r${callCounter}`,
            localSorts,
            listSchema,
            assumptions
          );
        });
        return one(sym);
      }),
  };
};

const subConsOf = (sym: Sym): Sym | undefined =>
  sym.kind === "list" && sym.tail !== undefined && sym.items.length === 2
    ? {
        items: [sym.items[1] as Sym],
        kind: "list",
        ...(sym.rest === undefined ? {} : { rest: sym.rest }),
        tail: sym.tail,
      }
    : undefined;

const subValuesOf = (ctorSym: Sym, lookahead2: boolean): readonly Sym[] => {
  const subs: Sym[] = collectInductive(ctorSym);
  const cons = lookahead2 ? subConsOf(ctorSym) : undefined;
  return cons === undefined ? subs : [cons, ...subs];
};

const conjoinAll = (
  formula: Formula,
  constraints: readonly Constraint[]
): Formula => {
  let out = formula;
  for (const c of constraints) {
    out = and(out, atom(c));
  }
  return out;
};

const conjoinStructuralIH = (
  initial: Formula,
  subValues: readonly Sym[],
  problem: InductionProblem,
  guardCtx: Context,
  interceptor: NonNullable<Context["inductive"]>
): Effect.Effect<Formula | string, never> =>
  Effect.gen(function* () {
    let combined = initial;
    for (const sub of subValues) {
      const ihCtx: Context = {
        ...guardCtx,
        inductive: interceptor,
        symbols: new Map([
          ...problem.otherSymbols,
          [problem.varName, one(sub)],
        ]),
      };
      const subBad = yield* Effect.result(
        evaluateGoals(problem.goals, problem.defines, ihCtx)
      );
      if (Result.isFailure(subBad)) {
        return errorText(subBad.failure);
      }
      combined = and(combined, not(subBad.success));
    }
    return combined;
  });

const checkStructuralCtor = (
  ctor: StructuralCtor,
  env: StructuralEnv
): Effect.Effect<InductionCaseProof | InductionResult, never> =>
  Effect.gen(function* () {
    const { isList, problem } = env;
    const { baseContext, defines, goals, otherSymbols, schema, varName } =
      problem;
    const inductiveSubs = collectInductive(ctor.sym);
    const subValues = subValuesOf(ctor.sym, env.constructors2 !== undefined);
    const subNames = new Set(inductiveSubs.map((s) => s.name));
    const localSorts = new Map(env.ctorSorts);
    const localDefs = new Map(baseContext.definitions);
    const assumptions: Constraint[] = [];
    const guardCtx = cloneContext(baseContext, {
      definitions: localDefs,
      sorts: localSorts,
    });
    const interceptor = makeStructuralInterceptor(
      subNames,
      env,
      localSorts,
      guardCtx,
      assumptions
    );
    const stepCtx: Context = {
      ...guardCtx,
      inductive: interceptor,
      symbols: new Map([...otherSymbols, [varName, one(ctor.sym)]]),
    };
    const badRes = yield* Effect.result(evaluateGoals(goals, defines, stepCtx));
    if (Result.isFailure(badRes)) {
      return { reason: errorText(badRes.failure), status: "refused" as const };
    }
    const withIH = yield* conjoinStructuralIH(
      and(ctor.when, badRes.success),
      subValues,
      problem,
      guardCtx,
      interceptor
    );
    if (typeof withIH === "string") {
      return { reason: withIH, status: "refused" as const };
    }
    const verdict = checkFormulaUnsat(
      conjoinAll(withIH, assumptions),
      localDefs,
      localSorts
    );
    if (!verdict.unsat) {
      return yield* disproveOrRefuse(
        problem,
        { kind: isList ? "list" : "schema", schema },
        stepUnproved(ctor.label)
      );
    }
    return caseProof(ctor.label, verdict.certificates);
  });

const invokeStepFn = (
  fnSym: Sym,
  args: readonly Sym[],
  ctx: Context
): Effect.Effect<Cases, Error> => {
  const fn = callableOf(fnSym);
  if (fn === undefined) {
    return Effect.fail(new Error("fold step is not a callable function"));
  }
  const info = lambdaInfoOf(fn);
  return info === undefined
    ? applyCallable(fn, args, ctx, 0)
    : inlineLambda(info, args, ctx, 0, TRUE, scopeOf(fn));
};

const isPureCallableSym = (fnSym: Sym): boolean => {
  const fn = callableOf(fnSym);
  if (fn === undefined) {
    return false;
  }
  const info = lambdaInfoOf(fn);
  return info === undefined ? isArgumentsOnly(fn) : isPureLambda(fn, info);
};

interface DiscoveredFold {
  readonly fn: Sym;
  readonly initial: Sym;
}

const fnBodyOf = (sym: Sym): unknown => {
  const fn = callableOf(sym);
  if (fn === undefined) {
    return undefined;
  }
  return lambdaInfoOf(fn)?.body ?? (typeof fn === "function" ? fn : undefined);
};

const sameFoldSpec = (a: DiscoveredFold, b: DiscoveredFold): boolean => {
  if (symKey(a.initial) !== symKey(b.initial)) {
    return false;
  }
  const bodyA = fnBodyOf(a.fn);
  const bodyB = fnBodyOf(b.fn);
  return (
    bodyA !== undefined &&
    bodyB !== undefined &&
    (bodyA === bodyB || show(bodyA) === show(bodyB))
  );
};

/**
 * Discovers whether `goals` passes `varName` into a pure `array/reduce(xs, init, step)`.
 */
const discoverListFold = (
  problem: InductionProblem
): Effect.Effect<DiscoveredFold | undefined, never> =>
  Effect.gen(function* () {
    const { baseContext, defines, goals, otherSymbols, schema, varName } =
      problem;
    const probeSorts = new Map(baseContext.sorts);
    const { tailSym: probeSym } = makeInductiveTail(
      `${varName}.probe`,
      schema,
      probeSorts
    );
    let found: DiscoveredFold | undefined;
    let mismatch = false;
    const probeCtx = cloneContext(baseContext, {
      inductive: {
        call: () => Effect.succeed(undefined),
        reduce: (list, initial, fn) => {
          if (list.kind !== "inductive" || list.name !== probeSym.name) {
            return Effect.succeed(undefined);
          }
          const spec = { fn, initial };
          if (found === undefined) {
            found = spec;
          } else if (!sameFoldSpec(found, spec)) {
            mismatch = true;
            return Effect.fail(new Error("multiple distinct folds"));
          }
          return Effect.succeed(one(initial));
        },
      },
      sorts: probeSorts,
      symbols: new Map([...otherSymbols, [varName, one(probeSym)]]),
    });
    yield* Effect.result(evaluateGoals(goals, defines, probeCtx));
    if (mismatch || found === undefined || !isPureCallableSym(found.fn)) {
      return undefined;
    }
    return found;
  });

const foldCaseProof = (
  label: string,
  verdict: ReturnType<typeof checkFormulaUnsat>
): InductionCaseProof | undefined =>
  verdict.unsat ? caseProof(`fold:${label}`, verdict.certificates) : undefined;

interface SnocSubEnv {
  readonly assumptions: readonly Constraint[];
  readonly evalAt: (
    lenExpr: Linear,
    tag: string,
    foldCases: Cases
  ) => Effect.Effect<Formula, Error>;
  readonly fold: DiscoveredFold;
  readonly label: string;
  readonly lastSym: Sym;
  readonly nLinear: Linear;
  readonly stepCtx: Context;
}

const trySnocSubIH = (
  baseFormula: Formula,
  subCons: Sym,
  subStepCases: Cases,
  inLen: Linear,
  outLen: Linear,
  tag: string,
  env: SnocSubEnv,
  extraDisjunct?: Formula
): Effect.Effect<Formula | undefined, never> =>
  Effect.gen(function* () {
    const subIn = yield* Effect.result(
      env.evalAt(inLen, `subin${tag}`, one(subCons))
    );
    const subOut = yield* Effect.result(
      env.evalAt(outLen, `subout${tag}`, subStepCases)
    );
    if (Result.isFailure(subIn) || Result.isFailure(subOut)) {
      return undefined;
    }
    const ih =
      extraDisjunct === undefined
        ? or(subIn.success, not(subOut.success))
        : or(or(extraDisjunct, subIn.success), not(subOut.success));
    return and(baseFormula, ih);
  });

const proveSnocSubCons = (
  combined: Formula,
  subCons: Sym,
  env: SnocSubEnv
): Effect.Effect<InductionCaseProof | undefined, never> =>
  Effect.gen(function* () {
    const { assumptions, fold, label, lastSym, nLinear, stepCtx } = env;
    const subStepRes = yield* Effect.result(
      invokeStepFn(fold.fn, [subCons, lastSym], stepCtx)
    );
    if (Result.isFailure(subStepRes)) {
      return undefined;
    }
    const nLt1 = atom({
      linear: minus(constant(ONE), nLinear),
      relation: ">",
    });
    const withIH1 = yield* trySnocSubIH(
      combined,
      subCons,
      subStepRes.success,
      minus(nLinear, constant(ONE)),
      nLinear,
      "1",
      env,
      nLt1
    );
    if (withIH1 === undefined) {
      return undefined;
    }
    const full1 = conjoinAll(withIH1, assumptions);
    const first = checkFormulaUnsat(full1, stepCtx.definitions, stepCtx.sorts);
    if (first.unsat) {
      return foldCaseProof(label, first);
    }
    const withIH0 = yield* trySnocSubIH(
      full1,
      subCons,
      subStepRes.success,
      nLinear,
      plus(nLinear, constant(ONE)),
      "0",
      env
    );
    return withIH0 === undefined
      ? undefined
      : foldCaseProof(
          label,
          checkFormulaUnsat(withIH0, stepCtx.definitions, stepCtx.sorts)
        );
  });

const checkSnocFoldCtor = (
  ctor: StructuralCtor,
  lastCase: { readonly sym: Sym; readonly when: Formula },
  fold: DiscoveredFold,
  env: StructuralEnv
): Effect.Effect<InductionCaseProof | undefined, never> =>
  Effect.gen(function* () {
    const { baseContext, defines, goals, otherSymbols, schema, varName } =
      env.problem;
    const subNames = new Set(collectInductive(ctor.sym).map((s) => s.name));
    const localSorts = new Map(env.ctorSorts);
    const nName = `${varName}.n`;
    localSorts.set(nName, "integer");
    const nLinear = variable(nName);
    const localDefs = new Map(baseContext.definitions);
    const assumptions: Constraint[] = [{ linear: nLinear, relation: ">=" }];
    const guardCtx = cloneContext(baseContext, {
      definitions: localDefs,
      sorts: localSorts,
    });
    const baseInterceptor = makeStructuralInterceptor(
      subNames,
      env,
      localSorts,
      guardCtx,
      assumptions
    );

    const evalAt = (
      lenExpr: Linear,
      tag: string,
      foldCases: Cases
    ): Effect.Effect<Formula, Error> => {
      const xsSym = makeInductiveSym(`${varName}.${tag}`, lenExpr, schema);
      const ctx: Context = {
        ...guardCtx,
        inductive: {
          ...baseInterceptor,
          reduce: (list, initial, fn) =>
            list.kind === "inductive" &&
            list.name === xsSym.name &&
            sameFoldSpec(fold, { fn, initial })
              ? Effect.succeed(foldCases)
              : Effect.succeed(undefined),
        },
        symbols: new Map([...otherSymbols, [varName, one(xsSym)]]),
      };
      return evaluateGoals(goals, defines, ctx);
    };

    const stepCtx: Context = { ...guardCtx, inductive: baseInterceptor };
    const stepOutRes = yield* Effect.result(
      invokeStepFn(fold.fn, [ctor.sym, lastCase.sym], stepCtx)
    );
    if (Result.isFailure(stepOutRes)) {
      return undefined;
    }
    const outerIHRes = yield* Effect.result(
      evalAt(nLinear, "ih", one(ctor.sym))
    );
    const outerStepRes = yield* Effect.result(
      evalAt(plus(nLinear, constant(ONE)), "step", stepOutRes.success)
    );
    if (Result.isFailure(outerIHRes) || Result.isFailure(outerStepRes)) {
      return undefined;
    }

    const combined = conjoinAll(
      and(
        and(and(ctor.when, lastCase.when), not(outerIHRes.success)),
        outerStepRes.success
      ),
      assumptions
    );
    const subCons = subConsOf(ctor.sym);
    if (subCons !== undefined) {
      return yield* proveSnocSubCons(combined, subCons, {
        assumptions,
        evalAt,
        fold,
        label: ctor.label,
        lastSym: lastCase.sym,
        nLinear,
        stepCtx,
      });
    }
    return foldCaseProof(
      ctor.label,
      checkFormulaUnsat(combined, localDefs, localSorts)
    );
  });

const checkListBaseCase = (
  problem: InductionProblem
): Effect.Effect<InductionCaseProof | undefined, never> => {
  const { baseContext, defines, goals, otherSymbols, varName } = problem;
  const baseCtx = cloneContext(baseContext, {
    symbols: new Map([
      ...otherSymbols,
      [varName, one({ items: [], kind: "list" })],
    ]),
  });
  return Effect.map(
    Effect.result(evaluateGoals(goals, defines, baseCtx)),
    (baseRes) => {
      if (Result.isFailure(baseRes)) {
        return undefined;
      }
      const verdict = checkFormulaUnsat(
        baseRes.success,
        baseCtx.definitions,
        baseCtx.sorts
      );
      return verdict.unsat
        ? caseProof("base: []", verdict.certificates)
        : undefined;
    }
  );
};

/**
 * Snoc-induction for `array/reduce` over unbounded `schema/arrayOf` lists:
 * proves the base case `xs = []`, then proves the fold step lemma
 * `∀ acc, x, n >= 0. P(n, acc) => P(n + 1, step(acc, x))` by nested
 * 2-lookahead structural induction on `acc`.
 */
const proveListSnocFold = (
  problem: InductionProblem
): Effect.Effect<InductionResult | undefined, never> =>
  Effect.gen(function* () {
    const { baseContext, schema, varName } = problem;
    const fold = yield* discoverListFold(problem);
    if (
      fold === undefined ||
      sortOfSym(fold.initial, baseContext.sorts) !== "list"
    ) {
      return undefined;
    }
    const baseProof = yield* checkListBaseCase(problem);
    if (baseProof === undefined) {
      return undefined;
    }
    const ctorSorts = new Map(baseContext.sorts);
    const elemSchema = buildOf(throughNames(schema))?.args[0];
    const shapeCtx = makeShapeContext(baseContext, ctorSorts);
    const lastShape = yield* Effect.result(
      shapeFor(`${varName}.last`, elemSchema, shapeCtx)
    );
    const ctors1 = yield* buildListConstructors(
      `${varName}.acc`,
      schema,
      1,
      ctorSorts,
      baseContext
    );
    const ctors2 = yield* buildListConstructors(
      `${varName}.acc`,
      schema,
      2,
      ctorSorts,
      baseContext
    );
    if (
      Result.isFailure(lastShape) ||
      !(Array.isArray(ctors1) && Array.isArray(ctors2))
    ) {
      return undefined;
    }

    const env: StructuralEnv = {
      constructors: ctors1,
      constructors2: ctors2,
      ctorSorts,
      guards: [],
      isList: true,
      problem,
      verified: new Map(),
    };
    const caseProofs: InductionCaseProof[] = [baseProof];

    for (const lastCase of lastShape.success.cases) {
      for (const ctor of ctors2) {
        const res = yield* checkSnocFoldCtor(ctor, lastCase, fold, env);
        if (res === undefined) {
          return undefined;
        }
        caseProofs.push(res);
      }
    }

    return {
      proof: {
        basis: "list",
        cases: caseProofs,
        guards: env.guards,
        kind: "induction",
        target: `?${varName}`,
      },
      status: "proved",
    };
  });

/**
 * Attempts structural induction over a recursive schema or unbounded `arrayOf`.
 */
const proveStructural = (
  problem: InductionProblem,
  isList: boolean
): Effect.Effect<InductionResult, never> =>
  Effect.gen(function* () {
    const { baseContext, schema, varName } = problem;
    if (isStructurallyUninhabited(schema)) {
      return {
        proof: {
          basis: "schema",
          cases: [caseProof("uninhabited", [contradictionCertificate()])],
          guards: [],
          kind: "induction",
          target: cleanVar(varName),
        },
        status: "proved",
      } satisfies InductionResult;
    }

    const ctorSorts = new Map(baseContext.sorts);
    const builtCtors = yield* buildStructuralConstructors(
      varName,
      schema,
      isList,
      ctorSorts,
      baseContext
    );
    if (!Array.isArray(builtCtors)) {
      return builtCtors as InductionResult;
    }

    const runCtors = (
      ctors: readonly StructuralCtor[],
      constructors2?: readonly StructuralCtor[]
    ) =>
      Effect.gen(function* () {
        const env: StructuralEnv = {
          constructors: builtCtors,
          ...(constructors2 === undefined ? {} : { constructors2 }),
          ctorSorts,
          guards: [],
          isList,
          problem,
          verified: new Map(),
        };
        const caseProofs: InductionCaseProof[] = [];
        for (const ctor of ctors) {
          const res = yield* checkStructuralCtor(ctor, env);
          if ("status" in res) {
            return res;
          }
          caseProofs.push(res);
        }
        return {
          proof: {
            basis: isList ? "list" : "schema",
            cases: caseProofs,
            guards: env.guards,
            kind: "induction",
            target: `?${varName}`,
          },
          status: "proved",
        } satisfies InductionResult;
      });

    const first = yield* runCtors(builtCtors);
    if (first.status === "proved" || first.status === "disproved" || !isList) {
      return first;
    }

    const ctors2 = yield* buildListConstructors(
      varName,
      schema,
      2,
      ctorSorts,
      baseContext
    );
    if (Array.isArray(ctors2)) {
      const second = yield* runCtors(ctors2, ctors2);
      if (second.status === "proved" || second.status === "disproved") {
        return second;
      }
    }

    const folded = yield* proveListSnocFold(problem);
    if (folded !== undefined) {
      return folded;
    }

    return yield* disproveOrRefuse(problem, { kind: "list", schema }, first);
  });

const findNumericParamIndex = (
  args: readonly Sym[],
  kName: string,
  kLinear: Linear,
  discoverOnly: boolean
): number => {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === undefined || a.kind !== "number" || a.nonlinear !== undefined) {
      continue;
    }
    if (
      sameLinear(a.linear, kLinear) ||
      (discoverOnly && a.linear.coefficients.has(kName))
    ) {
      return i;
    }
  }
  return -1;
};

interface StrongNumericCall {
  readonly args: readonly Sym[];
  readonly body: unknown;
  readonly paramIndex: number;
  readonly sym: Sym;
}

interface NumericInductiveState {
  readonly base: bigint;
  callCounter: number;
  readonly guards: GuardInfo[];
  readonly ihVars: Set<string>;
  readonly kGeBaseFormula: Formula;
  readonly kLinear: Linear;
  readonly kName: string;
  readonly kPlus1Sym: Sym;
  readonly kSym: Sym;
  readonly localDefs: Map<string, readonly Constraint[]>;
  readonly localFloors: Map<string, string>;
  readonly localSorts: Map<string, Sort>;
  readonly memo: Map<string, { readonly sym: Sym; readonly varName: string }>;
  readonly paramBindings: Map<unknown, readonly (readonly [number, string])[]>;
  readonly paramGuard: Formula;
  readonly problem: InductionProblem;
  readonly verified: VerifiedMap;
}

const linearVarName = (sym: Sym | undefined): string | undefined => {
  if (
    sym === undefined ||
    sym.kind !== "number" ||
    sym.nonlinear !== undefined ||
    !isZero(sym.linear.constant) ||
    sym.linear.coefficients.size !== 1
  ) {
    return undefined;
  }
  const entry = [...sym.linear.coefficients.entries()][0];
  return entry !== undefined && entry[1].n === 1n && entry[1].d === 1n
    ? entry[0]
    : undefined;
};

const isProvedStrictlySmaller = (
  arg: Sym | undefined,
  state: NumericInductiveState,
  guard: Formula,
  ctx: Context
): boolean => {
  if (
    arg === undefined ||
    arg.kind !== "number" ||
    arg.nonlinear !== undefined ||
    !isIntegralLinear(arg.linear, ctx.sorts)
  ) {
    return false;
  }
  const baseRat = ratio(state.base);
  const kGeBase: Constraint = {
    linear: minus(state.kLinear, constant(baseRat)),
    relation: ">=",
  };
  const gtK: Constraint = {
    linear: minus(arg.linear, state.kLinear),
    relation: ">",
  };
  const belowBase: Constraint = {
    linear: minus(constant(baseRat), arg.linear),
    relation: ">",
  };
  return !(
    isFormulaSat(guard, ctx.definitions, ctx.sorts, [kGeBase, gtK]) ||
    isFormulaSat(guard, ctx.definitions, ctx.sorts, [kGeBase, belowBase])
  );
};

const matchOtherParamBindings = (
  args: readonly Sym[],
  idx: number,
  otherSymbols: ReadonlyMap<string, Cases>
): readonly (readonly [number, string])[] => {
  const bindings: (readonly [number, string])[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (i === idx) {
      continue;
    }
    const argVar = linearVarName(args[i]);
    if (argVar === undefined) {
      continue;
    }
    for (const [otherName, otherCases] of otherSymbols) {
      if (
        otherCases.length === 1 &&
        linearVarName(otherCases[0]?.sym) === argVar
      ) {
        bindings.push([i, otherName]);
        break;
      }
    }
  }
  return bindings;
};

const ensureNumericVerified = (
  state: NumericInductiveState,
  fn: unknown,
  info: LambdaInfo,
  idx: number,
  args: readonly Sym[]
): Effect.Effect<VerifiedFunction & { readonly id: number }, Error> =>
  Effect.gen(function* () {
    const existing = state.verified.get(info.body);
    if (existing !== undefined) {
      return existing;
    }
    state.paramBindings.set(
      info.body,
      matchOtherParamBindings(args, idx, state.problem.otherSymbols)
    );
    const check = yield* verifyNumericFunction(
      {
        baseContext: {
          ...state.problem.baseContext,
          definitions: state.localDefs,
          floors: state.localFloors,
          sorts: state.localSorts,
        },
        fn,
        info,
        otherArgs: args,
        paramIndex: idx,
      },
      state.base,
      state.paramGuard
    );
    return yield* recordVerified(state.verified, state.guards, info, check);
  });

const interceptStrongNumericCall = (
  state: NumericInductiveState,
  info: LambdaInfo,
  args: readonly Sym[],
  ctx: Context,
  guard: Formula,
  discoverOnly: boolean,
  strongCalls: StrongNumericCall[] | undefined
): Cases | undefined => {
  const verified = state.verified.get(info.body);
  if (verified === undefined) {
    return undefined;
  }
  if (discoverOnly) {
    state.callCounter += 1;
    return one(
      freshReturnSym(
        verified.returnSort,
        `probe$r${state.callCounter}`,
        ctx.sorts
      )
    );
  }
  if (
    strongCalls === undefined ||
    !isProvedStrictlySmaller(args[verified.paramIndex], state, guard, ctx)
  ) {
    return undefined;
  }
  state.callCounter += 1;
  const rName = `ih$s${state.callCounter}`;
  const sym = freshReturnSym(verified.returnSort, rName, ctx.sorts);
  state.localSorts.set(rName, ctx.sorts.get(rName) ?? "real");
  strongCalls.push({
    args,
    body: info.body,
    paramIndex: verified.paramIndex,
    sym,
  });
  return one(sym);
};

const makeNumericInterceptor = (
  state: NumericInductiveState,
  allowOnK: boolean,
  substitutions?: ReadonlyMap<string, NumberSym>,
  discoverOnly = false,
  strongCalls?: StrongNumericCall[]
): NonNullable<Context["inductive"]> => ({
  call: (rawFn, rawInfo, rawArgs, ctx, guard = TRUE) =>
    Effect.gen(function* () {
      const unwrapped = unwrapRecursiveCall(rawFn, rawInfo, rawArgs);
      if (unwrapped === undefined) {
        return undefined;
      }
      const { args, fn, info } = unwrapped;
      const idx = findNumericParamIndex(
        args,
        state.kName,
        state.kLinear,
        discoverOnly
      );
      if (idx < 0) {
        return interceptStrongNumericCall(
          state,
          info,
          args,
          ctx,
          guard,
          discoverOnly,
          strongCalls
        );
      }
      const entry = yield* ensureNumericVerified(state, fn, info, idx, args);
      if (
        !allowOnK &&
        discoverOnly &&
        !sameLinear((args[idx] as NumberSym).linear, state.kLinear)
      ) {
        return undefined;
      }
      const key = `f${entry.id}#k#${args.map((a, i) => (i === idx ? "_" : show(a))).join(",")}`;
      const cached = getOrSet(state.memo, key, () => {
        state.callCounter += 1;
        const rName = `ih$r${state.callCounter}`;
        state.ihVars.add(rName);
        return {
          sym: freshReturnSym(entry.returnSort, rName, state.localSorts),
          varName: rName,
        };
      });
      return one(substitutions?.get(cached.varName) ?? cached.sym);
    }),
  ...(substitutions === undefined ? {} : { substitutions }),
});

const checkNumericBaseCase = (
  problem: InductionProblem,
  base: bigint
): Effect.Effect<InductionCaseProof | InductionResult, never> => {
  const { baseContext, defines, goals, otherSymbols, schema, varName } =
    problem;
  const baseRat = ratio(base);
  const baseSym = numberSym(constant(baseRat));
  const baseCtx = cloneContext(baseContext, {
    symbols: new Map([...otherSymbols, [varName, one(baseSym)]]),
  });
  return Effect.map(
    evalFitAndGoals(baseSym, schema, goals, defines, baseCtx),
    (evaled) => {
      if (!evaled.ok) {
        return { reason: evaled.error, status: "refused" as const };
      }
      const verdict = checkFormulaUnsat(
        evaled.formula,
        baseCtx.definitions,
        baseCtx.sorts
      );
      return verdict.unsat
        ? caseProof(`base(?${varName}=${base})`, verdict.certificates)
        : {
            status: "disproved" as const,
            witness: { [`?${varName}`]: toNumber(baseRat) },
          };
    }
  );
};

const strongIhForCall = (
  call: StrongNumericCall,
  state: NumericInductiveState,
  stepCtx: Context
): Effect.Effect<Formula, never> => {
  const { defines, goals, otherSymbols, schema, varName } = state.problem;
  const varSym = call.args[call.paramIndex];
  if (varSym === undefined) {
    return Effect.succeed(TRUE);
  }
  const callSymbols = new Map(otherSymbols);
  callSymbols.set(varName, one(varSym));
  for (const [argIdx, otherVar] of state.paramBindings.get(call.body) ?? []) {
    const boundSym = call.args[argIdx];
    if (boundSym !== undefined) {
      callSymbols.set(otherVar, one(boundSym));
    }
  }
  const callCtx: Context = {
    ...stepCtx,
    inductive: {
      call: (rawFn, rawInfo, rawArgs) => {
        const unwrapped = unwrapRecursiveCall(rawFn, rawInfo, rawArgs);
        return Effect.succeed(
          unwrapped !== undefined && unwrapped.info.body === call.body
            ? one(call.sym)
            : undefined
        );
      },
    },
    symbols: callSymbols,
  };
  return Effect.map(
    evalFitAndGoals(varSym, schema, goals, defines, callCtx),
    (evaled) => (evaled.ok ? not(evaled.formula) : TRUE)
  );
};

const evaluateNumericStepWithStrongIh = (
  baseBranchCond: Formula,
  strongCalls: readonly StrongNumericCall[],
  state: NumericInductiveState,
  stepCtx: Context
): Effect.Effect<StepVerdict | string, never> =>
  Effect.gen(function* () {
    const { defines, goals } = state.problem;
    const directGoals = yield* Effect.result(
      evaluateGoals(goals, defines, stepCtx)
    );
    if (!Result.isSuccess(directGoals)) {
      return yield* evaluateStepUnderBranch(
        goals,
        defines,
        baseBranchCond,
        stepCtx
      );
    }
    let combinedCond = baseBranchCond;
    const initial = checkFormulaUnsat(
      and(combinedCond, directGoals.success),
      stepCtx.definitions,
      stepCtx.sorts
    );
    if (initial.unsat || strongCalls.length === 0) {
      return initial;
    }
    for (const call of strongCalls) {
      combinedCond = and(
        combinedCond,
        yield* strongIhForCall(call, state, stepCtx)
      );
    }
    return checkFormulaUnsat(
      and(combinedCond, directGoals.success),
      stepCtx.definitions,
      stepCtx.sorts
    );
  });

const makeNumericContext = (
  state: NumericInductiveState,
  sym: Sym,
  inductive: NonNullable<Context["inductive"]>,
  options: { readonly cloneMaps?: boolean; readonly guard?: Formula } = {}
): Context => ({
  ...state.problem.baseContext,
  definitions: options.cloneMaps ? new Map(state.localDefs) : state.localDefs,
  floors: options.cloneMaps ? new Map(state.localFloors) : state.localFloors,
  ...(options.guard === undefined ? {} : { guard: options.guard }),
  inductive,
  sorts: options.cloneMaps ? new Map(state.localSorts) : state.localSorts,
  symbols: new Map([
    ...state.problem.otherSymbols,
    [state.problem.varName, one(sym)],
  ]),
});

const checkNumericStepBranch = (
  branch: IHBranch,
  state: NumericInductiveState
): Effect.Effect<
  | { readonly certificates?: readonly ProofCertificate[]; readonly ok: true }
  | InductionResult,
  never
> =>
  Effect.gen(function* () {
    const { schema, varName } = state.problem;
    const strongCalls: StrongNumericCall[] = [];
    const stepCtx = makeNumericContext(
      state,
      state.kPlus1Sym,
      makeNumericInterceptor(state, false, branch.subs, false, strongCalls),
      { cloneMaps: true, guard: and(state.kGeBaseFormula, state.paramGuard) }
    );
    const fitRes = yield* Effect.result(
      fitsOf(state.kPlus1Sym, schema, stepCtx, 0)
    );
    if (Result.isFailure(fitRes)) {
      return { reason: errorText(fitRes.failure), status: "refused" as const };
    }
    const baseBranchCond = and(
      and(state.kGeBaseFormula, branch.when),
      fitRes.success
    );
    stepCtx.guard = and(baseBranchCond, state.paramGuard);
    const finalRes = yield* evaluateNumericStepWithStrongIh(
      baseBranchCond,
      strongCalls,
      state,
      stepCtx
    );
    if (typeof finalRes === "string") {
      return { reason: finalRes, status: "refused" as const };
    }
    if (finalRes.unsat) {
      return {
        ...(finalRes.certificates === undefined
          ? {}
          : { certificates: finalRes.certificates }),
        ok: true as const,
      };
    }
    if (branch.unique && strongCalls.length === 0) {
      const kVal = finalRes.assignment.get(state.kName);
      return {
        status: "disproved" as const,
        witness:
          kVal === undefined
            ? {}
            : {
                [`?${varName}`]: toNumber(
                  plus(constant(kVal), constant(ONE)).constant
                ),
              },
      };
    }
    return yield* disproveOrRefuse(
      state.problem,
      { base: state.base, kind: "integer", schema },
      stepUnproved(`?${varName}=k+1`)
    );
  });

const appendProofCerts = (
  acc: ProofCertificate[] | undefined,
  next: readonly ProofCertificate[] | undefined
): ProofCertificate[] | undefined => {
  if (acc === undefined || next === undefined) {
    return undefined;
  }
  acc.push(...next);
  return acc;
};

const runNumericStepBranches = (
  ihBranches: readonly IHBranch[],
  state: NumericInductiveState
): Effect.Effect<InductionCaseProof | InductionResult, never> =>
  Effect.gen(function* () {
    let stepCerts: ProofCertificate[] | undefined = [];
    for (const branch of ihBranches) {
      const res = yield* checkNumericStepBranch(branch, state);
      if ("status" in res) {
        return res;
      }
      stepCerts = appendProofCerts(stepCerts, res.certificates);
    }
    return caseProof(`step(?${state.problem.varName}=k+1)`, stepCerts);
  });

/**
 * Attempts numeric induction on integer `?n >= base` for goals calling a
 * guarded recursive lambda on `?n`. Supports both linear inequalities and
 * polynomial equality cancellation (`sum-odd(n) = n^2`, etc.).
 */
const proveNumeric = (
  problem: InductionProblem,
  base: bigint
): Effect.Effect<InductionResult, never> =>
  Effect.gen(function* () {
    const { baseContext, defines, goals, otherSymbols, varName } = problem;
    const baseRat = ratio(base);
    const kName = `${varName}$k`;
    const kLinear = variable(kName);
    const kSym = numberSym(kLinear);
    const kPlus1Sym = numberSym(plus(kLinear, constant(ONE)));
    const kGeBaseFormula = atom({
      linear: minus(kLinear, constant(baseRat)),
      relation: ">=",
    });

    const localSorts = new Map(baseContext.sorts);
    localSorts.set(kName, "integer");
    const paramDefs = new Map(baseContext.definitions);
    const paramFloors = new Map(baseContext.floors);
    const paramCtx: Context = {
      ...baseContext,
      definitions: paramDefs,
      floors: paramFloors,
      sorts: localSorts,
      symbols: otherSymbols,
    };
    const independentGoals = goals.filter(
      (g) => !g.variables.includes(varName)
    );
    const paramGuardRes =
      independentGoals.length > 0
        ? yield* Effect.result(evaluateGoals(independentGoals, [], paramCtx))
        : Result.succeed(TRUE);
    const paramGuard = Result.isSuccess(paramGuardRes)
      ? paramGuardRes.success
      : TRUE;

    const state: NumericInductiveState = {
      base,
      callCounter: 0,
      guards: [],
      ihVars: new Set<string>(),
      kGeBaseFormula,
      kLinear,
      kName,
      kPlus1Sym,
      kSym,
      localDefs: new Map(paramDefs),
      localFloors: new Map(paramFloors),
      localSorts,
      memo: new Map(),
      paramBindings: new Map(),
      paramGuard,
      problem,
      verified: new Map(),
    };

    const probeCtx = makeNumericContext(
      state,
      kPlus1Sym,
      makeNumericInterceptor(state, false, undefined, true),
      { guard: and(kGeBaseFormula, paramGuard) }
    );
    const probeRes = yield* Effect.result(
      evaluateGoals(goals, defines, probeCtx)
    );
    if (state.verified.size === 0) {
      return {
        reason: Result.isFailure(probeRes)
          ? errorText(probeRes.failure)
          : "no guarded recursive function found for numeric induction",
        status: "refused",
      };
    }

    const baseCase = yield* checkNumericBaseCase(problem, base);
    if ("status" in baseCase) {
      return baseCase;
    }

    const ihBranches = yield* buildNumericIHBranches(state);
    if (typeof ihBranches === "string") {
      return { reason: ihBranches, status: "refused" };
    }

    const stepCase = yield* runNumericStepBranches(ihBranches, state);
    if ("status" in stepCase) {
      return stepCase;
    }

    return {
      proof: {
        basis: "integer",
        cases: [baseCase, stepCase],
        guards: state.guards,
        kind: "induction",
        target: `?${varName}`,
      },
      status: "proved",
    };
  });

const mapWrapperArgs = (
  innerInfo: LambdaInfo,
  outerInfo: LambdaInfo,
  args: readonly Sym[]
): readonly Sym[] | undefined => {
  const mapped: Sym[] = [];
  for (const p of innerInfo.parameters) {
    const at = outerInfo.parameters.indexOf(p);
    if (at < 0 || args[at] === undefined) {
      return undefined;
    }
    mapped.push(args[at] as Sym);
  }
  return mapped;
};

/**
 * Normalizes a call `(fn, info, args)` when `fn` is either a recursive lambda
 * directly or a `suspendIn`-created wrapper carrying the recursive lambda and
 * its closed-over bindings as extra parameters. Returns the canonical recursive
 * `{ fn, info, args }` (matching `info.parameters`), or undefined if not recursive.
 */
const unwrapRecursiveCall = (
  fn: unknown,
  info: LambdaInfo,
  args: readonly Sym[]
):
  | {
      readonly args: readonly Sym[];
      readonly fn: unknown;
      readonly info: LambdaInfo;
    }
  | undefined => {
  for (const arg of args) {
    const candidate = callableOf(arg);
    const innerInfo =
      candidate === undefined ? undefined : lambdaInfoOf(candidate);
    if (
      innerInfo !== undefined &&
      innerInfo.body === info.body &&
      innerInfo.parameters.length < info.parameters.length
    ) {
      const mappedArgs = mapWrapperArgs(innerInfo, info, args);
      return mappedArgs === undefined
        ? undefined
        : { args: mappedArgs, fn: candidate, info: innerInfo };
    }
  }
  return mentionsSelf(fn, info) ? { args, fn, info } : undefined;
};

/** True when `info.body` mentions a name that resolves to a lambda with the same body. */
const mentionsSelf = (fn: unknown, info: LambdaInfo): boolean => {
  const scope = scopeOf(fn);
  const walk = (node: unknown): boolean => {
    if (typeof node === "string") {
      const resolved = resolveIn(node, info.environment, scope);
      return (
        resolved !== UNBOUND &&
        (resolved === fn || lambdaInfoOf(resolved)?.body === info.body)
      );
    }
    if (Array.isArray(node)) {
      return node[0] !== "quote" && node.some(walk);
    }
    return isPlainObject(node) && Object.values(node).some(walk);
  };
  return walk(info.body);
};

interface IHBranch {
  readonly subs: ReadonlyMap<string, NumberSym>;
  readonly unique: boolean;
  readonly when: Formula;
}

/** Extracts `[left, right]` from `not (= a b)` or `not (number/equals? a b)`. */
const extractDeniedEquality = (
  goal: Literal
): readonly [unknown, unknown] | undefined => {
  if (!isForm(goal, "not")) {
    return undefined;
  }
  const inner = goal.parts[0];
  if (isForm(inner, "=")) {
    return [inner.parts[0], inner.parts[1]];
  }
  if (
    inner instanceof DeferredCall &&
    nameOf(inner.fn) === "number/equals?" &&
    inner.args.length === 2
  ) {
    return [inner.args[0], inner.args[1]];
  }
  return undefined;
};

const evalDeniedEquality = (
  goals: readonly Literal[],
  eqGoalIndex: number,
  ctx: Context
): Effect.Effect<
  | { readonly left: Cases; readonly pre: Formula; readonly right: Cases }
  | undefined,
  never
> =>
  Effect.gen(function* () {
    const [eqLeft, eqRight] = extractDeniedEquality(
      goals[eqGoalIndex] as Literal
    ) as readonly [unknown, unknown];
    const preGoals = goals.filter((_, i) => i !== eqGoalIndex);
    const preRes = yield* Effect.result(evaluateGoals(preGoals, [], ctx));
    const leftRes = yield* Effect.result(symbolicTerm(eqLeft, ctx));
    const rightRes = yield* Effect.result(symbolicTerm(eqRight, ctx));
    return Result.isSuccess(preRes) &&
      Result.isSuccess(leftRes) &&
      Result.isSuccess(rightRes)
      ? {
          left: leftRes.success,
          pre: preRes.success,
          right: rightRes.success,
        }
      : undefined;
  });

const extractBranchesFromPairs = (
  leftCases: Cases,
  rightCases: Cases,
  kGeBaseFormula: Formula,
  state: NumericInductiveState
): readonly IHBranch[] | undefined => {
  const branches: IHBranch[] = [];
  for (const {
    syms: [a, b],
    when,
  } of product([leftCases, rightCases])) {
    const cond = and(kGeBaseFormula, when);
    if (checkFormulaUnsat(cond, state.localDefs, state.localSorts).unsat) {
      continue;
    }
    if (a?.kind !== "number" || b?.kind !== "number") {
      return undefined;
    }
    const eq = extractPolyEquality(a, b, state.ihVars);
    if (eq === undefined) {
      return undefined;
    }
    branches.push({
      subs: new Map([eq]),
      unique: state.ihVars.size === 1,
      when: cond,
    });
  }
  return branches.length > 0 ? branches : undefined;
};

const tryPolyEqualityIHBranches = (
  eqGoalIndex: number,
  state: NumericInductiveState
): Effect.Effect<readonly IHBranch[] | undefined, never> =>
  Effect.gen(function* () {
    const { goals, schema } = state.problem;
    const preCtx = makeNumericContext(
      state,
      state.kSym,
      makeNumericInterceptor(state, true)
    );
    const fitK = yield* Effect.result(fitsOf(state.kSym, schema, preCtx, 0));
    const evaled = yield* evalDeniedEquality(goals, eqGoalIndex, preCtx);
    if (Result.isFailure(fitK) || evaled === undefined) {
      return undefined;
    }
    const preFormula = and(and(state.kGeBaseFormula, fitK.success), evaled.pre);
    if (
      !checkFormulaUnsat(
        and(state.kGeBaseFormula, not(preFormula)),
        state.localDefs,
        state.localSorts
      ).unsat
    ) {
      return undefined;
    }
    return extractBranchesFromPairs(
      evaled.left,
      evaled.right,
      state.kGeBaseFormula,
      state
    );
  });

const findDeniedEqualityIndex = (
  goals: readonly Literal[],
  defines: Solved["defines"]
): number =>
  defines.length > 0
    ? -1
    : goals.findIndex((g) => extractDeniedEquality(g) !== undefined);

/**
 * Builds the Induction Hypothesis branches for `¬Bad(k)`.
 * Handles both standard linear IH formulas and nonlinear equality IHs
 * (`not (sum-odd(k) = f(k))` -> `IH: r_0 = f(k)` per branch of `f(k)`).
 */
const buildNumericIHBranches = (
  state: NumericInductiveState
): Effect.Effect<readonly IHBranch[] | string, never> =>
  Effect.gen(function* () {
    const { defines, goals } = state.problem;
    const eqGoalIndex = findDeniedEqualityIndex(goals, defines);
    if (eqGoalIndex >= 0) {
      const polyBranches = yield* tryPolyEqualityIHBranches(eqGoalIndex, state);
      if (polyBranches !== undefined) {
        return polyBranches;
      }
    }
    const ihCtx = makeNumericContext(
      state,
      state.kSym,
      makeNumericInterceptor(state, true)
    );
    const badK = yield* Effect.result(evaluateGoals(goals, defines, ihCtx));
    if (Result.isFailure(badK)) {
      return errorText(badK.failure);
    }
    return [
      {
        subs: new Map(),
        unique: false,
        when: and(state.kGeBaseFormula, not(badK.success)),
      },
    ];
  });

type StepVerdict =
  | {
      readonly certificates?: readonly ProofCertificate[];
      readonly unsat: true;
    }
  | {
      readonly assignment: ReadonlyMap<string, Rational>;
      readonly unsat: false;
    };

const checkStepEqualityCase = (
  a: Sym | undefined,
  b: Sym | undefined,
  cond: Formula,
  stepCtx: Context,
  fallbackError: string
): StepVerdict | string => {
  const condVerdict = checkFormulaUnsat(
    cond,
    stepCtx.definitions,
    stepCtx.sorts
  );
  if (condVerdict.unsat) {
    return condVerdict;
  }
  if (a?.kind !== "number" || b?.kind !== "number") {
    return fallbackError;
  }
  const subs = stepCtx.inductive?.substitutions;
  const diff = polySub(applyPolySubs(a, subs), applyPolySubs(b, subs));
  if (diff.nonlinear === undefined) {
    const neq = not(atom({ linear: diff.linear, relation: "=" }));
    return checkFormulaUnsat(
      and(cond, neq),
      stepCtx.definitions,
      stepCtx.sorts
    );
  }
  const val = evalNumberSym(diff, condVerdict.assignment);
  return val !== undefined && !isZero(val)
    ? { assignment: condVerdict.assignment, unsat: false }
    : fallbackError;
};

/**
 * Evaluates `Bad(k + 1)` under an IH branch `branchCond` (and its polynomial
 * substitutions). If a branch pins all linear variables to unique constants
 * (e.g. `k = 999999`), evaluates any remaining nonlinear comparison directly
 * at that concrete point!
 */
const evaluateStepUnderBranch = (
  goals: readonly Literal[],
  defines: Solved["defines"],
  branchCond: Formula,
  stepCtx: Context
): Effect.Effect<StepVerdict | string, never> =>
  Effect.gen(function* () {
    const direct = yield* Effect.result(evaluateGoals(goals, defines, stepCtx));
    if (Result.isSuccess(direct)) {
      return checkFormulaUnsat(
        and(branchCond, direct.success),
        stepCtx.definitions,
        stepCtx.sorts
      );
    }
    const fallbackError = errorText(direct.failure);
    const eqGoalIndex = findDeniedEqualityIndex(goals, defines);
    if (eqGoalIndex < 0) {
      return fallbackError;
    }
    const evaled = yield* evalDeniedEquality(goals, eqGoalIndex, stepCtx);
    if (evaled === undefined) {
      return fallbackError;
    }

    let allCerts: ProofCertificate[] | undefined = [];
    for (const {
      syms: [a, b],
      when,
    } of product([evaled.left, evaled.right])) {
      const verdict = checkStepEqualityCase(
        a,
        b,
        and(and(branchCond, evaled.pre), when),
        stepCtx,
        fallbackError
      );
      if (typeof verdict === "string" || !verdict.unsat) {
        return verdict;
      }
      allCerts = appendProofCerts(allCerts, verdict.certificates);
    }
    return allCerts === undefined
      ? { unsat: true }
      : { certificates: allCerts, unsat: true };
  });

const shapeOtherVars = (
  typedSchemas: readonly { readonly name: string; readonly schema: unknown }[],
  skipName: string,
  baseContext: Context
): Effect.Effect<Map<string, Cases> | string, never> =>
  Effect.gen(function* () {
    const otherSymbols = new Map<string, Cases>();
    for (const { name, schema } of typedSchemas) {
      if (name === skipName) {
        continue;
      }
      const shaped = yield* Effect.result(shapeFor(name, schema, baseContext));
      if (Result.isFailure(shaped)) {
        return errorText(shaped.failure);
      }
      otherSymbols.set(name, shaped.success.cases);
    }
    return otherSymbols;
  });

const tryNumericCandidates = (
  typedSchemas: readonly { readonly name: string; readonly schema: unknown }[],
  goals: readonly Literal[],
  defines: Solved["defines"],
  baseContext: Context
): Effect.Effect<InductionResult | undefined, never> =>
  Effect.gen(function* () {
    let firstRefused: InductionResult | undefined;
    for (const candidate of typedSchemas) {
      const base = yield* findIntegerLowerBound(
        candidate.name,
        candidate.schema,
        goals,
        baseContext
      );
      if (base === undefined) {
        continue;
      }
      const otherSymbols = yield* shapeOtherVars(
        typedSchemas,
        candidate.name,
        baseContext
      );
      if (typeof otherSymbols === "string") {
        continue;
      }
      const res = yield* proveNumeric(
        {
          baseContext,
          defines,
          goals,
          otherSymbols,
          schema: candidate.schema,
          varName: candidate.name,
        },
        base
      );
      if (res.status !== "refused") {
        return res;
      }
      firstRefused ??= res;
    }
    return firstRefused;
  });

/**
 * Entry point called by `model.ts` when a universal proof step (`keeps === []`)
 * involves an inductive schema (`Tree`, `PosList`, unbounded `arrayOf`) or a
 * recursive lambda on a lower-bounded integer.
 */
export const proveByInduction = (
  step: Solved,
  evaluate: (part: unknown) => Effect.Effect<unknown, Error>
): Effect.Effect<InductionResult, never> =>
  Effect.gen(function* () {
    const baseContext: Context = {
      definitions: new Map(),
      evaluate,
      floors: new Map(),
      sorts: new Map<string, Sort>(),
      symbols: new Map(),
    };
    const typing = (literal: unknown) =>
      isForm(literal, "schema/fits?") &&
      step.symbols.includes((literal.parts[0] as LogicVariable).name);

    const typedSchemas: { readonly name: string; readonly schema: unknown }[] =
      [];
    for (const literal of step.parts) {
      if (!typing(literal)) {
        continue;
      }
      const form = literal as LogicForm;
      const schemaRes = yield* Effect.result(evaluate(form.parts[1]));
      if (Result.isFailure(schemaRes)) {
        return { reason: errorText(schemaRes.failure), status: "refused" };
      }
      typedSchemas.push({
        name: (form.parts[0] as LogicVariable).name,
        schema: schemaRes.success,
      });
    }

    const goals = (step.parts as readonly Literal[]).filter(
      (literal) =>
        !(typing(literal) || step.defines.some(([, , by]) => by === literal))
    );

    const inductiveVar = typedSchemas.find(({ schema }) =>
      isInductiveSchema(schema)
    );
    if (inductiveVar !== undefined) {
      const otherSymbols = yield* shapeOtherVars(
        typedSchemas,
        inductiveVar.name,
        baseContext
      );
      if (typeof otherSymbols === "string") {
        return { reason: otherSymbols, status: "refused" };
      }
      return yield* proveStructural(
        {
          baseContext,
          defines: step.defines,
          goals,
          otherSymbols,
          schema: inductiveVar.schema,
          varName: inductiveVar.name,
        },
        !isRecursiveNamedSchema(inductiveVar.schema)
      );
    }

    const numeric = yield* tryNumericCandidates(
      typedSchemas,
      goals,
      step.defines,
      baseContext
    );
    return (
      numeric ?? {
        reason: "no inductive schema or lower-bounded integer variable found",
        status: "refused",
      }
    );
  });
