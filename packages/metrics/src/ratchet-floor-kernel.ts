// Generated from specs/metrics/ratchet-floor-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for SHA-256 append-only shrink-only baseline intersection and invariant-floor anti-demotion policy: true set inclusion (blocking cardinality-only key-swaps), fail-closed hash/retraction guards, automatic target-preserving rename recognition, ceiling/floor monotonicity, and grandfather ceiling retirement tightening.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] tampered SHA-256 hash always fails closed as hash-mismatch across every entry kind and citation combination (proved: true, proof/valid?: true)
 * - [prove] retraction without both verified override decision and complete widened-key citations is always blocked (proved: true, proof/valid?: true)
 * - [prove] plain snapshot with any widened key (widenedCount >= 1) never passes even if override flags are set (proved: true, proof/valid?: true)
 * - [prove] override entry widening keys without both verified decision and complete citations fails closed as missing-citation (proved: true, proof/valid?: true)
 * - [prove] silent deletion of a verified invariant without target-preserving rename or cited decision always returns demoted (proved: true, proof/valid?: true)
 * - [prove] silent ceiling widening or floor lowering without a cited decision always returns widened (proved: true, proof/valid?: true)
 * - [prove] isTighterOrEqual forbids widening ceilings and lowering floors across bounded integer pairs (proved: true, proof/valid?: true)
 * - [prove] set inclusion rejects key-swap [b] vs [a] despite equal cardinality while accepting true shrinking [a] vs [a, b], and auto-rename requires matching non-empty target without weakening (proved: true, proof/valid?: true)
 */

export type RatchetDirection = "ceiling" | "floor";

export type BaselineEntryKind = "snapshot" | "override" | "retraction";

export type RatchetDecisionStatus = "ok" | "widened" | "key-swap" | "retraction-blocked" | "hash-mismatch" | "missing-citation" | "demoted";

export const RATCHET_LEDGER_VERSION: number = 1;

export const RATCHET_SHA256_HEX_LENGTH: number = 64;

/** Returns true iff currValue does not weaken prevValue in the given ratchet direction (ceiling: curr <= prev; floor: curr >= prev). */
export const isTighterOrEqual = (direction: RatchetDirection, prevValue: number, currValue: number): boolean =>
  direction === "ceiling" ? (currValue <= prevValue) : (currValue >= prevValue);

/** Verifies true set inclusion (candidateKeys subseteq accumulatedKeys), rejecting key-swaps that merely shrink cardinality. */
export const isBaselineSubset = (candidateKeys: readonly string[], accumulatedKeys: readonly string[]): boolean =>
  (candidateKeys).every(((k) => (accumulatedKeys).includes(k)));

/** Returns every key present in candidateKeys that is absent from accumulatedKeys (non-empty on any widening or key-swap). */
export const findWidenedKeys = (candidateKeys: readonly string[], accumulatedKeys: readonly string[]): readonly string[] =>
  (candidateKeys).filter(((k) => !((accumulatedKeys).includes(k))));

/** Computes oldest-first set intersection (a intersect b), retaining keys from a that remain present in b. */
export const intersectKeySets = (a: readonly string[], b: readonly string[]): readonly string[] =>
  (a).filter(((k) => (b).includes(k)));

/** Returns true iff a baseline or floor retraction carries both a verified history/notes/ override decision and explicit citations for every widened key. */
export const canRetractBaselineEntry = (hasVerifiedOverrideDecision: boolean, allWidenedKeysCited: boolean): boolean =>
  hasVerifiedOverrideDecision && allWidenedKeysCited;

/** Fail-closed transition classifier for append-only SHA-256 baseline entries: rejects hash mismatches, uncited retractions, uncited overrides, and any snapshot key widening or key-swap. */
export const classifyBaselineTransition = (kind: BaselineEntryKind, hashValid: boolean, widenedCount: number, hasVerifiedOverride: boolean, allWidenedKeysCited: boolean): RatchetDecisionStatus => {
  if (!(hashValid)) {
    return "hash-mismatch";
  }
  if (kind === "retraction") {
    if (canRetractBaselineEntry(hasVerifiedOverride, allWidenedKeysCited)) {
      return "ok";
    }
    return "retraction-blocked";
  }
  if (kind === "override") {
    if ((widenedCount > 0) && (!(hasVerifiedOverride) || !(allWidenedKeysCited))) {
      return "missing-citation";
    }
    return "ok";
  }
  if (widenedCount > 0) {
    return "key-swap";
  }
  return "ok";
};

/** Automatically recognizes a policy or ceiling rename without requiring a retirement decision iff oldTarget and newTarget are identical non-empty enforcement targets and the threshold does not weaken. */
export const canAutoRecognizeRename = (oldTarget: string, newTarget: string, direction: RatchetDirection, oldValue: number, newValue: number): boolean =>
  (((oldTarget).trim()).length > 0) && (oldTarget === newTarget) && isTighterOrEqual(direction, oldValue, newValue);

/** Fail-closed anti-demotion classifier for verified policy invariants and mutable ceilings/floors: permits tightening, target-preserving renames, and cited history/notes/ decisions while blocking silent widening or deletion. */
export const classifyFloorTransition = (wasVerified: boolean, isStillPresent: boolean, renamedWithSameTarget: boolean, tightenedOrEqual: boolean, hasCitedDecision: boolean): RatchetDecisionStatus => {
  if (!(wasVerified)) {
    return "ok";
  }
  if (isStillPresent && tightenedOrEqual) {
    return "ok";
  }
  if (!(isStillPresent) && renamedWithSameTarget && tightenedOrEqual) {
    return "ok";
  }
  if (hasCitedDecision) {
    return "ok";
  }
  if (isStillPresent && !(tightenedOrEqual)) {
    return "widened";
  }
  return "demoted";
};

/** Returns true iff retiring a grandfathered ceiling entry back to defaultCeiling strictly tightens or preserves the effective ceiling (defaultCeiling <= oldCeiling). */
export const isEffectiveCeilingTightenedOnRetirement = (oldCeiling: number, defaultCeiling: number): boolean =>
  isTighterOrEqual("ceiling", oldCeiling, defaultCeiling);
