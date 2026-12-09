// Generated from specs/metrics/proof-envelope-attestation-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure-Lion kernel governing ephemeral/env Ed25519 ProofEnvelope key management, fail-closed envelope + lion check-certificate attestation gating, zero private-key persistence, and typed lion ingest collector verdicts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] selectAttestationSigningMode prefers env-jwk then ephemeral-ed25519 and only yields unsigned when both are false (proved: true, proof/valid?: true)
 * - [prove] shouldPersistKeyMaterial strictly forbids writing private key material (proved: true, proof/valid?: true)
 * - [prove] decideAttestationGate never accepts invalid envelopes, invalid certificates, or missing required signatures (proved: true, proof/valid?: true)
 * - [prove] decideAttestationGate accepts whenever envelope and certificate verify and signing requirement holds (proved: true, proof/valid?: true)
 * - [prove] decideIngestCollectVerdict fails closed on any positive lossCount and on positive rejects when allowRejects is false (proved: true, proof/valid?: true)
 */

/** Selects signing key source: prefers env-supplied JWK, falls back to runtime ephemeral Ed25519 keygen when allowed, and uses unsigned only when both are disabled (never loads committed private key files). */
export const selectAttestationSigningMode = (hasEnvKey: boolean, allowEphemeral: boolean): "env-jwk" | "ephemeral-ed25519" | "unsigned" => {
  if (hasEnvKey) {
    return "env-jwk";
  }
  if (allowEphemeral) {
    return "ephemeral-ed25519";
  }
  return "unsigned";
};

/** Strictly forbids persisting private key material to disk; only public JWK verification keys may be written alongside ProofEnvelope artifacts. */
export const shouldPersistKeyMaterial = (isPrivateKey: boolean): boolean =>
  !(isPrivateKey);

/** Fail-closed attestation gate combining Ed25519 ProofEnvelope verification and lion check-certificate replay verification. */
export const decideAttestationGate = (envelopeValid: boolean, certValid: boolean, requireSigned: boolean, isSigned: boolean): "accept" | "reject-unsigned" | "reject-envelope" | "reject-certificate" => {
  if (requireSigned && !(isSigned)) {
    return "reject-unsigned";
  }
  if (!(envelopeValid)) {
    return "reject-envelope";
  }
  if (!(certValid)) {
    return "reject-certificate";
  }
  return "accept";
};

/** Classifies typed lion ingest collector runs: fails closed on any silent data loss (lossCount > 0), rejects malformed rows when allowRejects is false, and accepts non-aborting queryable ingest_reject rows when allowRejects is true. */
export const decideIngestCollectVerdict = (lossCount: number, rejectCount: number, allowRejects: boolean): "clean" | "accepted-with-rejects" | "failed-loss" | "failed-rejects" => {
  if (lossCount > 0) {
    return "failed-loss";
  }
  if ((rejectCount > 0) && !(allowRejects)) {
    return "failed-rejects";
  }
  if (rejectCount > 0) {
    return "accepted-with-rejects";
  }
  return "clean";
};
