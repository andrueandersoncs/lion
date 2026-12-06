// Generated from specs/agent/board-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified messaging-board kind/status allowlists, host-only proof attestation guards, channel normalization, limit clamping, proof-verification gating, and engine classification for @lionlang/agent and Mission Control.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampBoardLimit always returns an integer in [1, 200] and is idempotent (proved: true, proof/valid?: true)
 * - [prove] canCommitBoardRelation blocks board/proof when unattested and allows regular board relations (proved: true, proof/valid?: true)
 * - [prove] isAllowedBoardKind accepts canonical kinds and rejects arbitrary strings (proved: true, proof/valid?: true)
 * - [prove] canPostWithProofPolicy fails closed whenever requireValidProof is true without holds && valid (proved: true, proof/valid?: true)
 * - [prove] normalizeBoardChannel defaults blank input to general and trims/lowercases non-empty input (proved: true, proof/valid?: true)
 * - [prove] detectBoardProofEngine classifies all Lion proof, SMT, TLA+, and Datalog heads (proved: true, proof/valid?: true)
 */

export type BoardMessageKind = "note" | "question" | "answer" | "handoff" | "claim" | "decision" | "blocker" | "proof" | "alert" | "resolution";

export type BoardPresenceStatus = "active" | "idle" | "blocked" | "offline";

export const ALLOWED_BOARD_KINDS: readonly string[] = ["note", "question", "answer", "handoff", "claim", "decision", "blocker", "proof", "alert", "resolution"];

export const ALLOWED_BOARD_PRESENCE_STATUSES: readonly string[] = ["active", "idle", "blocked", "offline"];

export const HOST_ONLY_BOARD_RELATIONS: readonly string[] = ["board/proof"];

export const BOARD_WRITABLE_RELATIONS: readonly string[] = ["board/channel", "board/presence", "board/message", "board/mention", "board/ack", "board/resolved", "board/claim", "board/supersedes", "board/contradicts"];

/** Returns true iff kind is one of the canonical board/message kinds. */
export const isAllowedBoardKind = (kind: string): boolean =>
  (ALLOWED_BOARD_KINDS).includes(kind);

/** Returns true iff status is a valid board/presence status. */
export const isAllowedBoardPresenceStatus = (status: string): boolean =>
  (ALLOWED_BOARD_PRESENCE_STATUSES).includes(status);

/** Returns true iff relation is host-attested only (such as board/proof) and forbidden from untrusted board-commit writes. */
export const isHostOnlyBoardRelation = (relation: string): boolean =>
  (HOST_ONLY_BOARD_RELATIONS).includes(relation);

/** Fail-closed guard: permits committing relation iff isHostAttested is true or relation is not host-only. */
export const canCommitBoardRelation = (relation: string, isHostAttested: boolean): boolean =>
  isHostAttested || !(isHostOnlyBoardRelation(relation));

/** Clamps a requested board query/snapshot row limit strictly into [1, 200]. */
export const clampBoardLimit = (limit: number): number => {
  if (limit < 1) {
    return 1;
  }
  if (limit > 200) {
    return 200;
  }
  return Math.floor(limit);
};

/** Normalizes a channel identifier by trimming and lowercasing, falling back to general when empty. */
export const normalizeBoardChannel = (rawChannel: string): string => {
  const norm = ((rawChannel).trim()).toLowerCase();
  if ((norm).length === 0) {
    return "general";
  }
  return norm;
};

/** Returns true iff a board/proof certificate both holds and passes Lion's kernel proof/valid? check. */
export const isBoardProofVerified = (holds: boolean, valid: boolean): boolean =>
  holds && valid;

/** Fail-closed policy gate for requireValidProof posts: permits posting iff requireValidProof is false or a host-verified proof holds and passes proof/valid?. */
export const canPostWithProofPolicy = (requireValidProof: boolean, hasProof: boolean, holds: boolean, valid: boolean): boolean =>
  !(requireValidProof) || (hasProof && isBoardProofVerified(holds, valid));

const DETECT_BOARD_PROOF_ENGINE_TABLE: Readonly<Record<string, string>> = {
  "assuming": "datalog/assuming",
  "proof/bmc": "proof/bmc",
  "proof/bounds": "proof/bounds",
  "proof/invariant": "proof/invariant",
  "proof/liveness": "proof/liveness",
  "proof/prove": "proof/prove",
  "proof/refines": "proof/refines",
  "proof/smt": "proof/smt",
  "why": "datalog/why",
};

/** Classifies the top-level Lion proof/logic form head into its canonical board/proof engine identifier. */
export const detectBoardProofEngine = (head: string): string =>
  DETECT_BOARD_PROOF_ENGINE_TABLE[head] ?? "datalog/query";
