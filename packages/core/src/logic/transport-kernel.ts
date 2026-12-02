// Generated from specs/transport-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified zero-solver proof-kernel certificate verifier for `proof/transport` (refinement and bijection equivalence transport).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isInvariantSourceKind accepts only inductive-invariant and k-induction (proved: true, proof/valid?: true)
 * - [prove] hasReplayableRefinementFields accepts symbolic or full finite witnesses and rejects count-only refinements (proved: true, proof/valid?: true)
 * - [prove] verifyTransportCertificate accepts valid refinement and equivalence certificates and rejects forged or failing subproofs (proved: true, proof/valid?: true)
 */

import { isPlainObject, ownGet } from "@/logic/terms";

/** Unwraps a `{ proved: true, proof: { ... } }` envelope when present, returning the inner certificate record. */
export const unwrapTransportSource = (source: unknown): unknown => {
  if (!(isPlainObject(source))) {
    return source;
  }
  const inner = ownGet(source, "proof", undefined);
  if ((ownGet(source, "proved", false) === true) && isPlainObject(inner)) {
    return inner;
  }
  return source;
};

/** True when a certificate kind is a state-invariant proof class preserved backwards across stuttering-invariant refinement. */
export const isInvariantSourceKind = (kind: unknown): boolean =>
  (kind === "inductive-invariant") || (kind === "k-induction");

/** True when `value` is a non-empty array of strings. */
const isNonEmptyStringArray = (value: unknown): boolean =>
  Array.isArray(value) && (((value as unknown as readonly unknown[])).length > 0) && ((value as unknown as readonly unknown[])).every(((item: unknown) => typeof (item) === "string"));

/** True when a refinement certificate is symbolic or carries all replayable finite-state witness arrays (preventing count-only bypasses). */
export const hasReplayableRefinementFields = (ref: unknown): boolean =>
  (isPlainObject(ref)) && ((ownGet(ref, "mode", undefined) === "symbolic") || (isNonEmptyStringArray(ownGet(ref, "mappedKeys", undefined)) && Array.isArray(ownGet(ref, "initialIndices", undefined)) && Array.isArray(ownGet(ref, "edges", undefined)) && Array.isArray(ownGet(ref, "abstractInitKeys", undefined)) && Array.isArray(ownGet(ref, "abstractEdgeKeys", undefined))));

/** Verifies a refinement-mode transport certificate without invoking any solver. */
const verifyRefinementTransport = (cert: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean => {
  const claimVal = ownGet(cert, "claim", undefined);
  const sourceVal = ownGet(cert, "source", undefined);
  const ref = ownGet(cert, "refinement", undefined);
  if (!(isPlainObject(claimVal)) || !(isPlainObject(ref))) {
    return false;
  }
  const sourceInner = unwrapTransportSource(sourceVal);
  const sourceKindVal = ownGet(claimVal, "sourceKind", undefined);
  return (((ownGet(claimVal, "mode", undefined) === "refinement") && isInvariantSourceKind(sourceKindVal) && isNonEmptyStringArray(ownGet(claimVal, "abstractVars", undefined)) && isPlainObject(sourceInner) && (ownGet(sourceInner, "kind", undefined) === sourceKindVal) && (ownGet(ref, "kind", undefined) === "refinement") && (ownGet(ref, "proved", false) === true) && (ownGet(ref, "refines", false) === true) && hasReplayableRefinementFields(ref) && verifySub(sourceVal) && verifySub(ref)) as unknown as boolean);
};

/** Verifies a bijection-equivalence transport certificate by checking the source proof and both round-trip inverse proofs. */
const verifyEquivalenceTransport = (cert: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean => {
  const claimVal = ownGet(cert, "claim", undefined);
  const sourceVal = ownGet(cert, "source", undefined);
  const eq = ownGet(cert, "equivalence", undefined);
  if (!(isPlainObject(claimVal)) || !(isPlainObject(eq)) || (sourceVal === undefined)) {
    return false;
  }
  const leftInv = ownGet(eq, "leftInverse", undefined);
  const rightInv = ownGet(eq, "rightInverse", undefined);
  return (ownGet(claimVal, "mode", undefined) === "equivalence") && (leftInv !== undefined) && (rightInv !== undefined) && verifySub(sourceVal) && verifySub(leftInv) && verifySub(rightInv);
};

/** Zero-solver proof-kernel verifier for `kind: "transport"` certificates (refinement or bijection equivalence). */
export const verifyTransportCertificate = (cert: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean => {
  if (!(isPlainObject(cert)) || (ownGet(cert, "kind", undefined) !== "transport") || (ownGet(cert, "proved", false) !== true) || (ownGet(cert, "transported", false) !== true)) {
    return false;
  }
  if (ownGet(cert, "mode", undefined) === "refinement") {
    return verifyRefinementTransport(cert, verifySub);
  }
  if (ownGet(cert, "mode", undefined) === "equivalence") {
    return verifyEquivalenceTransport(cert, verifySub);
  }
  return false;
};
