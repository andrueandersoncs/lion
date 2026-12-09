// Generated from specs/metrics/efficacy-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure scoring, speed/economy classification, and partition consistency kernel for @lionlang/metrics research-KB efficacy evaluation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyEfficacyMode prioritizes native and returns inexpressible iff both native and workaround fail (proved: true, proof/valid?: true)
 * - [prove] isEfficacyTaskFast rejects failed tasks and tasks at or above thresholdMs (proved: true, proof/valid?: true)
 * - [prove] hasFullAstEconomy rejects failed tasks, non-positive AST counts, and counts above targetNodes (proved: true, proof/valid?: true)
 * - [prove] isValidEfficacyPartition guarantees 0 <= nativeCount <= passedCount <= totalCount (proved: true, proof/valid?: true)
 * - [prove] sumEfficacyScoreComponents stays in [0, 100] when each component is within its weight bounds (proved: true, proof/valid?: true)
 * - [prove] efficacyWeightTotal equals 100 (proved: true, proof/valid?: true)
 */

export const EFFICACY_FAST_MS_THRESHOLD: number = 50;

export const EFFICACY_TARGET_AST_NODES: number = 140;

export const EFFICACY_PASS_WEIGHT: number = 40;

export const EFFICACY_EXPRESSIBILITY_WEIGHT: number = 25;

export const EFFICACY_ECONOMY_WEIGHT: number = 20;

export const EFFICACY_SPEED_WEIGHT: number = 15;

/** Classifies a KB task outcome as native, workaround, or inexpressible with native taking priority over workaround. */
export const classifyEfficacyMode = (nativePassed: boolean, workaroundPassed: boolean): "native" | "workaround" | "inexpressible" => {
  if (nativePassed) {
    return "native";
  }
  if (workaroundPassed) {
    return "workaround";
  }
  return "inexpressible";
};

/** Returns true iff a task passed strictly below the interactive latency threshold. */
export const isEfficacyTaskFast = (passed: boolean, ms: number, thresholdMs: number): boolean =>
  passed && (ms < thresholdMs);

/** Returns true iff a passing task achieves full authoring economy credit (0 < astNodes <= targetNodes). */
export const hasFullAstEconomy = (passed: boolean, astNodes: number, targetNodes: number): boolean =>
  passed && (astNodes > 0) && (astNodes <= targetNodes);

/** Returns true iff task outcome counts form a non-negative partition of totalCount. */
export const isValidEfficacyPartition = (passedCount: number, nativeCount: number, workaroundCount: number, inexpressibleCount: number, totalCount: number): boolean =>
  (nativeCount >= 0) && (workaroundCount >= 0) && (inexpressibleCount >= 0) && (passedCount === (nativeCount + workaroundCount)) && (totalCount === (passedCount + inexpressibleCount));

/** Sums the four transparent composite score components (passRate, expressibility, economy, speed). */
export const sumEfficacyScoreComponents = (passScore: number, expressibilityScore: number, economyScore: number, speedScore: number): number =>
  (passScore + expressibilityScore) + (economyScore + speedScore);

/** Returns the total maximum points across all four efficacy rubric dimensions (40 + 25 + 20 + 15 = 100). */
export const efficacyWeightTotal = (): number =>
  sumEfficacyScoreComponents(EFFICACY_PASS_WEIGHT, EFFICACY_EXPRESSIBILITY_WEIGHT, EFFICACY_ECONOMY_WEIGHT, EFFICACY_SPEED_WEIGHT);
