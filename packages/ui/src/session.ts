/**
 * DOM-free stateful and streaming UI session runtime (`createUiSession`) for
 * `@lionlang/ui/session`, powered directly by `@lionlang/core`'s 5-in-1 kernel.
 */

import {
  createKernel,
  type DatalogEngine,
  isDataVal,
  type JsonExpr,
  type KernelSession,
  makeHostFn,
  ok,
  type RuntimeVal,
  valFromJson,
  valToJson,
} from "@lionlang/core";
import { makeUiKernelBindings } from "./bindings.ts";
import { isUiNode, type UiNode } from "./types.ts";
import {
  type UiUxVerificationResult,
  type VerifyUiTreeOptions,
  verifyUiTree,
} from "./verify.ts";

export interface UiSessionOptions {
  /** Extra host bindings merged on top of `@lionlang/core` defaults and `makeUiKernelBindings()`. */
  readonly environment?: Readonly<Record<string, unknown>>;
  /** Per-interaction evaluation step/fuel budget (replenished on every load, step, dispatch, and render). */
  readonly fuelBudget?: number;
  /**
   * Optional canonical Lion invariant expressions checked after load/dispatch/step:
   * - A `["query", ...]` invariant asserts ZERO violating rows (`rows.length === 0`).
   * - Any other expression asserts a boolean `true` result.
   * Any failed invariant rolls back the database and rejects the dispatch/step.
   */
  readonly invariants?: readonly JsonExpr[];
  /** Called whenever automatic verification finishes on a rendered `UiNode`. */
  readonly onVerification?: (result: UiUxVerificationResult) => void;
  /**
   * Automatically verify the interpreted `UiNode` tree after every `load`,
   * `step`, and `dispatch` using Lion's unified UI/UX Datalog rules.
   * - `true` / `"report"`: records `lastVerification` and invokes `onVerification`.
   * - `"strict"`: additionally throws if `!result.hardPassed`.
   */
  readonly verify?: UiSessionVerifyMode;
}

export interface UiSession {
  readonly database: DatalogEngine;
  /** Runs an interactive control action (with `value` bound) and returns the updated view. */
  readonly dispatch: (action: unknown, value?: unknown) => Promise<unknown>;
  readonly kernel: KernelSession;
  /** Most recent automatic or manual UI/UX verification report for this session. */
  readonly lastVerification: UiUxVerificationResult | null;
  /** Resets the kernel and evaluates an initial program (JSON value or JSON text). */
  readonly load: (program: unknown) => Promise<unknown>;
  /** Re-evaluates the active `view` closure against the current database. */
  readonly render: () => Promise<UiNode | unknown>;
  /** Streams one Lion form (e.g. a `fact`, `retract`, or `rule`) into the kernel and re-renders. */
  readonly step: (chunk: unknown) => Promise<unknown>;
  /** Runs Lion's formal UI/UX verifier directly on the currently rendered `UiNode` tree. */
  readonly verify: (
    options?: VerifyUiTreeOptions
  ) => Promise<UiUxVerificationResult | null>;
}

export type UiSessionVerifyMode =
  | boolean
  | "report"
  | "strict"
  | (VerifyUiTreeOptions & { readonly mode?: "report" | "strict" });

const decodeInput = (input: unknown): JsonExpr =>
  typeof input === "string"
    ? (JSON.parse(input) as JsonExpr)
    : (input as JsonExpr);

const liftEnvironment = (
  env?: Readonly<Record<string, unknown>>
): Record<string, RuntimeVal> => {
  const out: Record<string, RuntimeVal> = {};
  if (!env) {
    return out;
  }
  for (const [k, value] of Object.entries(env)) {
    if (typeof value === "function") {
      out[k] = makeHostFn(k, (args) => {
        const jsArgs = args.map((a) => (isDataVal(a) ? valToJson(a) : null));
        return ok(
          valFromJson((value as (...a: unknown[]) => unknown)(...jsArgs))
        );
      });
    } else if (
      typeof value === "object" &&
      value !== null &&
      "tag" in value &&
      ((value as { tag: unknown }).tag === "host" ||
        (value as { tag: unknown }).tag === "closure" ||
        (value as { tag: unknown }).tag === "prim")
    ) {
      out[k] = value as RuntimeVal;
    } else {
      out[k] = valFromJson(value ?? null);
    }
  }
  return out;
};

const resolveVerifyConfig = (
  option: UiSessionVerifyMode | undefined
): {
  readonly enabled: boolean;
  readonly mode: "report" | "strict";
  readonly treeOptions: VerifyUiTreeOptions;
} => {
  if (!option) {
    return { enabled: false, mode: "report", treeOptions: {} };
  }
  if (option === true || option === "report") {
    return { enabled: true, mode: "report", treeOptions: {} };
  }
  if (option === "strict") {
    return { enabled: true, mode: "strict", treeOptions: {} };
  }
  const mode = option.mode ?? "report";
  const treeOptions = Object.fromEntries(
    Object.entries(option).filter(([k]) => k !== "mode")
  ) as VerifyUiTreeOptions;
  return { enabled: true, mode, treeOptions };
};

const formatStrictError = (result: UiUxVerificationResult): Error => {
  const details = result.violations
    .map((v) => `[${v.rule}] ${v.nodeId}: ${v.message}`)
    .join(" | ");
  return new Error(
    `UI/UX verification rejected rendered view "${result.specId}": ${details || "verification failed"}`
  );
};

const unwrapOutcome = (
  outcome: ReturnType<KernelSession["eval"]>,
  context: string
): RuntimeVal => {
  if (outcome.tag === "ok") {
    return outcome.value;
  }
  throw new Error(
    outcome.tag === "err"
      ? outcome.error
      : `${context} halted with steering outcome "${outcome.tag}"`
  );
};

const DEFAULT_UI_FUEL_BUDGET = 250_000;

export const createUiSession = (options: UiSessionOptions = {}): UiSession => {
  const fuelBudget = options.fuelBudget ?? DEFAULT_UI_FUEL_BUDGET;
  const baseBindings: Record<string, RuntimeVal> = {
    ...makeUiKernelBindings(),
    ...liftEnvironment(options.environment),
  };
  const verifyConfig = resolveVerifyConfig(options.verify);
  let kernel = createKernel({ bindings: baseBindings, fuelBudget });
  let lastResult: unknown = null;
  let lastVerification: UiUxVerificationResult | null = null;

  const resetTurnFuel = (): void => {
    kernel.state.fuel.remaining = fuelBudget;
  };

  const hasView = (): boolean => kernel.env.has("view");

  const checkInvariants = (): void => {
    for (const inv of options.invariants ?? []) {
      const val = unwrapOutcome(kernel.eval(inv), "Invariant check");
      const isQuery = Array.isArray(inv) && inv[0] === "query";
      if (isQuery) {
        if (val.tag === "arr" && val.items.length > 0) {
          throw new Error(
            `UI session invariant violated: ${JSON.stringify(inv)} returned ${val.items.length} violating row(s)`
          );
        }
      } else if (val.tag === "bool" && !val.value) {
        throw new Error(
          `UI session invariant violated: ${JSON.stringify(inv)} evaluated to false`
        );
      }
    }
  };

  const runVerification = async (
    value: unknown,
    overrideOptions?: VerifyUiTreeOptions,
    enforceStrict = false
  ): Promise<UiUxVerificationResult | null> => {
    if (!isUiNode(value)) {
      return null;
    }
    const report = await verifyUiTree(value, {
      ...verifyConfig.treeOptions,
      ...overrideOptions,
    });
    lastVerification = report;
    options.onVerification?.(report);
    if (enforceStrict && !report.hardPassed) {
      throw formatStrictError(report);
    }
    return report;
  };

  const maybeAutoVerify = async (value: unknown): Promise<unknown> => {
    if (verifyConfig.enabled) {
      await runVerification(value, undefined, verifyConfig.mode === "strict");
    }
    return value;
  };

  const renderCurrent = (): Promise<unknown> =>
    Promise.resolve().then(() => {
      if (!hasView()) {
        return lastResult;
      }
      resetTurnFuel();
      const val = unwrapOutcome(kernel.eval(["view"]), "View render");
      const rendered = isDataVal(val) ? valToJson(val) : null;
      lastResult = rendered;
      return rendered;
    });

  const load = async (input: unknown): Promise<unknown> => {
    const program = decodeInput(input);
    kernel = createKernel({ bindings: baseBindings, fuelBudget });
    lastVerification = null;
    const rawVal = unwrapOutcome(kernel.eval(program), "Program load");
    checkInvariants();
    if (rawVal.tag === "closure") {
      kernel.env.set("view", rawVal);
      const rendered = await renderCurrent();
      return maybeAutoVerify(rendered);
    }
    const jsVal = isDataVal(rawVal) ? valToJson(rawVal) : null;
    if (isUiNode(jsVal)) {
      lastResult = jsVal;
      return maybeAutoVerify(jsVal);
    }
    if (hasView()) {
      const rendered = await renderCurrent();
      return maybeAutoVerify(rendered);
    }
    lastResult = jsVal;
    return jsVal;
  };

  const step = async (input: unknown): Promise<unknown> => {
    const form = decodeInput(input);
    const dbBackup = kernel.state.db.clone();
    const storeBackup = kernel.state.store;
    try {
      resetTurnFuel();
      const rawVal = unwrapOutcome(kernel.eval(form), "Session step");
      checkInvariants();
      if (rawVal.tag === "closure") {
        kernel.env.set("view", rawVal);
      }
      if (hasView()) {
        const rendered = await renderCurrent();
        return await maybeAutoVerify(rendered);
      }
      const jsVal = isDataVal(rawVal) ? valToJson(rawVal) : null;
      lastResult = jsVal;
      return jsVal;
    } catch (e) {
      kernel.state.db = dbBackup;
      kernel.state.store = storeBackup;
      throw e;
    }
  };

  const dispatch = async (
    action: unknown,
    value?: unknown
  ): Promise<unknown> => {
    const form = decodeInput(action);
    const dbBackup = kernel.state.db.clone();
    const storeBackup = kernel.state.store;
    const hadPrevValue = kernel.env.has("value");
    const prevValue = kernel.env.get("value");
    try {
      resetTurnFuel();
      if (value !== undefined) {
        kernel.env.set("value", valFromJson(value));
      }
      unwrapOutcome(kernel.eval(form), "Session dispatch");
      checkInvariants();
      const rendered = await renderCurrent();
      return await maybeAutoVerify(rendered);
    } catch (e) {
      kernel.state.db = dbBackup;
      kernel.state.store = storeBackup;
      throw e;
    } finally {
      if (value !== undefined) {
        if (hadPrevValue && prevValue !== undefined) {
          kernel.env.set("value", prevValue);
        } else {
          kernel.env.delete("value");
        }
      }
    }
  };

  const verify = (
    overrideOptions?: VerifyUiTreeOptions
  ): Promise<UiUxVerificationResult | null> =>
    runVerification(lastResult, overrideOptions, false);

  return {
    get database() {
      return kernel.state.db;
    },
    dispatch,
    get kernel() {
      return kernel;
    },
    get lastVerification() {
      return lastVerification;
    },
    load,
    render: renderCurrent,
    step,
    verify,
  };
};
