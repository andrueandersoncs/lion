// Generated from specs/invariant-cert-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified BMC, inductive-invariant, and k-induction proof-kernel certificate verifiers.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] verifyInductiveInvariantCertificate accepts valid initiation + consecution and rejects missing required safety/action proofs (proved: true, proof/valid?: true)
 * - [prove] verifyBmcCertificate rejects negative depth for all integers d < 0 and enforces step count and claim depth (proved: true, proof/valid?: true)
 * - [prove] verifyKInductionCertificate rejects k < 1 for all integers k and verifies base + consecution + claim.k (proved: true, proof/valid?: true)
 */

import { isPlainObject, ownGet } from "@/logic/terms";

/** Verifies an optional proof sub-field: if absent, succeeds iff not required; if present, verifies it. */
const verifyOptionalField = (
  rec: Record<string, unknown>,
  key: string,
  required: boolean,
  verifySub: (sub: unknown) => boolean
): boolean => {
  const val = ownGet(rec, key, undefined);
  if (val === undefined) {
    return !required;
  }
  return verifySub(val);
};

/** Verifies an optional per-action proof map and checks coverage against any declared claim actions. */
const verifyActionProofsMap = (
  actionProofs: unknown,
  claim: unknown,
  verifySub: (sub: unknown) => boolean
): boolean => {
  if (actionProofs === undefined) {
    return true;
  }
  if (!isPlainObject(actionProofs)) {
    return false;
  }
  const vals = Object.values(
    actionProofs as unknown as Record<string, unknown>
  );
  if (vals.length === 0 || !vals.every((p: unknown) => verifySub(p))) {
    return false;
  }
  if (
    claim === undefined ||
    !Array.isArray(ownGet(claim, "actions", undefined))
  ) {
    return true;
  }
  return (ownGet(claim, "actions", []) as unknown as readonly unknown[]).every(
    (a: unknown) =>
      typeof a === "string" &&
      Object.hasOwn(
        actionProofs as unknown as Record<string, unknown>,
        a as unknown as string
      )
  );
};

/** Verifies optional safety, actionProperty, deadlock, and actionProofs obligations on invariant/k-induction certificates. */
const verifyInvariantExtras = (
  cert: Record<string, unknown>,
  verifySub: (sub: unknown) => boolean
): boolean => {
  const rawClaim = ownGet(cert, "claim", undefined);
  const claimObj = isPlainObject(rawClaim) ? rawClaim : undefined;
  const hasProp =
    claimObj !== undefined && ownGet(claimObj, "hasProperty", false) === true;
  const hasAct =
    claimObj !== undefined &&
    ownGet(claimObj, "hasActionProperty", false) === true;
  const hasDead =
    claimObj !== undefined && ownGet(claimObj, "hasDeadlock", false) === true;
  return (
    verifyOptionalField(cert, "safety", hasProp, verifySub) &&
    verifyOptionalField(cert, "actionProperty", hasAct, verifySub) &&
    verifyOptionalField(cert, "deadlock", hasDead, verifySub) &&
    verifyActionProofsMap(
      ownGet(cert, "actionProofs", undefined),
      claimObj,
      verifySub
    )
  );
};

/** Verifies one BMC unrolling step at depth `idx`. */
const verifyBmcStepAt = (
  step: unknown,
  idx: number,
  claimObj: unknown,
  verifySub: (sub: unknown) => boolean
): boolean => {
  if (
    !isPlainObject(step) ||
    ownGet(step, "depth", -1) !== idx ||
    !verifySub(ownGet(step, "proof", undefined))
  ) {
    return false;
  }
  const reqAct =
    claimObj !== undefined &&
    ownGet(claimObj, "hasActionProperty", false) === true &&
    idx > 0;
  const reqTrace =
    claimObj !== undefined &&
    ownGet(claimObj, "hasTraceInvariant", false) === true;
  const reqDead =
    claimObj !== undefined && ownGet(claimObj, "hasDeadlock", false) === true;
  return (
    verifyOptionalField(
      step as unknown as Record<string, unknown>,
      "actionProperty",
      reqAct,
      verifySub
    ) &&
    verifyOptionalField(
      step as unknown as Record<string, unknown>,
      "traceInvariant",
      reqTrace,
      verifySub
    ) &&
    verifyOptionalField(
      step as unknown as Record<string, unknown>,
      "deadlock",
      reqDead,
      verifySub
    )
  );
};

/** Tail-recursively verifies all BMC unrolling steps 0..depth. */
const verifyBmcStepsLoop = (
  steps: unknown,
  __init_idx: number,
  claimObj: unknown,
  verifySub: (sub: unknown) => boolean
): boolean => {
  let idx = __init_idx;
  while (true) {
    if (idx >= (steps as unknown as readonly unknown[]).length) {
      return true;
    }
    if (
      !verifyBmcStepAt(
        (steps as unknown as readonly unknown[]).at(idx) ?? undefined,
        idx,
        claimObj,
        verifySub
      )
    ) {
      return false;
    }
    idx += 1;
  }
};

/** Trusted kernel verifier for `kind: "bmc"` bounded model-checking certificates. */
export const verifyBmcCertificate = (
  cert: Record<string, unknown>,
  verifySub: (sub: unknown) => boolean
): boolean => {
  const dVal = ownGet(cert, "depth", -1);
  const stepList = ownGet(cert, "steps", undefined);
  if (
    !(
      typeof dVal === "number" &&
      Number.isFinite(dVal) &&
      Number.isInteger(dVal) &&
      (dVal as unknown as number) >= 0 &&
      Array.isArray(stepList) &&
      (stepList as unknown as readonly unknown[]).length ===
        (dVal as unknown as number) + 1
    )
  ) {
    return false;
  }
  const rawClaim = ownGet(cert, "claim", undefined);
  const claimObj = isPlainObject(rawClaim) ? rawClaim : undefined;
  if (claimObj !== undefined && ownGet(claimObj, "depth", -1) !== dVal) {
    return false;
  }
  return verifyBmcStepsLoop(stepList, 0, claimObj, verifySub);
};

/** Trusted kernel verifier for `kind: "inductive-invariant"` certificates. */
export const verifyInductiveInvariantCertificate = (
  cert: Record<string, unknown>,
  verifySub: (sub: unknown) => boolean
): boolean =>
  verifySub(ownGet(cert, "initiation", undefined)) &&
  verifySub(ownGet(cert, "consecution", undefined)) &&
  verifyInvariantExtras(cert, verifySub);

/** Tail-recursively verifies all k-induction base steps 0..k-1. */
const verifyKBaseLoop = (
  baseSteps: unknown,
  __init_idx: number,
  verifySub: (sub: unknown) => boolean
): boolean => {
  let idx = __init_idx;
  while (true) {
    if (idx >= (baseSteps as unknown as readonly unknown[]).length) {
      return true;
    }
    const step =
      (baseSteps as unknown as readonly unknown[]).at(idx) ?? undefined;
    if (
      !isPlainObject(step) ||
      ownGet(step, "depth", -1) !== idx ||
      !verifySub(ownGet(step, "proof", undefined))
    ) {
      return false;
    }
    idx += 1;
  }
};

/** Trusted kernel verifier for `kind: "k-induction"` certificates. */
export const verifyKInductionCertificate = (
  cert: Record<string, unknown>,
  verifySub: (sub: unknown) => boolean
): boolean => {
  const kVal = ownGet(cert, "k", 0);
  const baseSteps = ownGet(cert, "base", undefined);
  if (
    !(
      typeof kVal === "number" &&
      Number.isFinite(kVal) &&
      Number.isInteger(kVal) &&
      (kVal as unknown as number) >= 1 &&
      Array.isArray(baseSteps) &&
      (baseSteps as unknown as readonly unknown[]).length === kVal
    )
  ) {
    return false;
  }
  const rawClaim = ownGet(cert, "claim", undefined);
  const claimObj = isPlainObject(rawClaim) ? rawClaim : undefined;
  if (claimObj !== undefined && ownGet(claimObj, "k", 0) !== kVal) {
    return false;
  }
  return (
    verifyKBaseLoop(baseSteps, 0, verifySub) &&
    verifySub(ownGet(cert, "consecution", undefined)) &&
    verifyInvariantExtras(cert, verifySub)
  );
};
