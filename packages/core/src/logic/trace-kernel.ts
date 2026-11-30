// Generated from specs/trace-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified trusted proof-kernel checker for proof/trace runtime conformance certificates.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] traceStepBalanceValid holds for all non-negative abstract and stuttering step counts when length = a + s + 1 (proved: true, proof/valid?: true)
 * - [prove] traceStepBalanceValid rejects any trace where abstract + stuttering != length - 1 or length < 1 (proved: true, proof/valid?: true)
 * - [prove] checkTraceCertificate accepts valid traces and rejects unproved, empty, or unbalanced certificates (proved: true, proof/valid?: true)
 */

import { isPlainObject } from "@/logic/terms";

/** Whether a value is a non-negative integer. */
export const isNonNegInt = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && Number.isInteger(v) && v >= 0;

/** Arithmetic invariant: abstractSteps + stutteringSteps === length - 1 === actionCount with length >= 1. */
export const traceStepBalanceValid = (
  length: number,
  abstractSteps: number,
  stutteringSteps: number,
  actionCount: number
): boolean =>
  length >= 1 &&
  abstractSteps >= 0 &&
  stutteringSteps >= 0 &&
  actionCount === length - 1 &&
  abstractSteps + stutteringSteps === length - 1;

/** Trusted kernel verifier for `kind: "trace"` certificates. */
export const checkTraceCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false;
  }
  if (cert.kind !== "trace") {
    return false;
  }
  if (cert.proved !== true) {
    return false;
  }
  const len = cert.length;
  const absSteps = cert.abstractSteps;
  const stutSteps = cert.stutteringSteps;
  const actions = cert.matchedActions;
  if (!isNonNegInt(len)) {
    return false;
  }
  if (!isNonNegInt(absSteps)) {
    return false;
  }
  if (!isNonNegInt(stutSteps)) {
    return false;
  }
  if (!Array.isArray(actions)) {
    return false;
  }
  if (!actions.every((a) => typeof a === "string")) {
    return false;
  }
  return traceStepBalanceValid(len, absSteps, stutSteps, actions.length);
};
