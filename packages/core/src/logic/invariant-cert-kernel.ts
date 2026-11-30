// Generated from specs/invariant-cert-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified BMC, inductive-invariant, and k-induction proof-kernel certificate verifiers.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] verifyInductiveInvariantCertificate accepts valid initiation + consecution and rejects missing required safety/action proofs (proved: true, proof/valid?: true)
 * - [prove] verifyBmcCertificate rejects negative depth for all integers d < 0 and enforces step count and claim depth (proved: true, proof/valid?: true)
 * - [prove] verifyKInductionCertificate rejects k < 1 for all integers k and verifies base + consecution + claim.k (proved: true, proof/valid?: true)
 */

import { isPlainObject } from "@/logic/terms";

const __get = (o: unknown, k: string, fb: unknown): unknown =>
  Object.hasOwn(o as Record<string, unknown>, k)
    ? (o as Record<string, unknown>)[k]
    : fb;

/** Verifies an optional proof sub-field: if absent, succeeds iff not required; if present, verifies it. */
const verifyOptionalField = (
  rec: Record<string, unknown>,
  key: string,
  required: boolean,
  verifySub: (sub: unknown) => boolean
): boolean => {
  const val = __get(rec, key as unknown as string, undefined);
  if (val === undefined) {
    return !required as unknown as boolean;
  }
  return verifySub(val) as unknown as boolean;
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
  if (
    (vals as unknown as readonly unknown[]).length === 0 ||
    !(vals as unknown as readonly unknown[]).every((p: unknown) => verifySub(p))
  ) {
    return false;
  }
  if (
    claim === undefined ||
    !Array.isArray(__get(claim, "actions", undefined))
  ) {
    return true;
  }
  return (__get(claim, "actions", []) as unknown as readonly unknown[]).every(
    (a: unknown) =>
      typeof a === "string" &&
      Object.hasOwn(
        actionProofs as unknown as Record<string, unknown>,
        a as unknown as string
      )
  ) as unknown as boolean;
};

/** Verifies optional safety, actionProperty, deadlock, and actionProofs obligations on invariant/k-induction certificates. */
const verifyInvariantExtras = (
  cert: Record<string, unknown>,
  verifySub: (sub: unknown) => boolean
): boolean => {
  const rawClaim = __get(cert, "claim", undefined);
  const claimObj = isPlainObject(rawClaim) ? rawClaim : undefined;
  const hasProp =
    claimObj !== undefined && __get(claimObj, "hasProperty", false) === true;
  const hasAct =
    claimObj !== undefined &&
    __get(claimObj, "hasActionProperty", false) === true;
  const hasDead =
    claimObj !== undefined && __get(claimObj, "hasDeadlock", false) === true;
  return (verifyOptionalField(cert, "safety", hasProp, verifySub) &&
    verifyOptionalField(cert, "actionProperty", hasAct, verifySub) &&
    verifyOptionalField(cert, "deadlock", hasDead, verifySub) &&
    verifyActionProofsMap(
      __get(cert, "actionProofs", undefined),
      claimObj,
      verifySub
    )) as unknown as boolean;
};

/** Verifies one BMC unrolling step at depth `idx`. */
const verifyBmcStepAt = (
  step: unknown,
  idx: number,
  claimObj: unknown,
  verifySub: (sub: unknown) => boolean
): boolean => {
  if (!isPlainObject(step)) {
    return false;
  }
  if (__get(step, "depth", -1) !== idx) {
    return false;
  }
  if (!verifySub(__get(step, "proof", undefined))) {
    return false;
  }
  const reqAct =
    claimObj !== undefined &&
    __get(claimObj, "hasActionProperty", false) === true &&
    (idx as unknown as number) > 0;
  const reqTrace =
    claimObj !== undefined &&
    __get(claimObj, "hasTraceInvariant", false) === true;
  const reqDead =
    claimObj !== undefined && __get(claimObj, "hasDeadlock", false) === true;
  return (verifyOptionalField(step, "actionProperty", reqAct, verifySub) &&
    verifyOptionalField(step, "traceInvariant", reqTrace, verifySub) &&
    verifyOptionalField(
      step,
      "deadlock",
      reqDead,
      verifySub
    )) as unknown as boolean;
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
    if (
      (idx as unknown as number) >=
      (steps as unknown as readonly unknown[]).length
    ) {
      return true;
    }
    if (
      !verifyBmcStepAt(
        (steps as unknown as readonly unknown[]).at(idx as unknown as number) ??
          undefined,
        idx,
        claimObj,
        verifySub
      )
    ) {
      return false;
    }
    const __next_idx = (idx as unknown as number) + 1;
    idx = __next_idx;
  }
};

/** Trusted kernel verifier for `kind: "bmc"` bounded model-checking certificates. */
export const verifyBmcCertificate = (
  cert: Record<string, unknown>,
  verifySub: (sub: unknown) => boolean
): boolean => {
  const dVal = __get(cert, "depth", -1);
  const stepList = __get(cert, "steps", undefined);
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
  const rawClaim = __get(cert, "claim", undefined);
  const claimObj = isPlainObject(rawClaim) ? rawClaim : undefined;
  if (claimObj !== undefined && __get(claimObj, "depth", -1) !== dVal) {
    return false;
  }
  return verifyBmcStepsLoop(
    stepList,
    0,
    claimObj,
    verifySub
  ) as unknown as boolean;
};

/** Trusted kernel verifier for `kind: "inductive-invariant"` certificates. */
export const verifyInductiveInvariantCertificate = (
  cert: Record<string, unknown>,
  verifySub: (sub: unknown) => boolean
): boolean =>
  (verifySub(__get(cert, "initiation", undefined)) &&
    verifySub(__get(cert, "consecution", undefined)) &&
    verifyInvariantExtras(cert, verifySub)) as unknown as boolean;

/** Tail-recursively verifies all k-induction base steps 0..k-1. */
const verifyKBaseLoop = (
  baseSteps: unknown,
  __init_idx: number,
  verifySub: (sub: unknown) => boolean
): boolean => {
  let idx = __init_idx;
  while (true) {
    if (
      (idx as unknown as number) >=
      (baseSteps as unknown as readonly unknown[]).length
    ) {
      return true;
    }
    const step =
      (baseSteps as unknown as readonly unknown[]).at(
        idx as unknown as number
      ) ?? undefined;
    if (
      !isPlainObject(step) ||
      __get(step, "depth", -1) !== idx ||
      !verifySub(__get(step, "proof", undefined))
    ) {
      return false;
    }
    const __next_idx = (idx as unknown as number) + 1;
    idx = __next_idx;
  }
};

/** Trusted kernel verifier for `kind: "k-induction"` certificates. */
export const verifyKInductionCertificate = (
  cert: Record<string, unknown>,
  verifySub: (sub: unknown) => boolean
): boolean => {
  const kVal = __get(cert, "k", 0);
  const baseSteps = __get(cert, "base", undefined);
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
  const rawClaim = __get(cert, "claim", undefined);
  const claimObj = isPlainObject(rawClaim) ? rawClaim : undefined;
  if (claimObj !== undefined && __get(claimObj, "k", 0) !== kVal) {
    return false;
  }
  return (verifyKBaseLoop(baseSteps, 0, verifySub) &&
    verifySub(__get(cert, "consecution", undefined)) &&
    verifyInvariantExtras(cert, verifySub)) as unknown as boolean;
};
