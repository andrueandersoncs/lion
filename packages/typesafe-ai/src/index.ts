/**
 * `@lionlang/typesafe-ai` — TypeSafe AI / Jev SDK bindings, Understudy
 * shadow-distillation proxy, and 5-in-1 `@lionlang/core` algebraic-effect bridge.
 */

import {
  createShadowSystemOneProxy,
  exportGraduatedLionRules,
  predictStudent,
  type ShadowSystemOneOptions,
  type ShadowSystemOneProxy,
  wilsonLowerBound,
} from "./shadow-proxy.ts";

export {
  isKnownTypesafeMember,
  isNetworkTypesafeMember,
  qualifyTypesafeBinding,
} from "./binding-kernel.ts";
export {
  type AsyncEffectHandler,
  type AsyncEffectStep,
  jsonToVal,
  makeTypeSafeKernelBindings,
  makeTypeSafeKernelHandler,
  type RunWithTypeSafeEffectsOptions,
  runWithTypeSafeEffects,
  type TypeSafeEffectSource,
  type TypeSafeKernelHandler,
  type TypeSafeKernelHandlerOptions,
  valToJson,
} from "./kernel.ts";
export {
  classifyTypesafeMember,
  makeTypeSafeBindings,
  makeTypeSafeModule,
  type TypeSafeBindings,
  type TypeSafeModule,
} from "./module.ts";
export {
  canonicalShadowKey,
  createShadowSystemOneProxy,
  DEFAULT_AUDIT_RATE,
  DEFAULT_DEMOTION_WINDOW,
  DEFAULT_MAX_DISAGREEMENTS,
  DEFAULT_MIN_CONFIDENCE,
  DEFAULT_MIN_SAMPLES,
  DEFAULT_WILSON_FLOOR,
  type ExactRuleEntry,
  exportGraduatedLionRules,
  loadGraduatedRules,
  predictStudent,
  type ShadowDecisionResult,
  type ShadowProxyMode,
  type ShadowProxyStatus,
  type ShadowRouteKind,
  type ShadowSnapshot,
  type ShadowStudentPrediction,
  type ShadowSystemOneOptions,
  type ShadowSystemOneProxy,
  wilsonLowerBound,
} from "./shadow-proxy.ts";

export * from "./uncertainty.ts";

export const exportShadowLionRules = exportGraduatedLionRules;

export const predictShadowStudent = predictStudent;

export const createUnderstudyProxy = (
  options: ShadowSystemOneOptions
): ShadowSystemOneProxy => createShadowSystemOneProxy(options);

export const wilson = (successes: number, total: number, z = 1.96): number =>
  wilsonLowerBound(successes, total, z);
