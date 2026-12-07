// Generated from specs/metrics/policy-research-core-parity-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure safety kernel classifying typographic quote normalizer parity across canonical/standalone surfaces and enforcing zero workspace or cross-skill imports inside standalone skills.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isCanonicalTypographicSource fails closed whenever any canonical rule or export is missing (proved: true, proof/valid?: true)
 * - [prove] isCanonicalTypographicSource accepts iff all 6 parity conditions hold (proved: true, proof/valid?: true)
 * - [prove] isStandaloneSkillScript fails closed on any workspace or cross-skill import (proved: true, proof/valid?: true)
 * - [prove] isStandaloneSkillScript accepts strictly standalone scripts (proved: true, proof/valid?: true)
 */

/** Returns true iff a source file defines all 5 canonical typographic quote/dash/ellipsis/whitespace normalizer rules and exposes its expected normalizer export. */
export const isCanonicalTypographicSource = (hasSingleQuotes: boolean, hasDoubleQuotes: boolean, hasDashes: boolean, hasEllipsis: boolean, hasWhitespace: boolean, hasExport: boolean): boolean =>
  hasSingleQuotes && hasDoubleQuotes && hasDashes && hasEllipsis && hasWhitespace && hasExport;

/** Returns true iff a published skill script has zero @lionlang/* workspace imports and zero cross-skill sibling imports. */
export const isStandaloneSkillScript = (hasWorkspaceImport: boolean, hasCrossSkillImport: boolean): boolean =>
  !(hasWorkspaceImport) && !(hasCrossSkillImport);
