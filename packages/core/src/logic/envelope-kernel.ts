// Generated from specs/envelope-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified ProofEnvelope canonical JSON key-sorting and fail-closed verification verdict kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] sortCanonicalValue produces identical sorted keys and values regardless of input key insertion order for all integers (proved: true, proof/valid?: true)
 * - [prove] envelopeIsValid and envelopeFailureReason agree across all fail-closed hash/signature/proof combinations (proved: true, proof/valid?: true)
 */

import { isPlainObject } from "@/logic/terms";

const __get = (o: unknown, k: string, fb: unknown): unknown =>
  Object.hasOwn(o as Record<string, unknown>, k)
    ? (o as Record<string, unknown>)[k]
    : fb;

/** Recursively sorts all plain-object keys in ascending lexicographic order for deterministic hashing. */
export const sortCanonicalValue = (item: unknown): unknown => {
  if (Array.isArray(item)) {
    return (item as unknown as readonly unknown[]).map((el: unknown) =>
      sortCanonicalValue(el)
    );
  }
  if (isPlainObject(item)) {
    return (
      [
        ...Object.keys(item as unknown as Record<string, unknown>),
      ].sort() as unknown as readonly unknown[]
    ).reduce<unknown>(
      (acc: unknown, k: unknown) => ({
        ...(acc as unknown as Record<string, unknown>),
        [k as unknown as string]: sortCanonicalValue(
          __get(item, k as unknown as string, null)
        ),
      }),
      {}
    );
  }
  return item;
};

/** Fail-closed verdict: an envelope is valid iff hashValid is true and neither signatureValid nor proofValid is false. */
export const envelopeIsValid = (
  hashValid: boolean,
  signatureValid: boolean | null,
  proofValid: boolean | null
): boolean =>
  (hashValid === true &&
    (signatureValid === null || signatureValid === true) &&
    (proofValid === null || proofValid === true)) as unknown as boolean;

/** Returns the highest-priority human-readable failure reason (hash -> signature -> proof), or undefined if valid. */
export const envelopeFailureReason = (
  hashValid: boolean,
  signatureValid: boolean | null,
  proofValid: boolean | null
): string | undefined => {
  if (hashValid !== true) {
    return "Payload hash mismatch (envelope was modified)." as unknown as
      | string
      | undefined;
  }
  if (signatureValid === false) {
    return "Invalid or untrusted Ed25519 signature." as unknown as
      | string
      | undefined;
  }
  if (proofValid === false) {
    return "Attached proof failed trusted kernel verification." as unknown as
      | string
      | undefined;
  }
  return undefined as unknown as string | undefined;
};
