// Generated from specs/typesafe-ai/index.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/typesafe-ai/src/index.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { choice, type ChoiceCriteria, type EntryType, noul, type Questions, type RequestOptions, score, type ScoreCriteria, type SystemOneRequest, TypeSafeClient, type TypeSafeClientConfig } from "@typesafe-ai/sdk";
import { Effect } from "effect";
import { isKnownTypesafeMember, isNetworkTypesafeMember, qualifyTypesafeBinding } from "./binding-kernel.ts";
import { createShadowSystemOneProxy, exportGraduatedLionRules, predictStudent, type ShadowSystemOneOptions, type ShadowSystemOneProxy, wilsonLowerBound } from "./shadow-proxy.ts";

export { isKnownTypesafeMember, isNetworkTypesafeMember } from "./binding-kernel.ts";
export type { ExactRuleEntry, ShadowDecisionResult, ShadowProxyMode, ShadowProxyStatus, ShadowRouteKind, ShadowSnapshot, ShadowStudentPrediction, ShadowSystemOneOptions, ShadowSystemOneProxy } from "./shadow-proxy.ts";

export const exportShadowLionRules = exportGraduatedLionRules;

export const predictShadowStudent = predictStudent;

const attempt = <A>(evaluate: () => A): Effect.Effect<A, unknown> =>
  Effect.try({ "catch": ((cause) => cause), "try": evaluate });

const attemptPromise = <A>(evaluate: () => PromiseLike<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ "catch": ((cause) => cause), "try": evaluate });

export const createUnderstudyProxy = (options: ShadowSystemOneOptions): ShadowSystemOneProxy =>
  createShadowSystemOneProxy(options);

export const wilson = (successes: number, total: number, z = 1.96): number =>
  wilsonLowerBound(successes, total, z);

export const makeTypeSafeModule = (config: TypeSafeClientConfig = {  }) => {
  const client = new TypeSafeClient(config);
  return { "abstain": predictStudent, "choice": (<T extends ChoiceCriteria>(instructions: EntryType, criteria: T) => attempt((() => choice(instructions, criteria)))), "driftAudit": ((proxy: ShadowSystemOneProxy, input: string, label: string) => proxy.driftAudit(input, label)), "graduate": ((proxy: ShadowSystemOneProxy) => proxy.graduate()), "models": ((options?: RequestOptions) => attemptPromise((() => client.models.list(options)))), "noul": ((instructions?: EntryType, criteria?: Parameters<typeof noul>[1]) => attempt((() => noul(instructions, criteria)))), "score": (<T extends ScoreCriteria>(instructions: EntryType, criteria: T) => attempt((() => score(instructions, criteria)))), "snapshotFallback": ((proxy: ShadowSystemOneProxy, input: string) => proxy.snapshotFallback(input)), "symbol": Symbol("typesafe"), "system-one": (<Q extends Questions>(request: SystemOneRequest<Q>, options?: RequestOptions) => attemptPromise((() => client.systemOne(request, options)))), "wilson": wilsonLowerBound } as const;
};

export const makeTypeSafeBindings = (config: TypeSafeClientConfig = {  }, namespace = "typesafe"): Record<string, unknown> => {
  const module = makeTypeSafeModule(config);
  return Object.fromEntries((Object.entries(module)).map(((__p0) => {
  const name = __p0[0];
  const value = __p0[1];
  return [qualifyTypesafeBinding(namespace, name), value];
})));
};

export const classifyTypesafeMember = (member: string): "network" | "pure" | "unknown" => {
  if (isNetworkTypesafeMember(member)) {
    return "network";
  }
  if (isKnownTypesafeMember(member)) {
    return "pure";
  }
  return "unknown";
};
