// Generated from specs/quorum-core.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified Raft quorum majority arithmetic, log freshness total preorder, and vote safety guard.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] Quorum intersection: 2 * quorumSizeOf(N) > N for every integer N >= 1 (proved: true, proof/valid?: true)
 * - [prove] Quorum feasibility: 1 <= quorumSizeOf(N) <= N for every integer N >= 1 (proved: true, proof/valid?: true)
 * - [prove] Log up-to-date reflexivity for all integer (term, index) (proved: true, proof/valid?: true)
 * - [prove] Log up-to-date transitivity for all integer triples (proved: true, proof/valid?: true)
 * - [prove] Stale-term vote rejection: reqTerm < currentTerm always denies vote (proved: true, proof/valid?: true)
 * - [prove] Single-vote-per-term exclusivity: already voted for a different candidate in same term denies vote (proved: true, proof/valid?: true)
 */

/** Strict majority quorum size floor(clusterSize / 2) + 1 for a Raft cluster. */
export const quorumSizeOf = (clusterSize: number): number =>
  Math.floor(clusterSize / 2) + 1;

/** Raft Section 5.4.1 log up-to-date lexicographic comparison (candidate >= local). */
export const isLogAtLeastAsUpToDate = (
  candidateTerm: number,
  candidateIndex: number,
  localTerm: number,
  localIndex: number
): boolean =>
  candidateTerm > localTerm ||
  (candidateTerm === localTerm && candidateIndex >= localIndex);

/** Pure Raft RequestVote grant predicate enforcing term monotonicity, single-vote-per-term, and log freshness. */
export const canGrantVote = (
  currentTerm: number,
  votedFor: string | undefined,
  reqTerm: number,
  candidateId: string,
  candidateTerm: number,
  candidateIndex: number,
  localTerm: number,
  localIndex: number
): boolean =>
  reqTerm >= currentTerm &&
  (reqTerm > currentTerm ||
    votedFor === undefined ||
    votedFor === candidateId) &&
  isLogAtLeastAsUpToDate(candidateTerm, candidateIndex, localTerm, localIndex);
