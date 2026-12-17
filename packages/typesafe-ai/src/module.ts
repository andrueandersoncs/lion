/**
 * TypeSafe AI SDK module and namespace-qualified binding builders for @lionlang/typesafe-ai.
 */

import {
  type ChoiceCriteria,
  type ChoiceQuestion,
  choice,
  type EntryType,
  type ModelCard,
  type NoulQuestion,
  noul,
  type Questions,
  type RequestOptions,
  type ScoreCriteria,
  type ScoreQuestion,
  type SystemOneRequest,
  type SystemOneResult,
  score,
  TypeSafeClient,
  type TypeSafeClientConfig,
} from "@typesafe-ai/sdk";
import {
  isKnownTypesafeMember,
  isNetworkTypesafeMember,
  qualifyTypesafeBinding,
} from "./binding-kernel.ts";
import {
  predictStudent,
  type ShadowSystemOneProxy,
  wilsonLowerBound,
} from "./shadow-student.ts";

/** Creates a Promise-based TypeSafe AI module wrapping the SDK client, prompt builders, and Understudy shadow helpers. */
export const makeTypeSafeModule = (config: TypeSafeClientConfig = {}) => {
  const client = new TypeSafeClient(config);
  return {
    abstain: predictStudent,
    choice: <const T extends ChoiceCriteria>(
      instructions: EntryType,
      criteria: T
    ): ChoiceQuestion<T> => choice(instructions, criteria),
    driftAudit: (proxy: ShadowSystemOneProxy, input: string, label: string) =>
      proxy.driftAudit(input, label),
    graduate: (proxy: ShadowSystemOneProxy) => proxy.graduate(),
    models: async (options?: RequestOptions): Promise<ModelCard[]> =>
      await client.models.list(options),
    noul: (
      instructions?: EntryType,
      criteria?: Parameters<typeof noul>[1]
    ): NoulQuestion => noul(instructions, criteria),
    score: <const T extends ScoreCriteria>(
      instructions: EntryType,
      criteria: T
    ): ScoreQuestion<T> => score(instructions, criteria),
    snapshotFallback: (proxy: ShadowSystemOneProxy, input: string) =>
      proxy.snapshotFallback(input),
    symbol: Symbol("typesafe"),
    "system-one": async <const Q extends Questions>(
      request: SystemOneRequest<Q>,
      options?: RequestOptions
    ): Promise<SystemOneResult<Q>> => await client.systemOne(request, options),
    wilson: wilsonLowerBound,
  } as const;
};

export type TypeSafeModule = ReturnType<typeof makeTypeSafeModule>;

export type TypeSafeBindings<N extends string = "typesafe"> = {
  readonly [K in keyof TypeSafeModule as `${N}/${K}`]: TypeSafeModule[K];
};

/** Creates namespace-qualified host bindings (default `typesafe/*`) backed by a single `TypeSafeClient`. */
export const makeTypeSafeBindings = <N extends string = "typesafe">(
  config: TypeSafeClientConfig = {},
  namespace: N = "typesafe" as N
): TypeSafeBindings<N> => {
  const mod = makeTypeSafeModule(config);
  return Object.fromEntries(
    Object.entries(mod).map(([name, value]) => [
      qualifyTypesafeBinding(namespace, name),
      value,
    ])
  ) as TypeSafeBindings<N>;
};

/** Classifies a TypeSafe member name as `"network"`, `"pure"`, or `"unknown"`. */
export const classifyTypesafeMember = (
  member: string
): "network" | "pure" | "unknown" => {
  if (isNetworkTypesafeMember(member)) {
    return "network";
  }
  if (isKnownTypesafeMember(member)) {
    return "pure";
  }
  return "unknown";
};
