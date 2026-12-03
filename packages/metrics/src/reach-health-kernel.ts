// Generated from specs/metrics/reach-health-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure straggler threshold and command-test classification kernel for @lionlang/metrics.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isDurationStraggler is monotone in duration and isShareStraggler is always false below minPkgSeconds (proved: true, proof/valid?: true)
 * - [prove] isCommandTestName identifies command checks vs file test paths (proved: true, proof/valid?: true)
 */

/** Returns true for command-style reach-map entries containing ': '. */
export const isCommandTestName = (testName: string): boolean =>
  (testName).includes(": ");

/** True iff test wall-clock duration meets or exceeds maxSeconds. */
export const isDurationStraggler = (seconds: number, maxSeconds: number): boolean =>
  seconds >= maxSeconds;

/** True iff package total meets minPkgSeconds and test share meets or exceeds maxShare. */
export const isShareStraggler = (pkgTotal: number, minPkgSeconds: number, seconds: number, maxShare: number): boolean =>
  (pkgTotal > 0) && (pkgTotal >= minPkgSeconds) && (seconds >= (pkgTotal * maxShare));
