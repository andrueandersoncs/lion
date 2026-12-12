// Generated from specs/envelope-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified ProofEnvelope canonical JSON key-sorting and fail-closed verification verdict kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] sortCanonicalValue agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] sortCanonicalValue produces identical sorted keys and values regardless of input key insertion order for all integers (proved: true, proof/valid?: true)
 * - [prove] selectEnvelopeHashMode routes v2 to single-pass, v1 to legacy compat, and fails closed on all other versions (proved: true, proof/valid?: true)
 * - [prove] envelopeIsValid and envelopeFailureReason agree across all fail-closed hash/signature/proof combinations (proved: true, proof/valid?: true)
 */

import { isPlainObject, ownGet } from "@/logic/terms";

/** Recursively sorts all plain-object keys in ascending lexicographic order for deterministic hashing. */
export const sortCanonicalValue = (item: unknown): unknown => {
  if (Array.isArray(item)) {
    return ((item as unknown as readonly unknown[])).map(((el: unknown) => sortCanonicalValue(el)));
  }
  if (isPlainObject(item)) {
    return (([...(Object.keys((item as unknown as Record<string, unknown>)))].sort() as unknown as readonly unknown[])).reduce<unknown>(((acc: unknown, k: unknown) => ({ ...((acc as unknown as Record<string, unknown>)), [(k as unknown as string)]: sortCanonicalValue(ownGet(item, (k as unknown as string), null)) })), {  });
  }
  return item;
};

/** Maps a ProofEnvelope format version to its canonical payload hashing mode: v2 -> v2-single-pass, v1 -> v1-compat, anything else -> unsupported. */
export const selectEnvelopeHashMode = (version: number): string => {
  if (version === 2) {
    return "v2-single-pass";
  }
  if (version === 1) {
    return "v1-compat";
  }
  return "unsupported";
};

/** Fail-closed verdict: an envelope is valid iff hashValid is true and neither signatureValid nor proofValid is false. */
export const envelopeIsValid = (hashValid: boolean, signatureValid: boolean | null, proofValid: boolean | null): boolean =>
  (hashValid === true) && (((signatureValid) === null) || (signatureValid === true)) && (((proofValid) === null) || (proofValid === true));

/** Returns the highest-priority human-readable failure reason (hash -> signature -> proof), or undefined if valid. */
export const envelopeFailureReason = (hashValid: boolean, signatureValid: boolean | null, proofValid: boolean | null): string | undefined => {
  if (hashValid !== true) {
    return "payload hash mismatch";
  }
  if (signatureValid === false) {
    return "invalid Ed25519 signature";
  }
  if (proofValid === false) {
    return "proof verification failed";
  }
  return undefined;
};
