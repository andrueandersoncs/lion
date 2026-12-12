// Generated from specs/event-sourcing-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified capability-mediated EventSourcing transition determinism gate, coupled recoverKeepLog rollback semantics, versioned event schema guard, and periodic snapshot cadence kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isValidSnapshotInterval agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldEmitEventSnapshot agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] Cartesian transition gate rejects every markov and linear op while permitting pure deterministic ops (proved: true, proof/valid?: true)
 * - [prove] Coupled rollback restores event state iff keepLog is false so recoverKeepLog preserves state-log consistency (proved: true, proof/valid?: true)
 * - [prove] Versioned event schema guard admits iff minVersion <= version <= maxVersion for all integers (proved: true, proof/valid?: true)
 * - [invariant] EventSourcing state-equals-log inductive invariant holds across writeEvent, aborted transition, recoverKeepLog, checkpoint, and full rollback (proved: true, proof/valid?: true)
 */

import { classifyEffectTier, type EffectTier, isCopyNatural, LINEAR_EFFECT_OPS, MARKOV_EFFECT_OPS } from "@/logic/calm-kernel";

/** Whether a CALM effect tier is pure deterministic (`cartesian`), which is required for replay-safe EventSourcing transitions. */
export const isCartesianTransitionTier = (tier: EffectTier): boolean =>
  isCopyNatural(tier);

/** Classifies a Lion operator head inside a Transition AST into its three-tier CALM effect level (`cartesian` < `markov` < `linear`). */
export const classifyTransitionOpTier = (op: string): EffectTier =>
  classifyEffectTier(op);

/** Whether a Lion operator head is statically permitted inside a pure deterministic EventSourcing Transition (rejects both `markov` ops like `time/now`/`math/random` and `linear` ops like `set!`/`fact`/`console/log`). */
export const isEventSourcingOpPermitted = (op: string): boolean =>
  isCartesianTransitionTier(classifyTransitionOpTier(op));

/** Coupled EventSourcing rollback rule: restores event-derived state iff `keepLog` is false so `recoverKeepLog` never desyncs state from kept emitted events. */
export const shouldRestoreEventStateOnRollback = (keepLog: boolean): boolean =>
  !(keepLog);

/** Whether a periodic event-sourcing snapshot cadence is strictly positive. */
export const isValidSnapshotInterval = (interval: number): boolean =>
  interval > 0;

/** Whether the capsule should record a periodic state snapshot after applying `appliedCount` transitions with stride `snapshotEvery`. */
export const shouldEmitEventSnapshot = (appliedCount: number, snapshotEvery: number): boolean =>
  isValidSnapshotInterval(snapshotEvery) && (appliedCount > 0) && ((appliedCount % snapshotEvery) === 0);

/** Whether an event's schema `version` falls within the transition's inclusive `[minVersion, maxVersion]` compatibility window. */
export const isEventSchemaVersionSupported = (version: number, minVersion: number, maxVersion: number): boolean =>
  (version >= minVersion) && (version <= maxVersion);
