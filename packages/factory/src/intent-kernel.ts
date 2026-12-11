// Generated from specs/factory/intent-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for user-intent polarity/scope classification, bounded monotonic confidence scoring (basis points), conflict/supersession decisions, and secret-bearing excerpt redaction.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyIntentPolarity maps all boolean pairs cleanly with prohibition taking precedence (proved: true, proof/valid?: true)
 * - [prove] classifyIntentScope respects strict priority across all 6 scopes (proved: true, proof/valid?: true)
 * - [prove] intentConfidenceBps always remains within [7500, 10000] and is monotonically non-decreasing in corroboration count (proved: true, proof/valid?: true)
 * - [prove] shouldSupersedeIntent requires strictly newer revision, same topic, and conflicting polarity (proved: true, proof/valid?: true)
 * - [prove] isSecretBearingText flags credential markers and allows clean architecture intent text (proved: true, proof/valid?: true)
 */

export type IntentPolarity = "must_not" | "must" | "prefer";

export type IntentScope = "verification" | "factory" | "architecture" | "performance" | "ergonomics" | "general";

export type IntentSourceKind = "decision_doc" | "user_explicit" | "gate_answer" | "commit_msg";

/** Deterministically classifies a user directive as must_not (prohibition), must (hard requirement), or prefer (soft preference). */
export const classifyIntentPolarity = (isProhibition: boolean, isRequirement: boolean): IntentPolarity => {
  if (isProhibition === true) {
    return "must_not";
  }
  if (isRequirement === true) {
    return "must";
  }
  return "prefer";
};

/** Assigns a canonical intent domain scope with deterministic priority order. */
export const classifyIntentScope = (mentionsProof: boolean, mentionsFactory: boolean, mentionsArch: boolean, mentionsPerf: boolean, mentionsUx: boolean): IntentScope => {
  if (mentionsProof === true) {
    return "verification";
  }
  if (mentionsFactory === true) {
    return "factory";
  }
  if (mentionsArch === true) {
    return "architecture";
  }
  if (mentionsPerf === true) {
    return "performance";
  }
  if (mentionsUx === true) {
    return "ergonomics";
  }
  return "general";
};

/** Computes exact integer confidence in basis points [0, 10000] from source authority and corroborated session count, monotonically non-decreasing and capped at 10000. */
export const intentConfidenceBps = (sourceKind: IntentSourceKind, corroboratedCount: number): number => {
  const base = sourceKind === "decision_doc" ? 9500 : (sourceKind === "user_explicit" ? 9000 : (sourceKind === "gate_answer" ? 8800 : 7500));
  const extraSessions = corroboratedCount <= 1 ? 0 : (corroboratedCount - 1);
  const raw = base + (extraSessions * 250);
  if (raw > 10_000) {
    return 10_000;
  }
  return raw;
};

/** Rejects excerpts carrying common API keys, bearer tokens, or private key headers so intent facts never leak credentials. */
export const isSecretBearingText = (text: string): boolean =>
  (text).includes("sk-") || (text).includes("ghp_") || (text).includes("github_pat_") || (text).includes("AIza") || (text).includes("Bearer ") || (text).includes("BEGIN PRIVATE KEY") || (text).includes("BEGIN RSA PRIVATE KEY");

/** Returns true iff a strictly newer intent revision on the same topic directly conflicts in polarity with an older intent. */
export const shouldSupersedeIntent = (oldRev: number, newRev: number, sameTopic: boolean, conflictingPolarity: boolean): boolean =>
  (oldRev < newRev) && (sameTopic === true) && (conflictingPolarity === true);
