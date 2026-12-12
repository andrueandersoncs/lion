// Generated from specs/typesafe-ai/binding-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified namespace qualification and exported member classification kernel for @lionlang/typesafe-ai.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isKnownTypesafeMember agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isNetworkTypesafeMember agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] qualifyTypesafeBinding formats namespace/member deterministically (proved: true, proof/valid?: true)
 * - [prove] every network TypeSafe member is also a known TypeSafe member (proved: true, proof/valid?: true)
 * - [prove] pure prompt builders (noul, choice, score) are never classified as network calls (proved: true, proof/valid?: true)
 */

/** Qualifies a TypeSafe module member name under the given Lion namespace prefix. */
export const qualifyTypesafeBinding = (namespace: string, member: string): string =>
  `${namespace}${"/"}${member}`;

/** Returns true iff member is one of the 11 documented TypeSafe Lion module bindings. */
export const isKnownTypesafeMember = (member: string): boolean =>
  (member === "symbol") || (member === "noul") || (member === "choice") || (member === "score") || (member === "system-one") || (member === "models") || (member === "abstain") || (member === "driftAudit") || (member === "graduate") || (member === "snapshotFallback") || (member === "wilson");

/** Returns true iff invoking the member performs an upstream TypeSafe HTTP network call. */
export const isNetworkTypesafeMember = (member: string): boolean =>
  (member === "system-one") || (member === "models");
