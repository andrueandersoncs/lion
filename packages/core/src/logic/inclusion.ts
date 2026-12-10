/**
 * Decides exact schema inclusion (`schema/includes?`) by candidate listing or symbolic solving with strong-induction hypotheses.
 */

import { Effect } from "effect";
import { asLogicFailure, LogicError } from "@/errors/evaluation";
import {
  fits,
  includesCycleMsg,
  includesStepLimitMsg,
  includesUndecidedMsg,
  isDependentReturnLambda,
} from "@/logic/fit";
import { candidatesOf, unlisted } from "@/logic/listing";
import { type Sort, satisfiable, sortsFor as sortsOf } from "@/logic/solver";
import {
  type Context,
  EMPTY_SCHEMA,
  fitsOf,
  noEvalContext,
  shapeFor,
  withDefinitions,
} from "@/logic/symbolic";
import {
  ANY_REST_SCHEMA,
  type Cases,
  product,
  type Sym,
  and as symAnd,
  not as symNot,
  throughNames,
} from "@/logic/symbols";
import {
  buildOf,
  getOrSet,
  isPlainObject,
  type LambdaInfo,
  lambdaInfo,
  logicKey,
  nameOf,
  schemaOf,
  show,
  valueKey,
} from "@/logic/terms";

const MAX_INDUCTIVE_PAIRS: number = 32;

const MAX_SPLIT: number = 8;

const NO_SPLIT = { hasUnion: false, max: -1 };

/** Combines open-list prefix length and optional rest split into total split metadata. */
const combineOpenSplit = (
  prefixLen: number,
  restMax: number,
  restHasUnion: boolean
): { readonly hasUnion: boolean; readonly max: number } => ({
  hasUnion: restHasUnion,
  max: prefixLen >= 0 && restMax >= 0 ? prefixLen + restMax : prefixLen,
});

/** Whether a value fits a schema, as schema/fits? says. */
const fitting = (
  schema: unknown,
  value: unknown
): Effect.Effect<boolean, Error> =>
  Effect.map(
    fits(schema, value) as unknown as Effect.Effect<unknown, Error>,
    (fit) => fit === true
  );

const assignId = (ids: Map<unknown, number>, key: unknown): number =>
  getOrSet(ids, key, () => ids.size);

/** Environment-aware structural key for a lambda schema so identical lambdas in the same closure scope match while distinct closures stay separate. */
const lambdaKey = (info: LambdaInfo, ids: Map<unknown, number>): string => {
  const envId =
    info.environment === undefined ? "top" : assignId(ids, info.environment);
  const ret =
    info.returnCheck === undefined ? "" : schemaKey(info.returnCheck, ids);
  return `l:${envId}:${ret}:${valueKey([info.written ?? info.parameters, info.body])}`;
};

/** Kind-tagged structural key for a schema so named schemas, built schemas, records, arrays, closures, and quoted literals never alias. */
const schemaKey = (schema: unknown, ids: Map<unknown, number>): string => {
  const named = schemaOf(schema);
  if (named !== undefined) {
    return `n:${assignId(ids, named)}`;
  }
  if (schema === EMPTY_SCHEMA) {
    return "s:empty";
  }
  if (schema === ANY_REST_SCHEMA) {
    return "s:any";
  }
  if (Array.isArray(schema)) {
    return `a:${JSON.stringify(schema.map((item) => schemaKey(item, ids)))}`;
  }
  const built = buildOf(schema);
  if (built !== undefined) {
    return `b:${assignId(ids, built.by)}:${JSON.stringify(built.args.map((arg) => schemaKey(arg, ids)))}`;
  }
  if (isPlainObject(schema)) {
    return `r:${JSON.stringify([...Object.keys(schema)].sort().map((key) => [key, schemaKey(schema[key], ids)]))}`;
  }
  const fnInfo = lambdaInfo(schema);
  if (fnInfo !== undefined) {
    return lambdaKey(fnInfo, ids);
  }
  const text = logicKey(schema);
  return text === undefined ? `o:${assignId(ids, schema)}` : `w:${text}`;
};

const fnIncluded = (
  inner: unknown,
  outer: unknown,
  assumed: ReadonlyMap<string, number>,
  baseDepth: number,
  ids: Map<unknown, number>
): Effect.Effect<boolean, LogicError> | undefined => {
  const ib = buildOf(throughNames(inner));
  const ob = buildOf(throughNames(outer));
  if (
    ib === undefined ||
    ob === undefined ||
    nameOf(ib.by) !== "schema/fn" ||
    nameOf(ob.by) !== "schema/fn"
  ) {
    return undefined;
  }
  const ip = ib.args[0] as readonly unknown[];
  const op = ob.args[0] as readonly unknown[];
  if (ip.length !== op.length) {
    return Effect.succeed(false);
  }
  const ir = ib.args[1];
  const orRet = ob.args[1];
  if (
    isDependentReturnLambda(ir, ip.length) ||
    isDependentReturnLambda(orRet, op.length)
  ) {
    return undefined;
  }
  return Effect.gen(function* () {
    for (const [i, oParam] of op.entries()) {
      if (!(yield* includesAt(oParam, ip[i], assumed, baseDepth, ids))) {
        return false;
      }
    }
    return yield* includesAt(ir, orRet, assumed, baseDepth, ids);
  });
};

/** Whether every value `inner` allows fits `outer` under strong-induction hypotheses. */
const includesAt = (
  inner: unknown,
  outer: unknown,
  assumed: ReadonlyMap<string, number>,
  baseDepth: number,
  ids: Map<unknown, number>
): Effect.Effect<boolean, LogicError> => {
  if (inner === EMPTY_SCHEMA || outer === ANY_REST_SCHEMA || inner === outer) {
    return Effect.succeed(true);
  }
  const innerKey = schemaKey(inner, ids);
  const outerKey = schemaKey(outer, ids);
  if (innerKey === outerKey) {
    return Effect.succeed(true);
  }
  const fnCheck = fnIncluded(inner, outer, assumed, baseDepth, ids);
  if (fnCheck !== undefined) {
    return fnCheck;
  }
  const key = `${innerKey}<=${outerKey}`;
  const addedAt = assumed.get(key);
  if (addedAt !== undefined) {
    if (baseDepth > addedAt) {
      return Effect.succeed(true);
    }
    return Effect.fail(new LogicError({ message: includesCycleMsg() }));
  }
  if (assumed.size >= MAX_INDUCTIVE_PAIRS) {
    return Effect.fail(
      new LogicError({ message: includesStepLimitMsg(MAX_INDUCTIVE_PAIRS) })
    );
  }
  const nextAssumed = new Map(assumed);
  nextAssumed.set(key, baseDepth);
  return decided(inner, outer, nextAssumed, baseDepth, ids);
};

/** Whether every value `inner` allows fits `outer`. A schema includes itself, as one written the same way does, whatever it allows. */
export const includes = (
  inner: unknown,
  outer: unknown
): Effect.Effect<boolean, LogicError> =>
  includesAt(inner, outer, new Map(), 0, new Map());

const splitBuilt = (
  name: string | undefined,
  args: readonly unknown[],
  seen: Set<unknown>
): { readonly hasUnion: boolean; readonly max: number } => {
  if (name === "schema/anyOf" || name === "schema/allOf") {
    let max = -1;
    let hasUnion = name === "schema/anyOf";
    for (const part of args) {
      const sub = listSplitOf(part, seen);
      hasUnion ||= sub.hasUnion;
      max = Math.max(max, sub.max);
    }
    return { hasUnion, max };
  }
  if (name === "schema/optional") {
    return listSplitOf(args[0], seen);
  }
  if (name === "schema/arrayOf") {
    return { hasUnion: false, max: (args[1] as number | undefined) ?? -1 };
  }
  if (name === "schema/open") {
    const prefix = throughNames(args[0]);
    const rest = args.length > 1 ? listSplitOf(args[1], seen) : undefined;
    const prefixLen = Array.isArray(prefix) ? prefix.length : -1;
    return combineOpenSplit(
      prefixLen,
      rest?.max ?? -1,
      rest?.hasUnion ?? false
    );
  }
  return NO_SPLIT;
};

/** Largest fixed tuple or open-list prefix length mentioned inside an `anyOf` schema. */
const listSplitOf = (
  schema: unknown,
  seen: Set<unknown> = new Set<unknown>()
): { readonly hasUnion: boolean; readonly max: number } => {
  const shape = throughNames(schema);
  if (
    shape === null ||
    (typeof shape !== "object" && typeof shape !== "function") ||
    seen.has(shape)
  ) {
    return NO_SPLIT;
  }
  seen.add(shape);
  if (Array.isArray(shape)) {
    return { hasUnion: false, max: shape.length };
  }
  const built = buildOf(shape);
  return built === undefined
    ? NO_SPLIT
    : splitBuilt(nameOf(built.by), built.args, seen);
};

/** Splits an unbounded list case into exact lengths up to `max` plus a tail of length `> max`. */
const expandList = (
  sym: Extract<Sym, { kind: "list" }>,
  when: Cases[number]["when"],
  max: number,
  tag: string,
  context: Context
): Effect.Effect<Cases, Error> =>
  Effect.gen(function* () {
    const needed = Math.min(max, MAX_SPLIT) - sym.items.length + 1;
    if (needed <= 0) {
      return [{ sym, when }];
    }
    const extras: Cases[] = [];
    for (let at = 0; at < needed; at += 1) {
      extras.push((yield* shapeFor(`${tag}#${at}`, sym.rest, context)).cases);
    }
    const out: { sym: Sym; when: Cases[number]["when"] }[] = [];
    for (let extra = 0; extra < needed + 1; extra += 1) {
      const rest = extra === needed ? { rest: sym.rest } : {};
      for (const choice of product(extras.slice(0, extra))) {
        const both = symAnd(when, choice.when);
        if (both.length > 0) {
          out.push({
            sym: {
              items: [...sym.items, ...choice.syms],
              kind: "list",
              ...rest,
            },
            when: both,
          });
        }
      }
    }
    return out;
  });

const expandCases = (
  cases: Cases,
  split: { readonly hasUnion: boolean; readonly max: number },
  context: Context
): Effect.Effect<{ sym: Sym; when: Cases[number]["when"] }[], Error> =>
  Effect.gen(function* () {
    const expanded: { sym: Sym; when: Cases[number]["when"] }[] = [];
    for (const [at, each] of cases.entries()) {
      if (
        split.hasUnion &&
        each.sym.kind === "list" &&
        each.sym.rest !== undefined &&
        split.max >= each.sym.items.length
      ) {
        expanded.push(
          ...(yield* expandList(
            each.sym,
            each.when,
            split.max,
            `value#${at}`,
            context
          ))
        );
      } else {
        expanded.push(each);
      }
    }
    return expanded;
  });

const listedIncluded = (
  inner: unknown,
  outer: unknown
): Effect.Effect<boolean, Error> =>
  Effect.gen(function* () {
    const values = yield* Effect.try({
      catch: asLogicFailure,
      try: () => candidatesOf(inner),
    });
    for (const value of values) {
      if ((yield* fitting(inner, value)) && !(yield* fitting(outer, value))) {
        return false;
      }
    }
    return true;
  });

/** Whether every value `inner` allows fits `outer`, by listing or the solver. */
const decided = (
  inner: unknown,
  outer: unknown,
  assumed: ReadonlyMap<string, number>,
  baseDepth: number,
  ids: Map<unknown, number>
): Effect.Effect<boolean, LogicError> => {
  const cannotDecide = (error: unknown) =>
    new LogicError({
      message: includesUndecidedMsg(
        show(inner),
        show(outer),
        asLogicFailure(error).message
      ),
    });
  const program = Effect.gen(function* () {
    if (
      inner !== ANY_REST_SCHEMA &&
      inner !== EMPTY_SCHEMA &&
      unlisted(inner) === undefined
    ) {
      return yield* listedIncluded(inner, outer);
    }
    const sorts = new Map<string, Sort>();
    const context = noEvalContext(sorts, (a, b, step) =>
      includesAt(a, b, assumed, baseDepth + (step ?? 0), ids)
    );
    const shaped = yield* shapeFor("value", inner, context);
    const split = listSplitOf(outer);
    const expanded = yield* expandCases(shaped.cases, split, context);
    for (const item of expanded) {
      const fit = yield* fitsOf(item.sym, outer, context, 0);
      for (const raw of symAnd(item.when, symNot(fit))) {
        const constraints = withDefinitions(raw, context.definitions);
        if (satisfiable(constraints, sortsOf(constraints, sorts))) {
          return false;
        }
      }
    }
    return true;
  });
  return program.pipe(
    Effect.mapError(cannotDecide),
    Effect.catchDefect((defect) => Effect.fail(cannotDecide(defect)))
  );
};
