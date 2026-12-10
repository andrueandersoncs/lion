/**
 * Univalent proof transport (`proof/transport`): lifts verified invariant certificates across `proof/refines` and verified bijections into zero-solver kernel-checked transport certificates.
 */

import { Effect } from "effect";
import { dischargeObligation } from "@/logic/bmc";
import type { LogicDatabase } from "@/logic/database";
import { Model } from "@/logic/model";
import { verifyProof } from "@/logic/proof";
import { unwrapInnerProof } from "@/logic/proof-kernel";
import { proofSpecLogicError } from "@/logic/solver";
import {
  DeferredCall,
  isPlainObject,
  LogicForm,
  LogicVariable,
} from "@/logic/terms";
import { optionsObjectError } from "@/logic/transition-spec";
import {
  hasReplayableRefinementFields,
  isInvariantSourceKind,
} from "@/logic/transport-kernel";
import type { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluationError } from "@/types/evaluation";

const transportError = (
  subject: string,
  detail: string
): Effect.Effect<never, EvaluationError> =>
  Effect.fail(proofSpecLogicError("proof/transport", subject, detail));

const mappedKeyHasVars = (rawKey: string, vars: readonly string[]): boolean => {
  try {
    const parsed = JSON.parse(rawKey);
    return isPlainObject(parsed) && vars.every((v) => Object.hasOwn(parsed, v));
  } catch (_error) {
    return false;
  }
};

const transportViaRefinement = (
  source: unknown,
  refinement: unknown
): Effect.Effect<Record<string, unknown>, EvaluationError> => {
  const inner = unwrapInnerProof(source);
  if (!(isPlainObject(inner) && isInvariantSourceKind(inner.kind))) {
    return transportError("refinement mode", "requires invariant source");
  }
  if (
    !isPlainObject(refinement) ||
    refinement.kind !== "refinement" ||
    refinement.proved !== true ||
    refinement.refines !== true ||
    !verifyProof(refinement) ||
    !hasReplayableRefinementFields(refinement)
  ) {
    return transportError("refinement", "requires valid proof/refines");
  }
  const claim = inner.claim;
  const abstractVars =
    isPlainObject(claim) && Array.isArray(claim.vars)
      ? (claim.vars as readonly string[])
      : [];
  if (abstractVars.length === 0) {
    return transportError("source invariant", "requires non-empty claim.vars");
  }
  if (refinement.mode !== "symbolic") {
    const mappedKeys = refinement.mappedKeys as readonly string[];
    if (!mappedKeys.every((k) => mappedKeyHasVars(k, abstractVars))) {
      return transportError("refinement states", "mismatch invariant vars");
    }
  }
  return Effect.succeed({
    claim: { abstractVars, mode: "refinement", sourceKind: inner.kind },
    kind: "transport",
    mode: "refinement",
    proved: true,
    refinement,
    source,
    transported: true,
  });
};

const dischargeRoundTrip = (
  model: Model,
  varName: string,
  schema: unknown,
  first: unknown,
  second: unknown
) => {
  const v = new LogicVariable(varName);
  const premise = new LogicForm("schema/fits?", [v, schema]);
  const inner = new DeferredCall(first, "first", [v]);
  const outer = new DeferredCall(second, "second", [inner]);
  const conclusion = new LogicForm("=", [outer, v]);
  return dischargeObligation(model, [varName], [premise], conclusion);
};

const makeEquivalenceCert = (
  source: unknown,
  sourceKind: string,
  leftInverse: unknown,
  rightInverse: unknown
): Record<string, unknown> => ({
  claim: { mode: "equivalence", sourceKind },
  equivalence: { leftInverse, rightInverse },
  kind: "transport",
  mode: "equivalence",
  proved: true,
  source,
  transported: true,
});

const makeEquivalenceFailure = (
  phase: string,
  counterexample: unknown
): Record<string, unknown> => ({
  counterexample,
  kind: "transport",
  mode: "equivalence",
  phase,
  proved: false,
  transported: false,
});

const transportPreProvedEquivalence = (
  source: unknown,
  sourceKind: string,
  leftInverse: unknown,
  rightInverse: unknown
): Effect.Effect<Record<string, unknown>, EvaluationError> =>
  verifyProof(leftInverse) && verifyProof(rightInverse)
    ? Effect.succeed(
        makeEquivalenceCert(source, sourceKind, leftInverse, rightInverse)
      )
    : transportError("pre-proved equivalence", "requires valid inverses");

const transportViaEquivalence = (
  database: LogicDatabase,
  source: unknown,
  eqSpec: unknown
): Effect.Effect<
  Record<string, unknown>,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    if (!isPlainObject(eqSpec)) {
      return yield* transportError(
        "equivalence option",
        "requires spec object"
      );
    }
    const sourceInner = unwrapInnerProof(source);
    const sourceKind =
      isPlainObject(sourceInner) && typeof sourceInner.kind === "string"
        ? sourceInner.kind
        : "proof";
    if (eqSpec.leftInverse !== undefined && eqSpec.rightInverse !== undefined) {
      return yield* transportPreProvedEquivalence(
        source,
        sourceKind,
        eqSpec.leftInverse,
        eqSpec.rightInverse
      );
    }
    if (
      eqSpec.domain === undefined ||
      eqSpec.codomain === undefined ||
      typeof eqSpec.to !== "function" ||
      typeof eqSpec.from !== "function"
    ) {
      return yield* transportError(
        "equivalence",
        "expects domain/codomain/to/from"
      );
    }
    const model = new Model(database.facts, database.rules);
    const leftRes = yield* dischargeRoundTrip(
      model,
      "a",
      eqSpec.domain,
      eqSpec.to,
      eqSpec.from
    );
    if (!leftRes.proved || leftRes.proof === undefined) {
      return makeEquivalenceFailure("left-inverse", leftRes.counterexample);
    }
    const rightRes = yield* dischargeRoundTrip(
      model,
      "b",
      eqSpec.codomain,
      eqSpec.from,
      eqSpec.to
    );
    if (!rightRes.proved || rightRes.proof === undefined) {
      return makeEquivalenceFailure("right-inverse", rightRes.counterexample);
    }
    return makeEquivalenceCert(
      source,
      sourceKind,
      leftRes.proof,
      rightRes.proof
    );
  });

/** Evaluates `proof/transport` in Lion, lifting a valid source certificate across a verified `proof/refines` certificate or a symbolically certified bijection. */
export const proveTransport = (
  database: LogicDatabase,
  spec: unknown
): Effect.Effect<
  Record<string, unknown>,
  EvaluationError,
  LionEnvironmentService
> => {
  if (!isPlainObject(spec)) {
    return optionsObjectError("proof/transport", spec);
  }
  const source = spec.source ?? spec.invariant;
  if (!verifyProof(source)) {
    return transportError("source", "requires valid certificate");
  }
  if (spec.refinement !== undefined) {
    return transportViaRefinement(source, spec.refinement);
  }
  if (spec.equivalence !== undefined) {
    return transportViaEquivalence(database, source, spec.equivalence);
  }
  return transportError("options", "expects refinement/equivalence");
};
