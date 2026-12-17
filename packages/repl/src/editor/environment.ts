/**
 * Browser editor kernel environment builder for @lionlang/repl backed by the
 * unified 5-in-1 @lionlang/core kernel, @lionlang/ui/bindings, and @lionlang/typesafe-ai.
 */

import {
  createKernel,
  decodeWire,
  expectData,
  isDataVal,
  type JsonExpr,
  type KernelSession,
  makeHostFn,
  type Outcome,
  ok,
  PRIM_NAMES,
  type RuntimeVal,
  valToJson,
  vStr,
} from "@lionlang/core";
import {
  makeTypeSafeBindings,
  makeTypeSafeKernelBindings,
  makeTypeSafeKernelHandler,
  runWithTypeSafeEffects,
  type TypeSafeKernelHandler,
} from "@lionlang/typesafe-ai";
import { makeUiKernelBindings } from "@lionlang/ui/bindings";
import { planDatalogQuery } from "./explain-plan-view";

export { decodeWire, encodeWire, valToJson } from "@lionlang/core";

export const CORE_GLOBAL_NAMES: readonly string[] = [
  ...PRIM_NAMES,
  "bel/T",
  "bel/F",
  "bel/U",
  "bel/C",
];

export const usesTypeSafeBindings = (value: unknown): boolean => {
  if (typeof value === "string") {
    return value.startsWith("typesafe/");
  }
  if (Array.isArray(value)) {
    return value.some(usesTypeSafeBindings);
  }
  if (value && typeof value === "object") {
    return Object.values(value).some(usesTypeSafeBindings);
  }
  return false;
};

export const sourceUsesTypeSafeBindings = (sourceText: string): boolean => {
  try {
    return usesTypeSafeBindings(JSON.parse(sourceText));
  } catch {
    return false;
  }
};

export const renderResult = (value: unknown): string => {
  const seen = new WeakSet<object>();
  let visited = 0;
  try {
    const result = JSON.stringify(
      value,
      (_key, item: unknown) => {
        visited += 1;
        if (visited > 2000) {
          return "[truncated]";
        }
        if (typeof item === "bigint") {
          return `${item}n`;
        }
        if (typeof item === "function") {
          return `[function ${item.name || "anonymous"}]`;
        }
        if (item && typeof item === "object") {
          if (seen.has(item)) {
            return "[circular]";
          }
          seen.add(item);
        }
        return item;
      },
      2
    );
    return result ?? String(value);
  } catch (error) {
    return error instanceof Error ? error.message : String(value);
  }
};

export const runtimeValToJs = (val: RuntimeVal): unknown => {
  if (isDataVal(val)) {
    return valToJson(val);
  }
  if (val.tag === "closure") {
    return `[function ${val.closure.name || "anonymous"}]`;
  }
  if (val.tag === "prim" || val.tag === "host") {
    return `[function ${val.name}]`;
  }
  return `[${val.tag}]`;
};

export const formatOutcomeError = (
  outcome: Exclude<Outcome<unknown, string>, { readonly tag: "ok" }>
): string => {
  switch (outcome.tag) {
    case "err":
      return outcome.error;
    case "wait":
      return `Evaluation deferred: ${outcome.reason}`;
    case "blocked":
      return `Blocked capability: ${outcome.capability}`;
    case "outOfFuel":
      return "Evaluation fuel budget exhausted.";
    default: {
      const _exhaustive: never = outcome;
      return String(_exhaustive);
    }
  }
};

export const makeConsoleBindings = (
  transcript: string[]
): Record<string, RuntimeVal> => ({
  "console/log": makeHostFn("console/log", (args) => {
    const first = args[0];
    if (first === undefined) {
      transcript.push("");
      return ok(vStr(""));
    }
    const text =
      first.tag === "str"
        ? first.value
        : isDataVal(first)
          ? renderResult(valToJson(first))
          : String(runtimeValToJs(first));
    transcript.push(text);
    return ok(vStr(text));
  }),
  "console/log-json": makeHostFn("console/log-json", (args) => {
    const data = expectData(args[0], "console/log-json");
    if (data.tag !== "ok") {
      return data;
    }
    const rendered = renderResult(valToJson(data.value));
    transcript.push(rendered);
    return ok(vStr(rendered));
  }),
});

export const makeExplainPlanBinding = (): Record<string, RuntimeVal> => ({
  "repl/explain-plan": makeHostFn("repl/explain-plan", (args, state) => {
    const goalsArg = args[0];
    const goals: JsonExpr[] =
      goalsArg !== undefined && isDataVal(goalsArg) && goalsArg.tag === "arr"
        ? (valToJson(goalsArg) as JsonExpr[])
        : [];
    const plan = planDatalogQuery(goals, state.db);
    return ok(decodeWire(JSON.parse(JSON.stringify(plan))));
  }),
});

export const makeEvaluationBindings = (
  usesJev: boolean,
  transcript: string[]
): Record<string, RuntimeVal> => ({
  ...makeUiKernelBindings(),
  ...makeConsoleBindings(transcript),
  ...makeExplainPlanBinding(),
  ...(usesJev ? makeTypeSafeKernelBindings() : {}),
});

export const makeEvaluationKernel = (
  usesJev: boolean,
  transcript: string[]
): KernelSession =>
  createKernel({
    bindings: makeEvaluationBindings(usesJev, transcript),
  });

export const makeTypeSafeHandler = (
  apiKey: string | null
): TypeSafeKernelHandler =>
  makeTypeSafeKernelHandler({
    apiKey: apiKey ?? "",
    baseURL: "/api/typesafe",
    dangerouslyAllowBrowser: true,
    logLevel: "off",
  });

export const makePlainTypeSafeBindings = (apiKey: string | null) =>
  makeTypeSafeBindings({
    apiKey: apiKey ?? "",
    baseURL: "/api/typesafe",
    dangerouslyAllowBrowser: true,
    logLevel: "off",
  });

export const evaluateInBrowser = async (
  expr: JsonExpr,
  options: {
    readonly apiKey: string | null;
    readonly session: KernelSession;
    readonly usesJev: boolean;
  }
): Promise<Outcome<RuntimeVal, string>> => {
  if (options.usesJev) {
    return await runWithTypeSafeEffects(
      expr,
      makeTypeSafeHandler(options.apiKey),
      { session: options.session }
    );
  }
  return options.session.eval(expr);
};

const ANALYSIS_GLOBAL_CACHE = new Map<boolean, readonly string[]>();

export const analysisGlobalNames = (value: unknown): readonly string[] => {
  const usesJev = usesTypeSafeBindings(value);
  const cached = ANALYSIS_GLOBAL_CACHE.get(usesJev);
  if (cached !== undefined) {
    return cached;
  }
  const names = [
    ...new Set([
      ...CORE_GLOBAL_NAMES,
      ...Object.keys(makeUiKernelBindings()),
      "console/log",
      "console/log-json",
      "repl/explain-plan",
      ...(usesJev ? Object.keys(makeTypeSafeKernelBindings()) : []),
    ]),
  ];
  ANALYSIS_GLOBAL_CACHE.set(usesJev, names);
  return names;
};
