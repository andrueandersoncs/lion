// Generated from specs/metrics/wal-schema-evolution-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure decision kernel for shared SQLite WAL relation-arity schema evolution safety: arity compatibility, relation evolution classification, schema form and fact atom acceptance guards, and locked policy relation arity classification.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isCompatibleArity rejects every pair of non-negative existingArity and distinct candidateArity (proved: true, proof/valid?: true)
 * - [prove] isCompatibleArity accepts every matching arity and every unknown negative arity (proved: true, proof/valid?: true)
 * - [prove] classifyRelationEvolution always guards existing relations whose persisted arity differs from declaredArity (proved: true, proof/valid?: true)
 * - [prove] classifyRelationEvolution always declares absent relations regardless of arity (proved: true, proof/valid?: true)
 * - [prove] shouldAcceptSchemaForm rejects every form with one or more incompatible relation calls (proved: true, proof/valid?: true)
 * - [prove] shouldAcceptFactAtom rejects every atom whose arity differs from a known non-negative persisted WAL arity (proved: true, proof/valid?: true)
 * - [prove] classifyPolicyArityCheck flags mutated_arity iff lockedArity is non-negative and differs from currentArity (proved: true, proof/valid?: true)
 */

export type PolicyArityCheckDecision = "untracked_new" | "compatible" | "mutated_arity";

export type RelationEvolutionAction = "declare_new" | "skip_same_arity" | "guard_arity_mismatch";

export const UNKNOWN_PERSISTED_ARITY: number = -1;

/** Returns true iff candidateArity is compatible with existingArity (-1 denotes unknown/untracked arity, which is always compatible; any non-negative existingArity requires exact equality). */
export const isCompatibleArity = (existingArity: number, candidateArity: number): boolean =>
  (existingArity < 0) || (existingArity === candidateArity);

/** Classifies an incoming relation declaration against a persisted SQLite WAL relation table into declare_new, skip_same_arity, or guard_arity_mismatch. */
export const classifyRelationEvolution = (existsInWal: boolean, existingArity: number, declaredArity: number): RelationEvolutionAction => {
  if (!(existsInWal)) {
    return "declare_new";
  }
  if (isCompatibleArity(existingArity, declaredArity)) {
    return "skip_same_arity";
  }
  return "guard_arity_mismatch";
};

/** Returns true iff a rule, invariant, or schema form has zero arity-incompatible calls against persisted WAL relations. */
export const shouldAcceptSchemaForm = (incompatibleCallCount: number): boolean =>
  incompatibleCallCount === 0;

/** Returns true iff a candidate fact atom's arity matches the persisted WAL arity (or the relation's arity is unknown/undeclared). */
export const shouldAcceptFactAtom = (existingArity: number, atomArity: number): boolean =>
  isCompatibleArity(existingArity, atomArity);

/** Classifies a live policy relation arity against a locked WAL baseline arity (-1 means brand-new untracked relation, equal means compatible, unequal means mutated_arity). */
export const classifyPolicyArityCheck = (lockedArity: number, currentArity: number): PolicyArityCheckDecision => {
  if (lockedArity < 0) {
    return "untracked_new";
  }
  if (lockedArity === currentArity) {
    return "compatible";
  }
  return "mutated_arity";
};
