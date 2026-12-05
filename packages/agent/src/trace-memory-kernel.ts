// Generated from specs/agent/trace-memory-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified Stage-1 trace-to-memory kernel predicates for idle-age gating, dirty-delta Phase-2 skip, PoEM freshness-bound safety-skip authorization, untrusted-taint auto-promotion guard, bi-temporal half-open validity windows, deterministic exponential Phase-1 backoff, and conjunctive non-averaging DecisionFloors.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] poemAllowsSafetySkip fails closed whenever attestation is missing, tree_sha mismatches, TTL is non-positive, or age exceeds TTL (proved: true, proof/valid?: true)
 * - [prove] taintAllowsAutoPromote always blocks untrusted (rank <= 0) promotion without explicit approval or held-out verification (proved: true, proof/valid?: true)
 * - [prove] shouldRunPhase2Consolidation always skips (returns false) when dirtyDeltaCount <= 0 or currentRev <= lastConsolidatedRev (proved: true, proof/valid?: true)
 * - [prove] isTraceIdleEligible never returns true before minIdleMs has elapsed (proved: true, proof/valid?: true)
 * - [prove] isValidAtTimestamp enforces half-open [validFrom, validTo) validity intervals (proved: true, proof/valid?: true)
 * - [prove] passesTraceDistillationGate blocks contaminated passes, invalid citations, and never averages failing axes (proved: true, proof/valid?: true)
 * - [prove] computePhase1BackoffMs is always non-negative and bounded by maxDelayMs for non-negative maxDelayMs (proved: true, proof/valid?: true)
 */

/** Returns true iff minIdleMs is non-negative, nowMs >= lastActivityMs, and elapsed idle time meets or exceeds minIdleMs. */
export const isTraceIdleEligible = (lastActivityMs: number, nowMs: number, minIdleMs: number): boolean =>
  (minIdleMs >= 0) && (nowMs >= lastActivityMs) && ((nowMs - lastActivityMs) >= minIdleMs);

/** Dirty-delta skip gate: returns true iff at least one dirty delta exists and currentRev strictly exceeds lastConsolidatedRev. */
export const shouldRunPhase2Consolidation = (dirtyDeltaCount: number, lastConsolidatedRev: number, currentRev: number): boolean =>
  (dirtyDeltaCount > 0) && (currentRev > lastConsolidatedRev);

/** PoEM safety-skip authorization gate: returns true iff a cryptographically verified execution attestation exists, tree_sha matches current repo state, maxTtlMs is positive, and attestationAgeMs lies within [0, maxTtlMs]. */
export const poemAllowsSafetySkip = (hasValidAttestation: boolean, treeShaMatches: boolean, attestationAgeMs: number, maxTtlMs: number): boolean =>
  hasValidAttestation && treeShaMatches && (maxTtlMs > 0) && (attestationAgeMs >= 0) && (attestationAgeMs <= maxTtlMs);

/** Information-flow taint promotion gate: rank 2 (host_attested) may promote directly; lower tiers (verified_user=1, untrusted=0) require explicit human approval or deterministic held-out verification. */
export const taintAllowsAutoPromote = (trustTierRank: number, hasExplicitApproval: boolean, hasHeldOutVerification: boolean): boolean =>
  (trustTierRank >= 2) || hasExplicitApproval || hasHeldOutVerification;

/** Bi-temporal half-open [validFrom, validTo) containment check: queryTs >= validFrom and either no upper bound exists (!hasValidTo) or queryTs < validTo. */
export const isValidAtTimestamp = (validFrom: number, validTo: number, queryTs: number, hasValidTo: boolean): boolean =>
  (queryTs >= validFrom) && (!(hasValidTo) || (queryTs < validTo));

/** Deterministic bounded exponential retry backoff (capped at 64x baseDelayMs and maxDelayMs; non-positive baseDelayMs or maxDelayMs yields 0). */
export const computePhase1BackoffMs = (retryCount: number, baseDelayMs: number, maxDelayMs: number): number => {
  const mult = retryCount <= 0 ? 1 : (retryCount === 1 ? 2 : (retryCount === 2 ? 4 : (retryCount === 3 ? 8 : (retryCount === 4 ? 16 : (retryCount === 5 ? 32 : 64)))));
  const raw = baseDelayMs * mult;
  if ((baseDelayMs <= 0) || (maxDelayMs <= 0)) {
    return 0;
  }
  if (raw > maxDelayMs) {
    return maxDelayMs;
  }
  return raw;
};

/** Unified trace distillation gate: rejects contaminated passes, missing/invalid step citations, or any single DecisionFloors axis falling below its floor (never averages). */
export const passesTraceDistillationGate = (contaminatedPass: boolean, hasValidCitation: boolean, grounded: number, attribution: number, selfContained: number, atomic: number, useful: number, distinct: number, minGrounded: number, minAttribution: number, minSelfContained: number, minAtomic: number, minUseful: number, minDistinct: number): boolean =>
  !(contaminatedPass) && hasValidCitation && (grounded >= minGrounded) && (attribution >= minAttribution) && (selfContained >= minSelfContained) && (atomic >= minAtomic) && (useful >= minUseful) && (distinct >= minDistinct);
