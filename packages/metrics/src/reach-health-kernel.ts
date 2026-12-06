// Generated from specs/metrics/reach-health-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure straggler threshold, unreached production-file mass, and post-snapshot read-trace calibration outcome kernel for @lionlang/metrics.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isDurationStraggler is monotone in duration and isShareStraggler is always false below minPkgSeconds (proved: true, proof/valid?: true)
 * - [prove] isCommandTestName identifies command checks vs file test paths (proved: true, proof/valid?: true)
 * - [prove] isStrictlyAfterSnapshot rejects concurrent and pre-snapshot events (proved: true, proof/valid?: true)
 * - [prove] classifyReadTraceOutcome guarantees defect always dominates clean and absence of evidence yields unknown (proved: true, proof/valid?: true)
 * - [prove] computeUnreachedFileCount satisfies non-negativity and conservation bounded by totalProdFiles (proved: true, proof/valid?: true)
 * - [prove] computeReadTraceCoveragePercent hits exact boundary values (proved: true, proof/valid?: true)
 */

export type ReadTraceOutcome = "defect" | "clean" | "unknown";

/** Returns true for command-style reach-map entries containing ': '. */
export const isCommandTestName = (testName: string): boolean =>
  (testName).includes(": ");

/** True iff test wall-clock duration meets or exceeds maxSeconds. */
export const isDurationStraggler = (seconds: number, maxSeconds: number): boolean =>
  seconds >= maxSeconds;

/** True iff package total meets minPkgSeconds and test share meets or exceeds maxShare. */
export const isShareStraggler = (pkgTotal: number, minPkgSeconds: number, seconds: number, maxShare: number): boolean =>
  (pkgTotal > 0) && (pkgTotal >= minPkgSeconds) && (seconds >= (pkgTotal * maxShare));

/** True iff an event timestamp occurred strictly after a read-trace snapshot timestamp so pre-snapshot or concurrent defects are never misattributed. */
export const isStrictlyAfterSnapshot = (eventAt: number, snapshotAt: number): boolean =>
  eventAt > snapshotAt;

/** Automatic read-trace outcome classifier: any later defect or failing run always labels 'defect', otherwise any later passing run labels 'clean', else 'unknown'. */
export const classifyReadTraceOutcome = (hasLaterDefect: boolean, hasLaterFailingRun: boolean, hasLaterPassingRun: boolean): ReadTraceOutcome => {
  if (hasLaterDefect || hasLaterFailingRun) {
    return "defect";
  }
  if (hasLaterPassingRun) {
    return "clean";
  }
  return "unknown";
};

/** Computes integer read-trace prediction coverage in [0, 100]; returns 100 when nothing was read outside prediction (readCount <= 0). */
export const computeReadTraceCoveragePercent = (overlapCount: number, readCount: number): number => {
  if (readCount <= 0) {
    return 100;
  }
  if (overlapCount <= 0) {
    return 0;
  }
  if (overlapCount >= readCount) {
    return 100;
  }
  return Math.floor(((overlapCount * 100) / readCount));
};

/** Computes non-negative unreached production file mass: max(0, max(0, totalProdFiles) - max(0, reachedProdFiles)). */
export const computeUnreachedFileCount = (totalProdFiles: number, reachedProdFiles: number): number => {
  const t = totalProdFiles < 0 ? 0 : totalProdFiles;
  const r = reachedProdFiles < 0 ? 0 : reachedProdFiles;
  if (r >= t) {
    return 0;
  }
  return t - r;
};
