/**
 * Compatibility facade re-exporting @lionlang/core/evaluation/hole-kernel so REPL and core share one verified typed-hole kernel with zero duplication.
 */

export {
  canLowerSubexpression,
  classifyExplicitHoleKind,
  classifyHoleTone,
  computeCompletionPct,
  defaultLiteralForType,
  type HoleExpectedType,
  type HoleKind,
  type HoleTone,
  inferExpectedTypeForOperator,
  inferReturnTypeForOperator,
  isHoleMarkerText,
  normalizeExpectedType,
  type PreviewParseStatus,
  shouldAllowPreviewRun,
  shouldBlockProofWithHoles,
} from "@lionlang/core/evaluation/hole-kernel";
