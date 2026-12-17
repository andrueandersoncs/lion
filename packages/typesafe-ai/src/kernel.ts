/**
 * Host bridge connecting `@lionlang/typesafe-ai` to the unified 5-in-1
 * `@lionlang/core` kernel via synchronous `makeHostFn` builders and
 * algebraic-effect `evalComp`/`perform` async handlers.
 */

import {
  blocked,
  createKernel,
  type EffOp,
  err,
  evalComp,
  expectData,
  type JsonExpr,
  type KernelSession,
  type KernelState,
  makeHostFn,
  type Outcome,
  ok,
  outOfFuel,
  type RuntimeVal,
  rat,
  ratFromNumber,
  ratToNumber,
  tickFuel,
  V_NULL,
  type Val,
  vArr,
  vBool,
  vObj,
  vRat,
  vStr,
} from "@lionlang/core";
import {
  type ChoiceCriteria,
  choice,
  type EntryType,
  type JsonValue,
  type ModelCard,
  noul,
  type Questions,
  type RequestOptions,
  type ScoreCriteria,
  type SystemOneRequest,
  type SystemOneResult,
  score,
  type TypeSafeClientConfig,
} from "@typesafe-ai/sdk";
import { qualifyTypesafeBinding } from "./binding-kernel.ts";
import { makeTypeSafeModule, type TypeSafeModule } from "./module.ts";
import { wilsonLowerBound } from "./shadow-student.ts";

export type AsyncEffectStep =
  | { readonly tag: "resume"; readonly reply: RuntimeVal }
  | { readonly tag: "abort"; readonly outcome: Outcome<RuntimeVal, string> };

export type AsyncEffectHandler = (
  op: EffOp,
  state: KernelState
) => Promise<AsyncEffectStep> | AsyncEffectStep;

export interface TypeSafeKernelHandlerOptions {
  readonly namespace?: string;
  readonly onUnhandledOp?: AsyncEffectHandler;
  readonly requestOptions?: RequestOptions;
}

export interface TypeSafeKernelHandler {
  readonly bindings: Readonly<Record<string, RuntimeVal>>;
  readonly handleOp: AsyncEffectHandler;
  readonly namespace: string;
}

export interface RunWithTypeSafeEffectsOptions
  extends TypeSafeKernelHandlerOptions {
  readonly bindings?: Readonly<Record<string, RuntimeVal>>;
  readonly fuelBudget?: number;
  readonly session?: KernelSession;
}

export type TypeSafeEffectSource =
  | TypeSafeKernelHandler
  | TypeSafeModule
  | TypeSafeClientConfig
  | Readonly<Record<string, unknown>>;

const isPlainRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

/** Converts a canonical `@lionlang/core` `Val` to a plain JSON value for TypeSafe AI requests. */
export const valToJson = (v: Val): Outcome<JsonValue, string> => {
  switch (v.tag) {
    case "null":
      return ok(null);
    case "bool":
      return ok(v.value);
    case "rat": {
      const n = ratToNumber(v.value);
      if (!Number.isFinite(n)) {
        return err("typesafe: rational number out of finite JSON range");
      }
      return ok(n);
    }
    case "str":
      return ok(v.value);
    case "arr": {
      const items: JsonValue[] = [];
      for (const item of v.items) {
        const conv = valToJson(item);
        if (conv.tag !== "ok") {
          return conv;
        }
        items.push(conv.value);
      }
      return ok(items);
    }
    case "obj": {
      const out: Record<string, JsonValue> = {};
      for (const [k, fv] of v.fields) {
        const conv = valToJson(fv);
        if (conv.tag !== "ok") {
          return conv;
        }
        out[k] = conv.value;
      }
      return ok(out);
    }
    case "adt":
    case "unknown":
    case "hole":
    case "bel":
      return err(`typesafe: cannot convert "${v.tag}" value to JSON`);
    default: {
      const _exhaustive: never = v;
      return _exhaustive;
    }
  }
};

/** Converts a plain JSON/SDK return value into a canonical `@lionlang/core` `Val`. */
export const jsonToVal = (value: unknown): Val => {
  if (value === null || value === undefined) {
    return V_NULL;
  }
  if (typeof value === "boolean") {
    return vBool(value);
  }
  if (typeof value === "number") {
    return vRat(ratFromNumber(value));
  }
  if (typeof value === "bigint") {
    return vRat(rat(value));
  }
  if (typeof value === "string") {
    return vStr(value);
  }
  if (Array.isArray(value)) {
    return vArr(value.map(jsonToVal));
  }
  if (typeof value === "object") {
    const fields: [string, Val][] = [];
    for (const [k, fv] of Object.entries(value)) {
      if (fv !== undefined) {
        fields.push([k, jsonToVal(fv)]);
      }
    }
    return vObj(fields);
  }
  throw new TypeError(
    `typesafe: unsupported JSON value of type ${typeof value}`
  );
};

const toJsonArg = (
  val: RuntimeVal | undefined,
  ctx: string
): Outcome<JsonValue, string> => {
  const data = expectData(val, ctx);
  if (data.tag !== "ok") {
    return data;
  }
  return valToJson(data.value);
};

const makePerformClosure = (
  opName: string,
  params: readonly string[],
  argExpr: JsonExpr
): RuntimeVal => ({
  tag: "closure",
  closure: {
    name: opName,
    params,
    body: ["perform", opName, argExpr],
    env: new Map(),
  },
});

/**
 * Builds canonical `@lionlang/core` kernel bindings for TypeSafe AI:
 * - Pure prompt builders (`noul`, `choice`, `score`) and `wilson` run synchronously via `makeHostFn`.
 * - Network calls (`system-one`, `models`) perform algebraic effects (`["perform", "typesafe/system-one", req]`)
 *   so they can be intercepted inside Lion `handle` blocks or driven asynchronously via `runWithTypeSafeEffects`.
 */
export const makeTypeSafeKernelBindings = (
  namespace = "typesafe"
): Readonly<Record<string, RuntimeVal>> => {
  const noulName = qualifyTypesafeBinding(namespace, "noul");
  const choiceName = qualifyTypesafeBinding(namespace, "choice");
  const scoreName = qualifyTypesafeBinding(namespace, "score");
  const wilsonName = qualifyTypesafeBinding(namespace, "wilson");
  const symbolName = qualifyTypesafeBinding(namespace, "symbol");
  const systemOneName = qualifyTypesafeBinding(namespace, "system-one");
  const modelsName = qualifyTypesafeBinding(namespace, "models");

  return {
    [noulName]: makeHostFn(
      noulName,
      (args) => {
        if (args.length > 2) {
          return err(`${noulName}: expected 0 to 2 arguments`);
        }
        try {
          if (args.length === 0) {
            return ok(jsonToVal(noul()));
          }
          const instr = toJsonArg(args[0], noulName);
          if (instr.tag !== "ok") {
            return instr;
          }
          if (args.length === 1) {
            return ok(jsonToVal(noul(instr.value as EntryType)));
          }
          const crit = toJsonArg(args[1], noulName);
          if (crit.tag !== "ok") {
            return crit;
          }
          return ok(
            jsonToVal(
              noul(
                instr.value as EntryType,
                crit.value as Parameters<typeof noul>[1]
              )
            )
          );
        } catch (cause) {
          return err(cause instanceof Error ? cause.message : String(cause));
        }
      },
      "pure"
    ),
    [choiceName]: makeHostFn(
      choiceName,
      (args) => {
        if (args.length !== 2) {
          return err(
            `${choiceName}: expected 2 arguments (instructions, criteria)`
          );
        }
        const instr = toJsonArg(args[0], choiceName);
        if (instr.tag !== "ok") {
          return instr;
        }
        const crit = toJsonArg(args[1], choiceName);
        if (crit.tag !== "ok") {
          return crit;
        }
        if (!isPlainRecord(crit.value)) {
          return err(`${choiceName}: criteria must be an object`);
        }
        try {
          return ok(
            jsonToVal(
              choice(instr.value as EntryType, crit.value as ChoiceCriteria)
            )
          );
        } catch (cause) {
          return err(cause instanceof Error ? cause.message : String(cause));
        }
      },
      "pure"
    ),
    [scoreName]: makeHostFn(
      scoreName,
      (args) => {
        if (args.length !== 2) {
          return err(
            `${scoreName}: expected 2 arguments (instructions, criteria)`
          );
        }
        const instr = toJsonArg(args[0], scoreName);
        if (instr.tag !== "ok") {
          return instr;
        }
        const crit = toJsonArg(args[1], scoreName);
        if (crit.tag !== "ok") {
          return crit;
        }
        if (!Array.isArray(crit.value) || crit.value.length < 2) {
          return err(
            `${scoreName}: criteria must be an array with at least 2 entries`
          );
        }
        try {
          return ok(
            jsonToVal(
              score(
                instr.value as EntryType,
                crit.value as unknown as ScoreCriteria
              )
            )
          );
        } catch (cause) {
          return err(cause instanceof Error ? cause.message : String(cause));
        }
      },
      "pure"
    ),
    [wilsonName]: makeHostFn(
      wilsonName,
      (args) => {
        if (args.length < 2 || args.length > 3) {
          return err(
            `${wilsonName}: expected 2 or 3 arguments (successes, total, [z])`
          );
        }
        const sArg = args[0];
        const tArg = args[1];
        const zArg = args[2];
        if (sArg?.tag !== "rat" || tArg?.tag !== "rat") {
          return err(`${wilsonName}: successes and total must be numbers`);
        }
        if (zArg !== undefined && zArg.tag !== "rat") {
          return err(`${wilsonName}: z must be a number`);
        }
        const z = zArg === undefined ? 1.96 : ratToNumber(zArg.value);
        const w = wilsonLowerBound(
          ratToNumber(sArg.value),
          ratToNumber(tArg.value),
          z
        );
        return ok(vRat(ratFromNumber(w)));
      },
      "pure"
    ),
    [symbolName]: vStr(namespace),
    [systemOneName]: makePerformClosure(systemOneName, ["request"], "request"),
    [modelsName]: makePerformClosure(modelsName, [], null),
  };
};

interface ResolvedNetworkHandlers {
  readonly models: (options?: RequestOptions) => Promise<ModelCard[]>;
  readonly namespace: string;
  readonly systemOne: (
    request: SystemOneRequest<Questions>,
    options?: RequestOptions
  ) => Promise<SystemOneResult<Questions>>;
}

const isKernelHandler = (source: unknown): source is TypeSafeKernelHandler =>
  isPlainRecord(source) &&
  typeof source.handleOp === "function" &&
  typeof source.namespace === "string" &&
  isPlainRecord(source.bindings);

const isModuleLike = (source: unknown): source is TypeSafeModule =>
  isPlainRecord(source) &&
  typeof source["system-one"] === "function" &&
  typeof source.models === "function";

const detectBindingsNamespace = (
  source: Record<string, unknown>,
  preferred?: string
): string | undefined => {
  if (preferred !== undefined) {
    const sysKey = qualifyTypesafeBinding(preferred, "system-one");
    const modKey = qualifyTypesafeBinding(preferred, "models");
    if (
      typeof source[sysKey] === "function" &&
      typeof source[modKey] === "function"
    ) {
      return preferred;
    }
    return undefined;
  }
  for (const key of Object.keys(source)) {
    if (key.endsWith("/system-one")) {
      const prefix = key.slice(0, -"/system-one".length);
      if (
        prefix.length > 0 &&
        typeof source[key] === "function" &&
        typeof source[`${prefix}/models`] === "function"
      ) {
        return prefix;
      }
    }
  }
  return undefined;
};

const resolveNetworkHandlers = (
  source:
    | TypeSafeModule
    | TypeSafeClientConfig
    | Readonly<Record<string, unknown>>,
  preferredNamespace?: string
): ResolvedNetworkHandlers => {
  if (isModuleLike(source)) {
    return {
      models: source.models,
      namespace: preferredNamespace ?? "typesafe",
      systemOne: source["system-one"],
    };
  }
  if (isPlainRecord(source)) {
    const rec: Record<string, unknown> = source;
    const detected = detectBindingsNamespace(rec, preferredNamespace);
    if (detected !== undefined) {
      const sysKey = qualifyTypesafeBinding(detected, "system-one");
      const modKey = qualifyTypesafeBinding(detected, "models");
      return {
        models: rec[modKey] as (
          options?: RequestOptions
        ) => Promise<ModelCard[]>,
        namespace: detected,
        systemOne: rec[sysKey] as (
          request: SystemOneRequest<Questions>,
          options?: RequestOptions
        ) => Promise<SystemOneResult<Questions>>,
      };
    }
  }
  const mod = makeTypeSafeModule(source as TypeSafeClientConfig);
  return {
    models: mod.models,
    namespace: preferredNamespace ?? "typesafe",
    systemOne: mod["system-one"],
  };
};

/** Creates an async `@lionlang/core` algebraic-effect handler + kernel bindings for TypeSafe AI network calls. */
export const makeTypeSafeKernelHandler = (
  source:
    | TypeSafeModule
    | TypeSafeClientConfig
    | Readonly<Record<string, unknown>> = {},
  options: TypeSafeKernelHandlerOptions = {}
): TypeSafeKernelHandler => {
  const resolved = resolveNetworkHandlers(source, options.namespace);
  const namespace = resolved.namespace;
  const systemOneOp = qualifyTypesafeBinding(namespace, "system-one");
  const modelsOp = qualifyTypesafeBinding(namespace, "models");
  const bindings = makeTypeSafeKernelBindings(namespace);

  const handleOp: AsyncEffectHandler = async (op, state) => {
    if (op.op === systemOneOp) {
      const reqJson = valToJson(op.arg);
      if (reqJson.tag !== "ok") {
        return { tag: "abort", outcome: reqJson };
      }
      if (!isPlainRecord(reqJson.value)) {
        return {
          tag: "abort",
          outcome: err(`${systemOneOp}: expected request object`),
        };
      }
      try {
        const result = await resolved.systemOne(
          reqJson.value as unknown as SystemOneRequest<Questions>,
          options.requestOptions
        );
        return { tag: "resume", reply: jsonToVal(result) };
      } catch (cause) {
        return {
          tag: "abort",
          outcome: err(cause instanceof Error ? cause.message : String(cause)),
        };
      }
    }

    if (op.op === modelsOp) {
      try {
        let reqOpts = options.requestOptions;
        if (op.arg.tag === "obj") {
          const argJson = valToJson(op.arg);
          if (argJson.tag !== "ok") {
            return { tag: "abort", outcome: argJson };
          }
          reqOpts = {
            ...options.requestOptions,
            ...(argJson.value as RequestOptions),
          };
        }
        const cards = await resolved.models(reqOpts);
        return { tag: "resume", reply: jsonToVal(cards) };
      } catch (cause) {
        return {
          tag: "abort",
          outcome: err(cause instanceof Error ? cause.message : String(cause)),
        };
      }
    }

    if (options.onUnhandledOp !== undefined) {
      return await options.onUnhandledOp(op, state);
    }
    return { tag: "abort", outcome: blocked(`unhandled:${op.op}`) };
  };

  return { bindings, handleOp, namespace };
};

/**
 * Evaluates a canonical `@lionlang/core` JSON S-expression with async TypeSafe AI
 * effect handling (`typesafe/system-one`, `typesafe/models`) plus all synchronous
 * TypeSafe builders (`typesafe/noul`, `typesafe/choice`, `typesafe/score`, `typesafe/wilson`).
 */
export const runWithTypeSafeEffects = async (
  expr: JsonExpr,
  source: TypeSafeEffectSource = {},
  options: RunWithTypeSafeEffectsOptions = {}
): Promise<Outcome<RuntimeVal, string>> => {
  const handler = isKernelHandler(source)
    ? source
    : makeTypeSafeKernelHandler(source, {
        ...(options.namespace === undefined
          ? {}
          : { namespace: options.namespace }),
        ...(options.onUnhandledOp === undefined
          ? {}
          : { onUnhandledOp: options.onUnhandledOp }),
        ...(options.requestOptions === undefined
          ? {}
          : { requestOptions: options.requestOptions }),
      });

  const fallbackOp = isKernelHandler(source)
    ? options.onUnhandledOp
    : undefined;
  const dispatchOp: AsyncEffectHandler =
    fallbackOp === undefined
      ? handler.handleOp
      : async (op, state) => {
          const step = await handler.handleOp(op, state);
          if (
            step.tag === "abort" &&
            step.outcome.tag === "blocked" &&
            step.outcome.capability === `unhandled:${op.op}`
          ) {
            return await fallbackOp(op, state);
          }
          return step;
        };

  const session =
    options.session ??
    createKernel({
      bindings: { ...handler.bindings, ...options.bindings },
      ...(options.fuelBudget === undefined
        ? {}
        : { fuelBudget: options.fuelBudget }),
    });

  if (options.session !== undefined) {
    for (const [k, v] of Object.entries(handler.bindings)) {
      if (!session.env.has(k)) {
        session.env.set(k, v);
      }
    }
    if (options.bindings !== undefined) {
      for (const [k, v] of Object.entries(options.bindings)) {
        session.env.set(k, v);
      }
    }
  }

  let cur = evalComp(expr, session.env, session.state);
  while (cur.tag === "perform") {
    if (tickFuel(session.state.fuel).tag === "outOfFuel") {
      return outOfFuel();
    }
    const step = await dispatchOp(cur.op, session.state);
    if (step.tag === "abort") {
      return step.outcome;
    }
    const nextK = cur.k;
    cur = nextK(step.reply);
  }
  return cur.outcome;
};
