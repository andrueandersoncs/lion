/**
 * DOM-free stateful and streaming UI session runtime (`createUiSession`) for `@lionlang/ui/session`.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson } from "@lionlang/core/evaluation/reading";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { makeUiBindings } from "./bindings.ts";
import { isUiNode, type UiNode } from "./types.ts";
import {
  type UiUxVerificationResult,
  type VerifyUiTreeOptions,
  verifyUiTree,
} from "./verify.ts";

export interface UiSessionOptions {
  /** Extra host bindings merged on top of `stdlib` and `makeUiBindings()`. */
  readonly environment?: Readonly<Record<string, unknown>>;
  /** Optional Lion invariant forms evaluated on the database after load/dispatch/step. */
  readonly invariants?: readonly unknown[];
  /** Called whenever automatic verification finishes on a rendered `UiNode`. */
  readonly onVerification?: (result: UiUxVerificationResult) => void;
  /**
   * Automatically verify the interpreted `UiNode` tree after every `load`,
   * `step`, and `dispatch` using Lion's unified UI/UX Datalog rules.
   * - `true` / `"report"`: records `lastVerification` and invokes `onVerification`.
   * - `"strict"`: additionally fails the Effect if `!result.hardPassed`.
   */
  readonly verify?: UiSessionVerifyMode;
}

export interface UiSession {
  readonly database: LogicDatabase;
  /** Runs an interactive control action (with `value` bound) and returns the updated view. */
  readonly dispatch: (
    action: unknown,
    value?: unknown
  ) => Effect.Effect<unknown, unknown>;
  /** Most recent automatic or manual UI/UX verification report for this session. */
  readonly lastVerification: UiUxVerificationResult | null;
  /** Resets the database and evaluates an initial program (JSON value or JSON text). */
  readonly load: (program: unknown) => Effect.Effect<unknown, unknown>;
  /** Re-evaluates `["view"]` against the current database. */
  readonly render: () => Effect.Effect<UiNode | unknown, unknown>;
  /** Streams one Lion form (e.g. a `fact`, `rule`, or `define`) into the database and re-renders. */
  readonly step: (chunk: unknown) => Effect.Effect<unknown, unknown>;
  /** Runs Lion's formal UI/UX verifier directly on the currently rendered `UiNode` tree. */
  readonly verify: (
    options?: VerifyUiTreeOptions
  ) => Effect.Effect<UiUxVerificationResult | null, unknown>;
}

export type UiSessionVerifyMode =
  | boolean
  | "report"
  | "strict"
  | (VerifyUiTreeOptions & { readonly mode?: "report" | "strict" });

const decodeInput = (input: unknown) =>
  typeof input === "string" ? readJson(input) : Effect.succeed(input);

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
    Object.entries(option).filter((__p0) => {
      const k = __p0[0];
      return k !== "mode";
    })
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

export const createUiSession = (options: UiSessionOptions = {}): UiSession => {
  const baseEnv: Record<string, unknown> = {
    ...stdlib,
    ...makeUiBindings(),
    ...options.environment,
  };
  const verifyConfig = resolveVerifyConfig(options.verify);
  let database = new LogicDatabase();
  let lastResult: unknown = null;
  let lastVerification: UiUxVerificationResult | null = null;
  const hasView = () => database.definitions.has("view");
  const runVerification = (
    value: unknown,
    overrideOptions?: VerifyUiTreeOptions,
    enforceStrict = false
  ): Effect.Effect<UiUxVerificationResult | null, unknown> =>
    Effect.gen(function* () {
      if (!isUiNode(value)) {
        return null;
      }
      const report = yield* verifyUiTree(value, {
        ...verifyConfig.treeOptions,
        ...overrideOptions,
      });
      lastVerification = report;
      options.onVerification?.(report);
      if (enforceStrict && !report.hardPassed) {
        return yield* Effect.fail(formatStrictError(report));
      }
      return report;
    });
  const maybeAutoVerify = (value: unknown): Effect.Effect<unknown, unknown> =>
    verifyConfig.enabled
      ? runVerification(value, undefined, verifyConfig.mode === "strict").pipe(
          Effect.as(value)
        )
      : Effect.succeed(value);
  const renderCurrent = (): Effect.Effect<unknown, unknown> =>
    Effect.suspend(() =>
      hasView()
        ? run(["view"], baseEnv, { database }).pipe(
            Effect.tap((value) =>
              Effect.sync(() => {
                lastResult = value;
              })
            )
          )
        : Effect.succeed(lastResult)
    );
  const load = (input: unknown): Effect.Effect<unknown, unknown> =>
    Effect.gen(function* () {
      const program = yield* decodeInput(input);
      database = new LogicDatabase();
      lastVerification = null;
      const result = yield* run(program, baseEnv, { database });
      if (options.invariants && options.invariants.length > 0) {
        yield* run(["begin", ...options.invariants], baseEnv, { database });
      }
      if (isUiNode(result)) {
        lastResult = result;
        return yield* maybeAutoVerify(result);
      }
      if (hasView()) {
        const rendered = yield* renderCurrent();
        return yield* maybeAutoVerify(rendered);
      }
      lastResult = result;
      return result;
    });
  const step = (input: unknown): Effect.Effect<unknown, unknown> =>
    Effect.gen(function* () {
      const form = yield* decodeInput(input);
      const result = yield* run(form, baseEnv, { database });
      if (hasView()) {
        const rendered = yield* renderCurrent();
        return yield* maybeAutoVerify(rendered);
      }
      lastResult = result;
      return result;
    });
  const dispatch = (
    action: unknown,
    value?: unknown
  ): Effect.Effect<unknown, unknown> =>
    Effect.gen(function* () {
      const form = yield* decodeInput(action);
      const env = value === undefined ? baseEnv : { ...baseEnv, value };
      yield* run(form, env, { database });
      const rendered = yield* renderCurrent();
      return yield* maybeAutoVerify(rendered);
    });
  const verify = (
    overrideOptions?: VerifyUiTreeOptions
  ): Effect.Effect<UiUxVerificationResult | null, unknown> =>
    Effect.suspend(() => runVerification(lastResult, overrideOptions, false));
  return {
    get database() {
      return database;
    },
    dispatch,
    get lastVerification() {
      return lastVerification;
    },
    load,
    render: renderCurrent,
    step,
    verify,
  };
};
