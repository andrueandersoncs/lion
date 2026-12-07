// Generated from specs/repl/typed-hole-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Compatibility facade re-exporting @lionlang/core/evaluation/hole-kernel so REPL and core share one verified typed-hole kernel with zero duplication.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export { canLowerSubexpression, classifyExplicitHoleKind, classifyHoleTone, computeCompletionPct, defaultLiteralForType, type HoleExpectedType, type HoleKind, type HoleTone, inferExpectedTypeForOperator, inferReturnTypeForOperator, isHoleMarkerText, normalizeExpectedType, type PreviewParseStatus, shouldAllowPreviewRun, shouldBlockProofWithHoles } from "@lionlang/core/evaluation/hole-kernel";
