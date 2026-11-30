// Generated from specs/calc-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified trusted proof-kernel checker for proof/calc calculational proof chains.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] checkCalcCertificate accepts valid single-step certificates for all 5 CalcOps (proved: true, proof/valid?: true)
 * - [prove] checkCalcCertificate rejects invalid subproofs for all 5 CalcOps (proved: true, proof/valid?: true)
 * - [prove] checkCalcCertificate rejects direction reversals (< followed by > or > followed by <) (proved: true, proof/valid?: true)
 * - [prove] checkCalcCertificate rejects tampered endpoints and broken chains (proved: true, proof/valid?: true)
 */

import { type CalcOp, composeCalcOp, isValidCalcOp } from "@/logic/calc-ops";
import { isPlainObject, sameValue } from "@/logic/terms";

/** Verifies every step in a calc proof chain in a tail-recursive loop. */
const checkCalcSteps = (
  steps: readonly unknown[],
  __init_idx: number,
  __init_cur: unknown,
  __init_combined: CalcOp,
  end: unknown,
  targetOp: CalcOp,
  verifySubProof: (sub: unknown) => boolean
): boolean => {
  let idx = __init_idx;
  let cur = __init_cur;
  let combined = __init_combined;
  while (true) {
    if (idx >= steps.length) {
      return sameValue(cur, end) && combined === targetOp;
    }
    const raw = steps.at(idx);
    if (!isPlainObject(raw)) {
      return false;
    }
    if (
      !(
        Object.hasOwn(raw, "from") &&
        Object.hasOwn(raw, "to") &&
        Object.hasOwn(raw, "proof")
      )
    ) {
      return false;
    }
    const stepOp = raw.op;
    if (!isValidCalcOp(stepOp)) {
      return false;
    }
    if (!sameValue(raw.from, cur)) {
      return false;
    }
    const nextOp = composeCalcOp(combined, stepOp);
    if (nextOp === undefined) {
      return false;
    }
    if (!verifySubProof(raw.proof)) {
      return false;
    }
    const __next_idx = idx + 1;
    const __next_cur = raw.to;
    const __next_combined = nextOp;
    idx = __next_idx;
    cur = __next_cur;
    combined = __next_combined;
  }
};

/** Small trusted kernel checker for `calc` proof certificates. */
export const checkCalcCertificate = (
  cert: unknown,
  verifySubProof: (sub: unknown) => boolean
): boolean => {
  if (!isPlainObject(cert)) {
    return false;
  }
  if (cert.kind !== "calc") {
    return false;
  }
  if (!(Object.hasOwn(cert, "start") && Object.hasOwn(cert, "end"))) {
    return false;
  }
  const certOp = cert.op;
  const certSteps = cert.steps;
  if (!isValidCalcOp(certOp)) {
    return false;
  }
  if (!(Array.isArray(certSteps) && certSteps.length > 0)) {
    return false;
  }
  return checkCalcSteps(
    certSteps,
    0,
    cert.start,
    "=",
    cert.end,
    certOp,
    verifySubProof
  );
};
