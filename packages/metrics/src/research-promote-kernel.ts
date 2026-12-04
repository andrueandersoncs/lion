// Generated from specs/metrics/research-promote-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified promotion gate and task-brief kernel converting approved Lion research roadmap candidates into CALM work-queue tasks with builds_on dependency mapping and fail-closed unexamined-adoption guards.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isCandidatePromotable fails closed on alreadyQueued, isUnexamined, non-toBuild, or deferred/built verdicts (proved: true, proof/valid?: true)
 * - [prove] deriveTaskIdForCandidate is idempotent and prefixes res- cleanly (proved: true, proof/valid?: true)
 * - [prove] inferCandidateMagnitude escalates cleanly across S, M, and L complexity bands (proved: true, proof/valid?: true)
 */

/** Fail-closed promotion guard: returns true iff candidate is open to_build, not already queued, has zero unexamined adoptions, and has an adopting verdict. */
export const isCandidatePromotable = (verdict: string, toBuild: boolean, alreadyQueued: boolean, isUnexamined: boolean): boolean =>
  toBuild && !(alreadyQueued) && !(isUnexamined) && ((verdict === "worth adopting") || (verdict === "worth adopting in part"));

/** Maps a research candidate slug deterministically into its canonical CALM work-queue task ID (res-<candidateId>). */
export const deriveTaskIdForCandidate = (candidateId: string): string => {
  const clean = (candidateId).trim();
  if ((clean).length === 0) {
    return "";
  }
  if ((clean).startsWith("res-")) {
    return clean;
  }
  return `${"res-"}${clean}`;
};

/** Infers CALM work-queue magnitude tier (S, M, or L) from stage, dependency count, and caveat count. */
export const inferCandidateMagnitude = (stage: number, depCount: number, caveatCount: number): "S" | "M" | "L" => {
  if ((depCount >= 3) || (caveatCount >= 3)) {
    return "L";
  }
  if ((stage > 1) || (depCount >= 1) || (caveatCount >= 1)) {
    return "M";
  }
  return "S";
};

/** Constructs a concise, structured work-queue task title citing the run, candidate, stage, caveats, and live capability probes. */
export const buildPromotionTaskTitle = (runId: string, candidateId: string, summary: string, caveatCount: number, probeCount: number): string =>
  `${"["}${runId}${"] Implement "}${candidateId}${" — "}${summary}${" (caveats: "}${String(caveatCount)}${", live probes: "}${String(probeCount)}${"; see research/runs/"}${runId}${"/report.md)"}`;
