// Generated from specs/metrics/skill-router-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for max-3-skill progressive-disclosure routing budgets, Agent Skills Specification length/line bounds, and fail-closed skill audit gating.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampSelectedSkillCount is always bounded in [0, 3] (proved: true, proof/valid?: true)
 * - [prove] clampSelectedSkillCount is idempotent across all integers (proved: true, proof/valid?: true)
 * - [prove] isWithinSkillLineBudget enforces exact 1..500 ceiling (proved: true, proof/valid?: true)
 * - [prove] Agent Skills field length validators enforce exact spec bounds (proved: true, proof/valid?: true)
 * - [prove] progressive disclosure bounds 14-skill catalog tokens to [3737, 8411] vs 32725 eager (proved: true, proof/valid?: true)
 * - [prove] isSkillAuditPassing is strictly fail-closed on any frontmatter, budget, supply-chain, or manifest violation (proved: true, proof/valid?: true)
 */

export const MAX_ACTIVE_SKILLS: number = 3;

export const MAX_SKILL_MD_LINES: number = 500;

export const MAX_SKILL_NAME_LEN: number = 64;

export const MAX_SKILL_DESC_LEN: number = 1024;

export const MAX_SKILL_COMPAT_LEN: number = 500;

/** Clamps any requested active skill count into the progressive-disclosure ceiling [0, MAX_ACTIVE_SKILLS] (0..3). */
export const clampSelectedSkillCount = (requested: number): number => {
  if (requested <= 0) {
    return 0;
  }
  if (requested >= MAX_ACTIVE_SKILLS) {
    return MAX_ACTIVE_SKILLS;
  }
  return requested;
};

/** True iff a SKILL.md line count is non-empty and within the Agent Skills <= 500-line progressive-disclosure ceiling. */
export const isWithinSkillLineBudget = (lineCount: number): boolean =>
  (lineCount >= 1) && (lineCount <= MAX_SKILL_MD_LINES);

/** True iff a skill name length satisfies the Agent Skills 1..64 character bound. */
export const isSkillNameLengthValid = (len: number): boolean =>
  (len >= 1) && (len <= MAX_SKILL_NAME_LEN);

/** True iff a skill description length satisfies the Agent Skills 1..1024 character bound. */
export const isSkillDescriptionLengthValid = (len: number): boolean =>
  (len >= 1) && (len <= MAX_SKILL_DESC_LEN);

/** True iff an optional compatibility field length satisfies the Agent Skills 0..500 character bound. */
export const isSkillCompatibilityLengthValid = (len: number): boolean =>
  (len >= 0) && (len <= MAX_SKILL_COMPAT_LEN);

/** Computes total progressive-disclosure prompt tokens: startup metadata for every catalog skill plus full SKILL.md body tokens for clamped active skills (<= 3). */
export const estimatedProgressiveTokens = (catalogCount: number, activeCount: number, metaTokensPerSkill: number, bodyTokensPerSkill: number): number =>
  (catalogCount * metaTokensPerSkill) + (clampSelectedSkillCount(activeCount) * bodyTokensPerSkill);

/** Fail-closed mechanical skill policy gate: passes iff frontmatter is valid, SKILL.md fits <= 500 lines, and both supply-chain and manifest drift counts are zero. */
export const isSkillAuditPassing = (frontmatterValid: boolean, lineCount: number, supplyChainViolations: number, manifestDriftCount: number): boolean =>
  frontmatterValid && isWithinSkillLineBudget(lineCount) && (supplyChainViolations === 0) && (manifestDriftCount === 0);
