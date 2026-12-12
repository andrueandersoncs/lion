// Generated from specs/ui/verify-color-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified WCAG 2.1 contrast thresholds, touch-target floor, and responsive grid-fit invariants for @lionlang/ui/verify.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] meetsTouchTargetFloor agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] meetsWcagContrast agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] responsiveGridFits agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] responsiveMinWidthRequired agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] wcagContrastThreshold is strictly monotonic from AA to AAA for both normal and large text (proved: true, proof/valid?: true)
 * - [prove] AAA contrast always implies AA contrast for any ratio (proved: true, proof/valid?: true)
 * - [prove] meetsTouchTargetFloor rejects any control narrower or shorter than minTarget (proved: true, proof/valid?: true)
 * - [prove] responsiveGridFits holds whenever viewportMin equals exact required width (proved: true, proof/valid?: true)
 */

/** Returns the minimum WCAG 2.1 contrast ratio required for the given conformance level ('AA' | 'AAA') and text size. */
export const wcagContrastThreshold = (level: string, largeText: boolean): number => {
  if ((level === "AAA") && largeText) {
    return 4.5;
  }
  if (level === "AAA") {
    return 7;
  }
  if (largeText) {
    return 3;
  }
  return 4.5;
};

/** Returns true iff measured contrast ratio meets or exceeds the WCAG 2.1 threshold. */
export const meetsWcagContrast = (ratio: number, level: string, largeText: boolean): boolean =>
  ratio >= wcagContrastThreshold(level, largeText);

/** Returns true iff both width and height meet or exceed the minimum accessible touch target size. */
export const meetsTouchTargetFloor = (width: number, height: number, minTarget: number): boolean =>
  (width >= minTarget) && (height >= minTarget);

/** Computes the exact minimum viewport width required for a multi-column grid without overflow. */
export const responsiveMinWidthRequired = (columns: number, minColumnWidth: number, gap: number, padding: number): number =>
  (columns * minColumnWidth) + ((columns - 1) * gap) + (2 * padding);

/** Returns true iff a grid of columns fits within viewportMin with non-negative slack. */
export const responsiveGridFits = (columns: number, minColumnWidth: number, gap: number, padding: number, viewportMin: number): boolean =>
  responsiveMinWidthRequired(columns, minColumnWidth, gap, padding) <= viewportMin;
