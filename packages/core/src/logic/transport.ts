// Generated from specs/transport.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Univalent proof transport (`proof/transport`): lifts verified invariant certificates across `proof/refines` and verified bijections into zero-solver kernel-checked transport certificates.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { dischargeObligation, optionsObjectError } from "@/logic/bmc";
import type { LogicDatabase } from "@/logic/database";
import { Model } from "@/logic/model";
import { verifyProof } from "@/logic/proof";
import { DeferredCall, isPlainObject, LogicForm, LogicVariable } from "@/logic/terms";
import { hasReplayableRefinementFields, isInvariantSourceKind, unwrapTransportSource } from "@/logic/transport-kernel";
import type { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluationError } from "@/types/evaluation";

const mappedKeyHasVars = (rawKey: string, vars: readonly string[]): boolean => {
  try {
    const parsed = JSON.parse(rawKey);
    return isPlainObject(parsed) && vars.every(((v) => Object.hasOwn(parsed, v)));
  } catch (error) {
    return false;
  }
};

const transportViaRefinement = (source: unknown, refinement: unknown): Effect.Effect<Record<string, unknown>, EvaluationError> => {
  const inner = unwrapTransportSource(source);
  if (!(isPlainObject(inner)) || !(isInvariantSourceKind(inner.kind))) {
    return logicError("proof/transport refinement mode requires an inductive-invariant or k-induction source certificate.");
  }
  if (!(isPlainObject(refinement)) || (refinement.kind !== "refinement") || (refinement.proved !== true) || (refinement.refines !== true) || !(verifyProof(refinement)) || !(hasReplayableRefinementFields(refinement))) {
    return logicError("proof/transport requires a valid replayable or symbolic proof/refines certificate.");
  }
  const claim = inner.claim;
  const abstractVars = isPlainObject(claim) && Array.isArray(claim.vars) ? (claim.vars as readonly string[]) : [];
  if (abstractVars.length === 0) {
    return logicError("proof/transport source invariant certificate must declare non-empty claim.vars.");
  }
  if (refinement.mode !== "symbolic") {
    const mappedKeys = refinement.mappedKeys as readonly string[];
    if (!(mappedKeys.every(((k) => mappedKeyHasVars(k, abstractVars))))) {
      return logicError("proof/transport refinement mapped abstract states do not match the source invariant variables.");
    }
  }
  return Effect.succeed({ "claim": { abstractVars, "mode": "refinement", "sourceKind": inner.kind }, "kind": "transport", "mode": "refinement", "proved": true, refinement, source, "transported": true });
};

const dischargeRoundTrip = (model: Model, varName: string, schema: unknown, first: unknown, second: unknown) => {
  const v = new LogicVariable(varName);
  const premise = new LogicForm("schema/fits?", [v, schema]);
  const inner = new DeferredCall(first, "first", [v]);
  const outer = new DeferredCall(second, "second", [inner]);
  const conclusion = new LogicForm("=", [outer, v]);
  return dischargeObligation(model, [varName], [premise], conclusion);
};

const makeEquivalenceCert = (source: unknown, sourceKind: string, leftInverse: unknown, rightInverse: unknown): Record<string, unknown> =>
  ({ "claim": { "mode": "equivalence", sourceKind }, "equivalence": { leftInverse, rightInverse }, "kind": "transport", "mode": "equivalence", "proved": true, source, "transported": true });

const makeEquivalenceFailure = (phase: string, counterexample: unknown): Record<string, unknown> =>
  ({ counterexample, "kind": "transport", "mode": "equivalence", phase, "proved": false, "transported": false });

const transportPreProvedEquivalence = (source: unknown, sourceKind: string, leftInverse: unknown, rightInverse: unknown): Effect.Effect<Record<string, unknown>, EvaluationError> =>
  verifyProof(leftInverse) && verifyProof(rightInverse) ? Effect.succeed(makeEquivalenceCert(source, sourceKind, leftInverse, rightInverse)) : logicError("proof/transport pre-proved equivalence requires valid leftInverse and rightInverse certificates.");

const transportViaEquivalence = (database: LogicDatabase, source: unknown, eqSpec: unknown): Effect.Effect<Record<string, unknown>, EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
  if (!(isPlainObject(eqSpec))) {
    return yield* logicError("proof/transport equivalence option must be a specification object.");
  }
  const sourceInner = unwrapTransportSource(source);
  const sourceKind = isPlainObject(sourceInner) && ((typeof sourceInner.kind) === "string") ? sourceInner.kind : "proof";
  if ((eqSpec.leftInverse !== undefined) && (eqSpec.rightInverse !== undefined)) {
    return yield* transportPreProvedEquivalence(source, sourceKind, eqSpec.leftInverse, eqSpec.rightInverse);
  }
  if ((eqSpec.domain === undefined) || (eqSpec.codomain === undefined) || ((typeof eqSpec.to) !== "function") || ((typeof eqSpec.from) !== "function")) {
    return yield* logicError("proof/transport equivalence expects domain, codomain, to, and from functions.");
  }
  const model = new Model(database.facts, database.rules);
  const leftRes = yield* dischargeRoundTrip(model, "a", eqSpec.domain, eqSpec.to, eqSpec.from);
  if (!(leftRes.proved) || (leftRes.proof === undefined)) {
    return makeEquivalenceFailure("left-inverse", leftRes.counterexample);
  }
  const rightRes = yield* dischargeRoundTrip(model, "b", eqSpec.codomain, eqSpec.from, eqSpec.to);
  if (!(rightRes.proved) || (rightRes.proof === undefined)) {
    return makeEquivalenceFailure("right-inverse", rightRes.counterexample);
  }
  return makeEquivalenceCert(source, sourceKind, leftRes.proof, rightRes.proof);
});

/** Evaluates `proof/transport` in Lion, lifting a valid source certificate across a verified `proof/refines` certificate or a symbolically certified bijection. */
export const proveTransport = (database: LogicDatabase, spec: unknown): Effect.Effect<Record<string, unknown>, EvaluationError, LionEnvironmentService> => {
  if (!(isPlainObject(spec))) {
    return optionsObjectError("proof/transport", spec);
  }
  const source = spec.source ?? spec.invariant;
  if (!(verifyProof(source))) {
    return logicError("proof/transport requires a valid source proof certificate.");
  }
  if (spec.refinement !== undefined) {
    return transportViaRefinement(source, spec.refinement);
  }
  if (spec.equivalence !== undefined) {
    return transportViaEquivalence(database, source, spec.equivalence);
  }
  return logicError("proof/transport expects either a \"refinement\" or an \"equivalence\" option.");
};
