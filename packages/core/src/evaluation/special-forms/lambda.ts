/**
 * Lion `lambda` closure compiler, arity/schema contract binding, and `array/make` built-in.
 */

import { Effect, Option } from "effect";
import {
  atLeast,
  counted,
  leaving,
  type UnboundNameError,
  wrongCount,
} from "@/errors/evaluation";
import { nameOrString, readsAsName } from "@/evaluation/base-forms/primitive";
import {
  andThen,
  dispatchApplyIn as applyIn,
  type Compiled,
  compile,
  DEEPEST,
  Pending,
  runAll,
  toEffect,
} from "@/evaluation/compiled";
import { shouldElideSite } from "@/evaluation/contract-elision-kernel";
import {
  asWritten,
  type Environment,
  lookup,
  makingScope,
  predeclare,
  type Scope,
  scopeWith,
  UNBOUND,
} from "@/evaluation/environment";
import { bodyNames } from "@/evaluation/hoisting";
import type { ExecutionMeter } from "@/evaluation/sandbox";
import {
  addMapSet,
  buildOf,
  DeferredCall,
  getOrSet,
  isLogicVariableName,
  isNamespacedName,
  isObjectOrFn,
  isPlainObject,
  type LambdaInfo,
  LogicValue,
  LogicVariable,
  lambdaInfo,
  listMaker,
  nameFunctions,
  nameOf,
  readsOnlyArguments,
  recordMaker,
  registerLambda,
  sameValue,
  valueChildren,
} from "@/logic/terms";
import {
  isSpecialFormName,
  type LambdaFormSchema,
  parameterNames,
  parameterSchemas,
} from "@/schemas/evaluation";
import type { LionExpressionType } from "@/schemas/lion-expression";
import { LionEnvironmentService } from "@/services/evaluation";

interface Lambda {
  readonly body: LionExpressionType;
  compiled: Compiled | undefined;
  /** Its contracts: the parameters as written, and each one's schema. */
  readonly contract: Contract | undefined;
  /** The names its body defines, which a call declares from its start. */
  readonly defined: readonly string[];
  readonly environment: Environment | undefined;
  /** The name the `define` that bound it gave it, for its failures. */
  name: string | undefined;
  readonly parameters: readonly string[];
  /** AST-site-keyed proven contract check sites elided at runtime. */
  provenSites?: Set<string>;
  /** Whether its one parameter is bound to the list of every argument. */
  readonly rest: boolean;
  /** The scope its form is written in, which settles what its strings mean. */
  readonly scope: Scope | undefined;
}

interface Contract {
  readonly checks: readonly unknown[];
  readonly dependentChecks?: readonly (Compiled | undefined)[];
  readonly dependentReturn?: Compiled;
  readonly returns?: unknown;
  readonly returnWritten?: LionExpressionType;
  readonly written?: readonly unknown[];
}

interface FreeEntry {
  readonly isQuoted: boolean;
  readonly name: string;
  readonly value: unknown;
}

interface CycleState {
  readonly allocateOuter: (preferred: string, closedValue: unknown) => string;
  readonly allRefNames: ReadonlySet<string>;
  readonly binder: ReadonlyMap<unknown, string>;
  readonly closed: Map<unknown, unknown>;
  readonly compoundDefines: LionExpressionType[];
  readonly compoundNames: Set<string>;
  readonly inCycle: ReadonlySet<unknown>;
  readonly outerNames: string[];
  readonly usedBinders: ReadonlySet<string>;
}

type References = Map<string, boolean>;

const REFERENCES = new WeakMap<object, References>();

const referencesAny = (form: unknown, names: readonly string[]): boolean => {
  if (names.length === 0) {
    return false;
  }
  const refs = references(form);
  return names.some((name) => refs.has(name));
};

const collectLambda = (
  parameters: unknown,
  body: unknown,
  returnSchema: unknown,
  into: References
) => {
  if (typeof parameters !== "string" && !Array.isArray(parameters)) {
    return;
  }
  const names = parameterNames(parameters);
  const schemas = parameterSchemas(parameters);
  for (const [at, schema] of schemas.entries()) {
    if (schema !== undefined) {
      const earlier = names.slice(0, at);
      for (const [name, isQuoted] of references(schema)) {
        if (!earlier.includes(name)) {
          collect(name, isQuoted, into);
        }
      }
    }
  }
  if (returnSchema !== undefined) {
    for (const [name, isQuoted] of references(returnSchema)) {
      if (!names.includes(name)) {
        collect(name, isQuoted, into);
      }
    }
  }
  for (const [name, isQuoted] of references(body)) {
    if (!names.includes(name)) {
      collect(name, isQuoted, into);
    }
  }
};

const collect = (form: unknown, quoted: boolean, into: References) => {
  if (typeof form === "string") {
    into.set(form, quoted && (into.get(form) ?? true));
  }
  if (typeof form !== "object" || form === null) {
    return;
  }
  const [head, parameters, body, returnSchema] = Array.isArray(form)
    ? form
    : [];
  if (
    !quoted &&
    head === "lambda" &&
    (Array.isArray(parameters) || typeof parameters === "string")
  ) {
    collectLambda(parameters, body, returnSchema, into);
    return;
  }
  for (const item of Object.values(form)) {
    collect(item, quoted || head === "quote", into);
  }
};

const references = (form: unknown): References => {
  if (typeof form !== "object" || form === null) {
    const found: References = new Map();
    collect(form, false, found);
    return found;
  }
  return getOrSet(REFERENCES, form, () => {
    const found: References = new Map();
    collect(form, false, found);
    return found;
  });
};

/** Sets the function a contract checks an argument with. */
export const checkContractsWith = (assert: unknown) => {
  assertFit = assert;
};

const partialParamEnv = (
  lambda: Lambda,
  values: readonly unknown[],
  count: number
): Environment => {
  const bindings = new Map<string, unknown>();
  for (const [at, parameter] of lambda.parameters.entries()) {
    if (at < count) {
      bindings.set(parameter, values[at]);
    }
  }
  return {
    bindings,
    body: true,
    made: makingScope(),
    parent: lambda.environment,
  };
};

const checkParamSlot = (
  lambda: Lambda,
  contract: Contract,
  values: readonly unknown[],
  at: number,
  now: number
): unknown => {
  const dep = (contract.dependentChecks ?? [])[at];
  if (dep !== undefined) {
    const env = partialParamEnv(lambda, values, at);
    return andThen(dep(env, now), now, (schema, later) =>
      applyIn(
        assertFit,
        [values[at], schema],
        "schema/assert",
        lambda.environment,
        later
      )
    );
  }
  const schema = contract.checks[at];
  if (schema === undefined) {
    return values[at];
  }
  return applyIn(
    assertFit,
    [values[at], schema],
    "schema/assert",
    lambda.environment,
    now
  );
};

/** The arguments of a call, each that a contract covers checked as `schema/assert` checks it, where the call is made: a misfit fails before the body runs, so the failure leaves the caller first. A check of a value that waits for a logic variable waits too, as any call does. */
const checked = (
  lambda: Lambda,
  contract: Contract,
  args: readonly unknown[],
  depth: number
): unknown => {
  const values = [...args];
  const from = (start: number, now: number): unknown => {
    let at: number = start;
    while (at < values.length) {
      const result = checkParamSlot(lambda, contract, values, at, now);
      if (result instanceof Pending) {
        return andThen(result, now, (value, later) => {
          values[at] = value;
          return from(at + 1, later);
        });
      }
      values[at] = result;
      at += 1;
    }
    return values;
  };
  return from(0, depth);
};

/** The compiled form of a Lion function, when a value is one. */
export const lambdaOf = (value: unknown): Lambda | undefined =>
  typeof value === "function" ? LAMBDAS.get(value) : undefined;

/** Names a Lion function that has no name yet, as the `define` that binds it does, so a failure that leaves its body says it did. */
export const nameLambda = (value: unknown, name: string) => {
  const lambda = lambdaOf(value);
  if (lambda !== undefined && lambda.name === undefined) {
    lambda.name = name;
  }
};

/** The failure of a call that gives a Lion function a number of arguments other than its parameters, as a library function's says: by the name a `define` gave it, or else as it is written. */
const refused = (lambda: Lambda, got: number) => {
  const count = lambda.parameters.length;
  return wrongCount(
    JSON.stringify(
      lambda.name ?? [
        "lambda",
        lambda.contract?.written ?? lambda.parameters,
        lambda.body,
        ...(lambda.contract?.returnWritten === undefined
          ? []
          : [lambda.contract.returnWritten]),
      ]
    ),
    [count, count],
    got
  );
};

/** Calls a Lion function from compiled code that is `depth` calls deep. Its body runs right away, in a scope of its parameters inside the scope it closes over, when the call gives it one argument for each parameter, as every function takes as many as it says. A call too deep for the stack starts again at the bottom of it. */
export const enter = (
  lambda: Lambda,
  args: readonly unknown[],
  depth: number,
  meter?: ExecutionMeter
): unknown => {
  const activeMeter = meter ?? lambda.environment?.meter;
  if (depth >= DEEPEST) {
    return new Called(
      Effect.suspend(() => toEffect(enter(lambda, args, 0, activeMeter)))
    );
  }
  const { contract, parameters, rest } = lambda;
  if (!rest && args.length !== parameters.length) {
    return new Pending(Effect.fail(refused(lambda, args.length)));
  }
  if (
    contract !== undefined &&
    (contract.checks.some((c) => c !== undefined) ||
      (contract.dependentChecks !== undefined &&
        contract.dependentChecks.some((c) => c !== undefined)))
  ) {
    return andThen(
      checked(lambda, contract, args, depth),
      depth,
      (values, now) =>
        run(lambda, values as readonly unknown[], now, activeMeter)
    );
  }
  return run(lambda, args, depth, activeMeter);
};

const blameLambda = (lambda: Lambda, pending: Pending): Called =>
  new Called(
    lambda.name === undefined
      ? pending.effect
      : Effect.mapError(pending.effect, (error) =>
          leaving(error, lambda.name as string)
        )
  );

/** Checks a lambda's return value against its return contract, blaming the function. */
const checkReturn = (
  lambda: Lambda,
  result: unknown,
  returnSchema: unknown,
  depth: number
): unknown => {
  const checkedResult = andThen(result, depth, (value, now) =>
    applyIn(
      assertFit,
      [value, returnSchema],
      "schema/assert",
      lambda.environment,
      now
    )
  );
  return checkedResult instanceof Pending
    ? blameLambda(lambda, checkedResult)
    : checkedResult;
};

/** Runs a Lion function's body on arguments it takes. A lambda with one name for its parameters runs it on the list of them, once that list is made. */
const run = (
  lambda: Lambda,
  args: readonly unknown[],
  depth: number,
  meter?: ExecutionMeter
): unknown =>
  lambda.rest
    ? andThen(argumentList(args), depth, (list, now) =>
        runBody(lambda, [list], now, meter)
      )
    : runBody(lambda, args, depth, meter);

const checkDependentReturn = (
  lambda: Lambda,
  result: unknown,
  depReturn: Compiled,
  scope: Environment,
  depth: number
): unknown => {
  const checkedResult = andThen(result, depth, (value, now) =>
    andThen(depReturn(scope, now), now, (retSchema, later) =>
      applyIn(assertFit, [value, retSchema], "schema/assert", scope, later)
    )
  );
  return checkedResult instanceof Pending
    ? blameLambda(lambda, checkedResult)
    : checkedResult;
};

/** Runs a Lion function's body with its parameters bound to the values given. */
const runBody = (
  lambda: Lambda,
  args: readonly unknown[],
  depth: number,
  meter?: ExecutionMeter
): unknown => {
  const { parameters } = lambda;
  const bindings = new Map<string, unknown>();
  for (const [at, parameter] of parameters.entries()) {
    bindings.set(parameter, args[at]);
  }
  predeclare(bindings, lambda.defined);
  const activeHoles = lambda.environment?.holes;
  const scope: Environment = {
    bindings,
    body: true,
    made: makingScope(),
    ...(activeHoles === undefined ? {} : { holes: activeHoles }),
    ...(meter === undefined ? {} : { meter }),
    parent: lambda.environment,
  };
  lambda.compiled ??= compile(lambda.body, asWritten(scope));
  const result = lambda.compiled(scope, depth + 1);
  const returnSchema = lambda.contract?.returns;
  if (
    returnSchema !== undefined &&
    !shouldElideSite(
      lambda.provenSites !== undefined && lambda.provenSites.has("return"),
      true
    )
  ) {
    return checkReturn(lambda, result, returnSchema, depth);
  }
  const depReturn = lambda.contract?.dependentReturn;
  if (depReturn !== undefined) {
    return checkDependentReturn(lambda, result, depReturn, scope, depth);
  }
  return result instanceof Pending && !(result instanceof Called)
    ? blameLambda(lambda, result)
    : result;
};

/** A Lion function over `body`. Without an environment it closes over nothing: its body sees only its parameters. Host code that calls it gets an Effect, which runs the body when it runs. `scope` is the scope the lambda form is written in, which the environment declares unless code `eval` ran has bound more since. With `rest`, its one parameter is bound to the list of every argument, so it takes any number of them. */
export const makeLambda = (
  parameters: readonly string[],
  body: LionExpressionType,
  environment?: Environment,
  compiled?: Compiled,
  scope: Scope | undefined = environment,
  contract?: Contract,
  rest = false,
  scoped = false
) => {
  const defined = bodyNames(parameters, body, scope).filter(
    (name) => !parameters.includes(name)
  );
  const lambda: Lambda = {
    body,
    compiled,
    defined,
    contract,
    environment,
    name: undefined,
    parameters,
    rest,
    scope,
  };
  const fn = registerLambda(
    (...args: unknown[]) =>
      Effect.flatMap(Effect.serviceOption(LionEnvironmentService), (caller) => {
        const activeMeter =
          Option.getOrUndefined(caller)?.meter ?? lambda.environment?.meter;
        const exceeded = activeMeter?.tick();
        if (exceeded !== undefined) {
          return Effect.fail(exceeded);
        }
        return toEffect(enter(lambda, args, 0, activeMeter));
      }),
    {
      parameters,
      body,
      environment,
      ...(scoped ? { scoped: true as const } : {}),
      ...(rest ? { written: parameters[0] as string } : {}),
      ...(contract?.written === undefined ? {} : { written: contract.written }),
      ...(contract?.returnWritten === undefined
        ? {}
        : { returnCheck: contract.returns, returns: contract.returnWritten }),
    }
  );
  LAMBDAS.set(fn, lambda);
  return counted(fn, rest ? atLeast(0) : parameters.length);
};

const compileParamSchemas = (
  names: readonly string[],
  schemas: readonly unknown[],
  scope: Scope | undefined
): {
  readonly staticCompiled: readonly Compiled[];
  readonly dependentChecks: readonly (Compiled | undefined)[];
  readonly hasDependent: boolean;
} => {
  const staticCompiled: Compiled[] = [];
  const dependentChecks: (Compiled | undefined)[] = [];
  let hasDependent = false;
  for (const [at, schema] of schemas.entries()) {
    if (schema === undefined) {
      staticCompiled.push(() => undefined);
      dependentChecks.push(undefined);
      continue;
    }
    const earlier = names.slice(0, at);
    if (referencesAny(schema, earlier)) {
      hasDependent = true;
      staticCompiled.push(() => undefined);
      dependentChecks.push(
        compile(schema as LionExpressionType, scopeWith(earlier, scope))
      );
      continue;
    }
    staticCompiled.push(compile(schema as LionExpressionType, scope));
    dependentChecks.push(undefined);
  }
  return { dependentChecks, hasDependent, staticCompiled };
};

/** Makes a lambda that closes over the scope it is made in. Its body is compiled in a scope of its own, which declares its parameters and the names its body defines, inside the scope the form is written in. */
export const compileLambda = (
  [_, parameters, body, returnSchema]: typeof LambdaFormSchema.Type,
  scope: Scope | undefined
): Compiled => {
  const isRest = typeof parameters === "string";
  const names = parameterNames(parameters);
  const compiled = compile(
    body,
    scopeWith(bodyNames(names, body, scope), scope)
  );
  const schemas = isRest ? [] : parameterSchemas(parameters);
  const hasParamChecks = schemas.some((schema) => schema !== undefined);
  const returnIsDep =
    returnSchema !== undefined && referencesAny(returnSchema, names);
  const compiledReturn =
    returnSchema === undefined || returnIsDep
      ? undefined
      : compile(returnSchema, scope);
  const dependentReturn = returnIsDep
    ? compile(returnSchema as LionExpressionType, scopeWith(names, scope))
    : undefined;
  if (!(hasParamChecks || returnSchema !== undefined)) {
    return (environment) =>
      makeLambda(names, body, environment, compiled, scope, undefined, isRest);
  }
  const paramInfo = compileParamSchemas(names, schemas, scope);
  const made: Compiled[] = [
    ...(hasParamChecks ? paramInfo.staticCompiled : []),
    ...(compiledReturn === undefined ? [] : [compiledReturn]),
  ];
  return (environment, depth) =>
    andThen(runAll(made, environment, depth), depth, (evaluated) => {
      const all = evaluated as readonly unknown[];
      const checks = hasParamChecks ? all.slice(0, schemas.length) : [];
      const returns = compiledReturn === undefined ? undefined : all.at(-1);
      return makeLambda(
        names,
        body,
        environment,
        compiled,
        scope,
        {
          checks,
          ...(paramInfo.hasDependent
            ? { dependentChecks: paramInfo.dependentChecks }
            : {}),
          ...(dependentReturn === undefined ? {} : { dependentReturn }),
          ...(hasParamChecks
            ? { written: parameters as readonly unknown[] }
            : {}),
          ...(returnSchema === undefined
            ? {}
            : { returns, returnWritten: returnSchema }),
        },
        isRest
      );
    });
};

/** The list of a call's arguments, which a lambda with one name for its parameters is given: what `array/make` gives with them, as a list written with the arguments would be. A goal among them is asked, and when one waits for a logic variable, the list is the call of `array/make` that makes it once the variable is bound. */
export const argumentList = (args: readonly unknown[]): unknown =>
  applyIn(makeList, args, "array/make", undefined, undefined);

/** Direct sub-values of a compound holder that may carry a lambda. */
const holderParts = (value: unknown): readonly unknown[] | undefined =>
  buildOf(value)?.args ?? valueChildren(value);

const closeHolder = (value: unknown, closed: Map<unknown, unknown>) => {
  const parts = holderParts(value);
  if (parts === undefined) {
    return Effect.succeed(value);
  }
  const built = buildOf(value);
  return Effect.map(
    Effect.forEach(parts, (part) => close(part, closed)),
    (copies): unknown => {
      const waits = built?.args?.some((part) => part instanceof LogicValue);
      if (!waits && copies.every((copy, at) => copy === parts[at])) {
        return value;
      }
      if (built !== undefined) {
        return new DeferredCall(built.by, undefined, copies);
      }
      return Array.isArray(value)
        ? new DeferredCall(makeList, "array/make", copies)
        : new DeferredCall(
            recordMaker(Object.keys(value as Record<string, unknown>)),
            undefined,
            copies
          );
    }
  );
};

const lambdaFormOf = (info: LambdaInfo): LionExpressionType =>
  [
    "lambda",
    info.written ?? info.parameters,
    info.body,
    ...(info.returns === undefined ? [] : [info.returns]),
  ] as LionExpressionType;

/** Collects lambdas with live scopes reachable from `value` without entering them. */
const directLambdas = (
  value: unknown,
  into: Set<unknown>,
  seen: Set<unknown>
) => {
  const info = lambdaInfo(value);
  if (info !== undefined) {
    if (info.environment !== undefined) {
      into.add(value);
    }
    return;
  }
  if (!isObjectOrFn(value) || seen.has(value)) {
    return;
  }
  seen.add(value);
  for (const part of holderParts(value) ?? []) {
    directLambdas(part, into, seen);
  }
};

/** Whether `value` contains any member of `targets` through lists, records, or built functions. */
const containsAny = (
  value: unknown,
  targets: ReadonlySet<unknown>,
  seen: Set<unknown>
): boolean => {
  if (targets.has(value)) {
    return true;
  }
  if (!isObjectOrFn(value) || seen.has(value)) {
    return false;
  }
  seen.add(value);
  return (holderParts(value) ?? []).some((part) =>
    containsAny(part, targets, seen)
  );
};

const freeEntries = (fn: unknown): readonly FreeEntry[] => {
  const info = lambdaInfo(fn) as LambdaInfo;
  const env = info.environment as Environment;
  const scope = lambdaOf(fn)?.scope ?? env;
  return [...references(lambdaFormOf(info))].map(([name, isQuoted]) => ({
    isQuoted,
    name,
    value: valueIn(env, scope, name),
  }));
};

const buildLambdaGraph = (root: unknown) => {
  const edges = new Map<unknown, Set<unknown>>();
  const rev = new Map<unknown, Set<unknown>>();
  const queue: unknown[] = [root];
  for (const node of queue) {
    if (edges.has(node)) {
      continue;
    }
    const next = new Set<unknown>();
    const seen = new Set<unknown>();
    for (const { value } of freeEntries(node)) {
      if (value !== UNBOUND) {
        directLambdas(value, next, seen);
      }
    }
    edges.set(node, next);
    for (const target of next) {
      addMapSet(rev, target, node);
      if (!edges.has(target)) {
        queue.push(target);
      }
    }
  }
  return { edges, rev };
};

const reverseReachable = (
  root: unknown,
  rev: ReadonlyMap<unknown, ReadonlySet<unknown>>
) => {
  const canReach = new Set<unknown>();
  const backQueue = [...(rev.get(root) ?? [])];
  for (const node of backQueue) {
    if (canReach.has(node)) {
      continue;
    }
    canReach.add(node);
    for (const prev of rev.get(node) ?? []) {
      if (!canReach.has(prev)) {
        backQueue.push(prev);
      }
    }
  }
  return canReach;
};

/** The strongly connected cycle of lambdas containing `root` (starting with `root`), or undefined when `root` cannot reach itself. */
const cycleOf = (root: unknown): readonly unknown[] | undefined => {
  const { edges, rev } = buildLambdaGraph(root);
  const canReach = reverseReachable(root, rev);
  return canReach.has(root)
    ? [...edges.keys()].filter((node) => canReach.has(node))
    : undefined;
};

const isSafeParamName = (name: string): boolean =>
  name.length > 0 &&
  name !== "__proto__" &&
  !isSpecialFormName(name) &&
  name !== "else";

const freshName = (prefix: string, forbidden: ReadonlySet<string>): string => {
  let index = 0;
  while (forbidden.has(`${prefix}#${index}`)) {
    index += 1;
  }
  return `${prefix}#${index}`;
};

const canReuseName = (
  preferred: string | undefined,
  used: ReadonlySet<string>
): preferred is string =>
  preferred !== undefined &&
  isSafeParamName(preferred) &&
  !isLogicVariableName(preferred) &&
  !preferred.includes("/") &&
  !used.has(preferred);

const pickOwnerName = (
  member: unknown,
  used: ReadonlySet<string>,
  ambiguous: ReadonlySet<string>,
  owner: ReadonlyMap<string, unknown>
): string | undefined => {
  for (const [name, target] of owner) {
    if (target === member && canReuseName(name, used) && !ambiguous.has(name)) {
      return name;
    }
  }
  return undefined;
};

/** Chooses unique lexical `define` names for every lambda in a cycle. */
const pickBinders = (
  cycle: readonly unknown[],
  inCycle: ReadonlySet<unknown>,
  byMember: ReadonlyMap<unknown, readonly FreeEntry[]>
) => {
  const allRefNames = new Set<string>();
  const ambiguous = new Set<string>();
  const owner = new Map<string, unknown>();
  for (const entries of byMember.values()) {
    for (const { name, value } of entries) {
      allRefNames.add(name);
      const isMember = value !== UNBOUND && inCycle.has(value);
      if (!isMember || (owner.has(name) && owner.get(name) !== value)) {
        ambiguous.add(name);
      } else {
        owner.set(name, value);
      }
    }
  }
  const usedBinders = new Set<string>();
  const binder = new Map<unknown, string>();
  for (const member of cycle) {
    const chosen =
      pickOwnerName(member, usedBinders, ambiguous, owner) ??
      freshName("rec", new Set([...usedBinders, ...allRefNames]));
    binder.set(member, chosen);
    usedBinders.add(chosen);
  }
  return { allRefNames, binder, usedBinders };
};

/** Rebuilds a compound value that contains a cycle member as a Lion expression. */
const reifyCyclic = (
  value: unknown,
  state: CycleState
): Effect.Effect<LionExpressionType, UnboundNameError> =>
  Effect.gen(function* () {
    if (state.inCycle.has(value)) {
      return state.binder.get(value) as string;
    }
    if (!containsAny(value, state.inCycle, new Set())) {
      const closedVal = yield* close(value, state.closed);
      const pref =
        (typeof value === "function" ? nameOf(value) : undefined) ?? "val";
      return state.allocateOuter(pref, closedVal);
    }
    const built = buildOf(value);
    if (built !== undefined) {
      const byParam = state.allocateOuter(nameOf(built.by) ?? "fn", built.by);
      const args = yield* Effect.forEach(built.args, (arg) =>
        reifyCyclic(arg, state)
      );
      return [byParam, ...args] as LionExpressionType;
    }
    if (Array.isArray(value)) {
      const listParam = state.allocateOuter("array/make", makeList);
      const items = yield* Effect.forEach(value, (item) =>
        reifyCyclic(item, state)
      );
      return [listParam, ...items] as LionExpressionType;
    }
    if (isPlainObject(value)) {
      const entries = yield* Effect.forEach(
        Object.entries(value),
        ([key, item]) =>
          Effect.map(reifyCyclic(item, state), (expr) => [key, expr] as const)
      );
      return Object.fromEntries(entries) as LionExpressionType;
    }
    return state.allocateOuter("val", yield* close(value, state.closed));
  });

const wrapRenames = (
  renames: readonly (readonly [string, string])[],
  body: LionExpressionType
): LionExpressionType =>
  renames.length === 0
    ? body
    : ([
        ["lambda", renames.map(([k]) => k), body],
        ...renames.map(([, v]) => v),
      ] as LionExpressionType);

const recordRename = (
  renames: [string, string][],
  name: string,
  target: string
) => {
  if (target !== name) {
    renames.push([name, target]);
  }
};

const bindCompoundEntry = (
  name: string,
  value: unknown,
  state: CycleState,
  innerRenames: [string, string][]
): Effect.Effect<void, UnboundNameError> =>
  Effect.map(reifyCyclic(value, state), (expr) => {
    const taken = new Set([
      ...state.usedBinders,
      ...state.outerNames,
      ...state.compoundNames,
    ]);
    const valName = canReuseName(name, taken)
      ? name
      : freshName("val", new Set([...taken, ...state.allRefNames]));
    state.compoundNames.add(valName);
    state.compoundDefines.push(["define", valName, expr]);
    recordRename(innerRenames, name, valName);
  });

const bindFreeEntry = (
  entry: FreeEntry,
  info: LambdaInfo,
  state: CycleState,
  outerRenames: [string, string][],
  innerRenames: [string, string][]
): Effect.Effect<void, UnboundNameError> => {
  const { name, isQuoted, value } = entry;
  if (value === UNBOUND) {
    if (!isQuoted && isLogicVariableName(name)) {
      const param = state.allocateOuter(name, new LogicVariable(name.slice(1)));
      recordRename(outerRenames, name, param);
      return Effect.void;
    }
    return !isQuoted && isNamespacedName(name)
      ? Effect.asVoid(nameOrString(info.environment as Environment, name))
      : Effect.void;
  }
  if (state.inCycle.has(value)) {
    recordRename(innerRenames, name, state.binder.get(value) as string);
    return Effect.void;
  }
  if (containsAny(value, state.inCycle, new Set())) {
    return bindCompoundEntry(name, value, state, innerRenames);
  }
  return Effect.map(close(value, state.closed), (closedVal) => {
    recordRename(outerRenames, name, state.allocateOuter(name, closedVal));
  });
};

/** Builds the `["define", name, lambda]` form for one lambda in a cycle. */
const defineMember = (
  member: unknown,
  entries: readonly FreeEntry[],
  state: CycleState
): Effect.Effect<LionExpressionType, UnboundNameError> =>
  Effect.gen(function* () {
    const info = lambdaInfo(member) as LambdaInfo;
    const outerRenames: [string, string][] = [];
    const innerRenames: [string, string][] = [];
    for (const entry of entries) {
      yield* bindFreeEntry(entry, info, state, outerRenames, innerRenames);
    }
    const bodyExpr = wrapRenames(innerRenames, info.body as LionExpressionType);
    const lambdaExpr = [
      "lambda",
      info.written ?? info.parameters,
      bodyExpr,
    ] as LionExpressionType;
    return [
      "define",
      state.binder.get(member) as string,
      wrapRenames(outerRenames, lambdaExpr),
    ] as LionExpressionType;
  });

/** Closes a recursive or mutually recursive cycle of lambdas into one self-contained waiting block: `[["lambda", outerNames, ["begin", ["define", f, ...], ..., f]], ...outerValues]`. Each lambda's `define` is lexically scoped inside the block, so snapshots, rule keys, and retraction all work. */
const closeCycle = (
  cycle: readonly unknown[],
  closed: Map<unknown, unknown>
): Effect.Effect<unknown, UnboundNameError> =>
  Effect.gen(function* () {
    const inCycle = new Set(cycle);
    const byMember = new Map(
      cycle.map((member) => [member, freeEntries(member)])
    );
    const { allRefNames, binder, usedBinders } = pickBinders(
      cycle,
      inCycle,
      byMember
    );
    const outerNames: string[] = [];
    const outerValues: unknown[] = [];
    const allocateOuter = (preferred: string, closedValue: unknown): string => {
      const at = outerNames.indexOf(preferred);
      if (at >= 0 && sameValue(outerValues[at], closedValue)) {
        return preferred;
      }
      if (at < 0 && isSafeParamName(preferred) && !usedBinders.has(preferred)) {
        outerNames.push(preferred);
        outerValues.push(closedValue);
        return preferred;
      }
      const chosen = freshName(
        "env",
        new Set([...usedBinders, ...allRefNames, ...outerNames])
      );
      outerNames.push(chosen);
      outerValues.push(closedValue);
      return chosen;
    };
    const state: CycleState = {
      allRefNames,
      allocateOuter,
      binder,
      closed,
      compoundDefines: [],
      compoundNames: new Set(),
      inCycle,
      outerNames,
      usedBinders,
    };
    const memberDefines = yield* Effect.forEach(cycle, (member) =>
      defineMember(member, byMember.get(member) ?? [], state)
    );
    const block = [
      "begin",
      ...memberDefines,
      ...state.compoundDefines,
      binder.get(cycle[0]) as string,
    ] as LionExpressionType;
    const result = new DeferredCall(
      makeLambda(
        outerNames,
        block,
        undefined,
        undefined,
        undefined,
        undefined,
        false,
        true
      ),
      "lambda",
      outerValues
    );
    closed.set(cycle[0], result);
    return result;
  });

/** A lambda that closes over a scope becomes a waiting copy of itself, closed over the values its names have now, and so does a lambda inside a value that holds it. Recursive and mutually recursive lambdas close together as a self-contained lexically scoped `begin` block. */
const close = (
  value: unknown,
  closed: Map<unknown, unknown>
): Effect.Effect<unknown, UnboundNameError> => {
  if (closed.has(value)) {
    return Effect.succeed(closed.get(value));
  }
  const info = lambdaInfo(value);
  if (info === undefined) {
    return closeHolder(value, closed);
  }
  if (info.environment === undefined) {
    return Effect.succeed(value);
  }
  const cycle = cycleOf(value);
  if (cycle !== undefined) {
    return closeCycle(cycle, closed);
  }
  closed.set(value, value);
  const lambda = lambdaOf(value);
  return suspendIn(
    lambdaFormOf(info),
    info.environment,
    closed,
    (environment) =>
      makeLambda(
        info.parameters,
        info.body as LionExpressionType,
        environment,
        lambda?.compiled,
        environment,
        lambda?.contract,
        typeof info.written === "string"
      ),
    lambda?.scope
  ).pipe(Effect.tap((copy) => Effect.sync(() => closed.set(value, copy))));
};

/** The value of a name a form reads where it is written, as its compiled code reads it: a `?name`'s value wherever the form is written, as when a form that waited runs with the variable bound and waits again, and any other name's value when the scope the form is written in declares it. */
const valueIn = (
  environment: Environment,
  scope: Scope | undefined,
  name: string
) =>
  scope === undefined || readsAsName(scope, name)
    ? lookup(environment, name)
    : UNBOUND;

const suspendIn = (
  form: LionExpressionType,
  environment: Environment,
  closed: Map<unknown, unknown>,
  compiled?: Compiled,
  scope: Scope | undefined = environment
) =>
  Effect.gen(function* () {
    const names: string[] = [];
    const values: unknown[] = [];
    for (const [name, quoted] of references(form)) {
      const binding = valueIn(environment, scope, name);
      if (binding !== UNBOUND) {
        names.push(name);
        values.push(yield* close(binding, closed));
      } else if (!quoted && isLogicVariableName(name)) {
        names.push(name);
        values.push(new LogicVariable(name.slice(1)));
      } else if (!quoted && isNamespacedName(name)) {
        yield* nameOrString(environment, name);
      }
    }
    return new DeferredCall(
      makeLambda(names, form, undefined, compiled),
      "lambda",
      values
    );
  });

/** The strings a form uses as data: those it mentions outside `quote` that nothing is bound to, and that are not logic variables or the names of special forms. */
export const dataStrings = (
  form: LionExpressionType,
  environment: Environment,
  scope: Scope | undefined = environment
) => {
  const strings: string[] = [];
  for (const [name, quoted] of references(form)) {
    const isName =
      quoted || isLogicVariableName(name) || isSpecialFormName(name);
    if (!isName && valueIn(environment, scope, name) === UNBOUND) {
      strings.push(name);
    }
  }
  return strings;
};

/** Makes a form wait for the logic variables it mentions. The result is a call to a lambda that holds the form and takes the value of every name the form mentions that `scope`, the scope it is written in, declares, so the form runs later as it would run now, once the engine has bound those variables. `compiled` is the form compiled, when the caller has it. */
export const suspend = (
  form: LionExpressionType,
  environment: Environment,
  compiled?: Compiled,
  scope: Scope | undefined = environment
) => suspendIn(form, environment, new Map(), compiled, scope);

/** The arguments of a call that waits: lambdas among them become copies. */
export const suspendArguments = (args: readonly unknown[]) => {
  const closed = new Map<unknown, unknown>();
  return Effect.forEach(args, (arg) => close(arg, closed));
};

/** Records an AST-site-keyed proven contract site on a Lion lambda so that specific proven runtime check site is elided. */
export const markProvenSite = (value: unknown, site: string): boolean => {
  if (typeof value !== "function") {
    return false;
  }
  const lambda = LAMBDAS.get(value as object);
  if (lambda === undefined) {
    return false;
  }
  if (lambda.provenSites === undefined) {
    lambda.provenSites = new Set();
  }
  lambda.provenSites.add(site);
  return true;
};

/** What a call gave that needs Effect. A body that gives it back as it is made the call in tail position, so its own frame is gone, as in Scheme: it adds nothing to the call, not even its name to a failure. */
class Called extends Pending {}

const LAMBDAS = new WeakMap<object, Lambda>();

/** How a contract checks an argument: `schema/assert`, which its module gives. */
let assertFit: unknown;

/** Makes a list of its arguments, as `array/make` does. */
const makeList = listMaker((...items: unknown[]) => items);

nameFunctions({ "array/make": makeList });

readsOnlyArguments({ makeList });
