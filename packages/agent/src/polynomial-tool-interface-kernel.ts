// Generated from specs/agent/polynomial-tool-interface-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure-Lion safety kernel for finite-state JSON polynomial tool-interface trees (PolyTr-inspired): enforces strict idle-boundary approved epoch-gated reshaping (inFlight=0, pendingReshape=1, approved=1, approvedEpoch=epoch+1), active schema epoch safety, finite-state depth truncation bounds, and schema-token estimation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] epoch reshape gate strictly requires idle boundary pending reshape and approved next epoch (proved: true, proof/valid?: true)
 * - [prove] active schema epoch safety holds at idle and rejects mid-turn drift or unapproved activation (proved: true, proof/valid?: true)
 * - [prove] finite polynomial tree depth truncation fails closed on negative or exceeding depth (proved: true, proof/valid?: true)
 * - [prove] narrowed polynomial phase schema token estimation matches calibrated 32-tool bounds (proved: true, proof/valid?: true)
 */

/** Returns true iff an interface-tree reshape may commit at an idle epoch boundary (inFlight=0, pendingReshape=1, approved=1, currentEpoch>=1, approvedEpoch=currentEpoch+1). */
export const canCommitEpochReshape = (inFlight: number, pendingReshape: number, approved: number, currentEpoch: number, approvedEpoch: number): boolean =>
  (inFlight === 0) && (pendingReshape === 1) && (approved === 1) && (currentEpoch >= 1) && (approvedEpoch === (currentEpoch + 1));

/** Advances epoch by 1 iff canCommitEpochReshape holds; fails closed returning currentEpoch otherwise. */
export const computeEpochReshapeNextEpoch = (inFlight: number, pendingReshape: number, approved: number, currentEpoch: number, approvedEpoch: number): number =>
  canCommitEpochReshape(inFlight, pendingReshape, approved, currentEpoch, approvedEpoch) ? (currentEpoch + 1) : currentEpoch;

/** Returns true iff activeSchemaEpoch matches currentEpoch, does not exceed approvedEpoch, and stays pinned to turnStartEpoch whenever a turn is in flight. */
export const isActiveSchemaEpochSafe = (inFlight: number, activeSchemaEpoch: number, turnStartEpoch: number, currentEpoch: number, approvedEpoch: number): boolean =>
  (currentEpoch >= 1) && (activeSchemaEpoch === currentEpoch) && (activeSchemaEpoch <= approvedEpoch) && ((inFlight === 0) || (activeSchemaEpoch === turnStartEpoch));

/** Returns true iff a polynomial interface tree transition depth is non-negative and within a positive finite truncation bound. */
export const isFiniteTreeDepthWithinBound = (depth: number, maxDepth: number): boolean =>
  (depth >= 0) && (maxDepth >= 1) && (depth <= maxDepth);

/** Computes conservative non-negative schema token cost for toolCount active positions at tokensPerTool. */
export const estimateCatalogSchemaTokens = (toolCount: number, tokensPerTool: number): number =>
  (toolCount <= 0) || (tokensPerTool <= 0) ? 0 : (toolCount * tokensPerTool);
