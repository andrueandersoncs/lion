/**
 * Namespace qualification and exported member classification helpers for @lionlang/typesafe-ai.
 */

/** Qualifies a TypeSafe module member name under the given Lion namespace prefix. */
export const qualifyTypesafeBinding = (
  namespace: string,
  member: string
): string => `${namespace}/${member}`;

/** Returns true iff member is one of the 11 documented TypeSafe Lion module bindings. */
export const isKnownTypesafeMember = (member: string): boolean =>
  member === "symbol" ||
  member === "noul" ||
  member === "choice" ||
  member === "score" ||
  member === "system-one" ||
  member === "models" ||
  member === "abstain" ||
  member === "driftAudit" ||
  member === "graduate" ||
  member === "snapshotFallback" ||
  member === "wilson";

/** Returns true iff invoking the member performs an upstream TypeSafe HTTP network call. */
export const isNetworkTypesafeMember = (member: string): boolean =>
  member === "system-one" || member === "models";
