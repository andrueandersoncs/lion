// Generated from specs/metrics/research-promote-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified promotion gate and task-brief kernel converting approved Lion research roadmap candidates into CALM work-queue tasks with builds_on dependency mapping and fail-closed unexamined-adoption guards.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isCandidatePromotable fails closed on alreadyQueued, isUnexamined, non-toBuild, or deferred/built verdicts (proved: true, proof/valid?: true)
 * - [prove] deriveTaskIdForCandidate is idempotent and prefixes res- cleanly (proved: true, proof/valid?: true)
 * - [prove] inferCandidateMagnitude escalates cleanly across S, M, and L complexity bands (proved: true, proof/valid?: true)
 * - [prove] inferScopeTagsForCandidate extracts unambiguous package write scopes without false positives (proved: true, proof/valid?: true)
 * - [prove] shouldSelectRoadmapCandidate honors --all-stage1 even with --run or --candidate while preserving default Stage-1 and full-run DAG modes (proved: true, proof/valid?: true)
 * - [prove] computeJaccardPermille stays bounded in [0, 1000] and isSemanticallyDuplicateTask prevents false positives on <3 shared tokens while catching >=720 permille overlaps (proved: true, proof/valid?: true)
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

/** Infers explicit [scope:write:<prefix>] tags whenever a candidate ID or title unambiguously names a workspace package or skills/ directory, enabling automatic CALM scope-lock serialization across parallel workers. */
export const inferScopeTagsForCandidate = (candidateId: string, summary: string): string => {
  const text = `${candidateId}${" "}${summary}`;
  const s1 = (text).includes("packages/core") ? " [scope:write:packages/core]" : "";
  const s2 = (text).includes("packages/cli") ? " [scope:write:packages/cli]" : "";
  const s3 = (text).includes("packages/metrics") ? " [scope:write:packages/metrics]" : "";
  const s4 = (text).includes("packages/ui") ? " [scope:write:packages/ui]" : "";
  const s5 = (text).includes("packages/repl") ? " [scope:write:packages/repl]" : "";
  const s6 = (text).includes("packages/rex") ? " [scope:write:packages/rex]" : "";
  const s7 = (text).includes("packages/agent") ? " [scope:write:packages/agent]" : "";
  const s8 = (text).includes("packages/site-runtime") ? " [scope:write:packages/site-runtime]" : "";
  const s9 = (text).includes("skills/") ? " [scope:write:skills]" : "";
  return `${s1}${s2}${s3}${s4}${s5}${s6}${s7}${s8}${s9}`;
};

/** Verified candidate-selection filter: honors explicit --all-stage1 conjunctively even when --run or --candidate is set, defaults to Stage-1 only when no run/candidate filter is given, and preserves full multi-stage run/candidate promotion when --all-stage1 is false. */
export const shouldSelectRoadmapCandidate = (stage: number, allStage1: boolean, hasRunFilter: boolean, hasCandidateFilter: boolean, matchesCandidateFilter: boolean): boolean => {
  const candidateOk = !(hasCandidateFilter) || matchesCandidateFilter;
  const restrictToStage1 = allStage1 || (!(hasRunFilter) && !(hasCandidateFilter));
  const stageOk = !(restrictToStage1) || (stage === 1);
  return candidateOk && stageOk;
};

/** Constructs a concise, structured work-queue task title citing the run, candidate, stage, caveats, live capability probes, and inferred [scope:...] tags. */
export const buildPromotionTaskTitle = (runId: string, candidateId: string, summary: string, caveatCount: number, probeCount: number): string =>
  `${"["}${runId}${"] Implement "}${candidateId}${" — "}${summary}${" (caveats: "}${String(caveatCount)}${", live probes: "}${String(probeCount)}${"; see research/runs/"}${runId}${"/report.md)"}${inferScopeTagsForCandidate(candidateId, summary)}`;

/** Computes exact integer Jaccard overlap in permille [0, 1000] from shared and union token counts, returning 0 on empty unions and clamping overflows safely. */
export const computeJaccardPermille = (sharedCount: number, unionCount: number): number => {
  if ((unionCount <= 0) || (sharedCount <= 0)) {
    return 0;
  }
  if (sharedCount >= unionCount) {
    return 1000;
  }
  return Math.floor(((sharedCount * 1000) / unionCount));
};

/** Fail-closed semantic task deduplication predicate: flags a candidate as overlapping an existing work/task iff they share >= 3 meaningful tokens and their Jaccard overlap permille >= thresholdPermille (default 720). */
export const isSemanticallyDuplicateTask = (sharedTokens: number, leftTokens: number, rightTokens: number, thresholdPermille: number): boolean => {
  const unionCount = (leftTokens + rightTokens) - sharedTokens;
  return (sharedTokens >= 3) && (unionCount > 0) && (computeJaccardPermille(sharedTokens, unionCount) >= thresholdPermille);
};
