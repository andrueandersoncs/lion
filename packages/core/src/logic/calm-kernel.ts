// Generated from specs/calm-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified CALM (Consistency As Logical Monotonicity) join-semilattice, coordination-point, and three-tier Cartesian/Markov/Linear effect classification kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] All 4 join-semilattice aggregates (min, max, shortest, union) are monotone; non-lattice aggregates (count, sum, average, median, collect) require coordination (proved: true, proof/valid?: true)
 * - [prove] not and assuming are flagged as coordination points while positive forms (and, or, exists) are monotone (proved: true, proof/valid?: true)
 * - [prove] CALM theorem database confluence: coordinationFree holds iff coordinatedCount = 0 and invariantCount = 0 for all non-negative integers (proved: true, proof/valid?: true)
 * - [prove] Three-tier categorical rearrangement laws (GrabDropNotMarkov & UnifiedBroadcast): only cartesian is copy-natural, cartesian and markov are discard-natural, and linear open drops are neither (proved: true, proof/valid?: true)
 * - [prove] joinEffectTiers forms an associative, commutative, idempotent join-semilattice over cartesian < markov < linear (proved: true, proof/valid?: true)
 */

import { isLatticeAggregateKind } from "@/logic/aggregate-kernel";

export type EffectTier = "cartesian" | "linear" | "markov";

/** Canonical list of linear (side-channel drop / mutation) Lion forms and operators that are neither copy-natural nor discard-natural. */
export const LINEAR_EFFECT_OPS: readonly string[] = ["console/error","console/log","console/warn","fact","retract","set!","shared/update","shared/write"];

/** Canonical list of markov (stochastic / non-deterministic) Lion operators that are discard-natural but not copy-natural. */
export const MARKOV_EFFECT_OPS: readonly string[] = ["ask","jev/ask","jev/classify","jev/score","math/random","opaque-host","random","time/now"];

/** Whether a built-in aggregate forms an associative, commutative, idempotent join-semilattice. */
export const isBuiltinLatticeAggregate = (kind: string): boolean =>
  isLatticeAggregateKind(kind);

const CLASSIFY_NON_MONOTONIC_FORM_TABLE: Readonly<Record<string, "assuming" | "negation" | undefined>> = {
  "assuming": "assuming",
  "not": "negation",
};

/** Classifies a logic form head as a CALM coordination point (`negation` or `assuming`) or undefined if monotone. */
export const classifyNonMonotonicForm = (head: string): "assuming" | "negation" | undefined =>
  CLASSIFY_NON_MONOTONIC_FORM_TABLE[head];

/** By the CALM theorem, a database converges without coordination iff it has zero coordinated relations and zero global invariants. */
export const isDatabaseCoordinationFree = (coordinatedCount: number, invariantCount: number): boolean =>
  (coordinatedCount === 0) && (invariantCount === 0);

/** Classifies a Lion form or call head into three categorical effect tiers: `cartesian` (deterministic pure; copy and discard natural), `markov` (stochastic/non-deterministic; discardable, never copy-natural), or `linear` (open side-channel drop/mutation; neither copyable nor discardable until closed). */
export const classifyEffectTier = (head: string): EffectTier => {
  if ((LINEAR_EFFECT_OPS).includes(head)) {
    return "linear";
  }
  if ((MARKOV_EFFECT_OPS).includes(head)) {
    return "markov";
  }
  return "cartesian";
};

/** Whether duplicating/hoisting/outer-broadcasting a computation of `tier` preserves semantics (`true` iff `cartesian`; `2D6 != D6 * 2` for `markov` and `linear`). */
export const isCopyNatural = (tier: EffectTier): boolean =>
  tier === "cartesian";

/** Whether an unused computation of `tier` may be dead-code-eliminated (`true` for `cartesian` and `markov`; `false` for open `linear` side-channel drops per GrabDropNotMarkov). */
export const isDiscardNatural = (tier: EffectTier): boolean =>
  tier !== "linear";

/** Least upper bound in the effect-tier join-semilattice (`cartesian < markov < linear`). */
export const joinEffectTiers = (a: EffectTier, b: EffectTier): EffectTier => {
  if (!(isDiscardNatural(a)) || !(isDiscardNatural(b))) {
    return "linear";
  }
  if (isCopyNatural(a) && isCopyNatural(b)) {
    return "cartesian";
  }
  return "markov";
};
