// Generated from specs/ui/duckbox-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for DuckDB-inspired DuckBox TTY table rendering, non-TTY pipe JSON safety, middle-elision conservation, large-number footer gating, query-stats timing-heat folding, and monotonic progress bars.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] computeElisionPlan agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] resolveOutputFormat enforces unconditional json on non-TTY pipes unless explicit format given (proved: true, proof/valid?: true)
 * - [prove] resolveColorEnabled forbids ANSI escape output on non-TTY pipes and when NO_COLOR is set (proved: true, proof/valid?: true)
 * - [prove] computeElisionPlan conserves head + tail + hidden === total across elided and unelided tables (proved: true, proof/valid?: true)
 * - [prove] shouldRenderLargeNumberFooter fires strictly for footer mode with single row and large number (proved: true, proof/valid?: true)
 * - [prove] classifyLargeNumberScale partitions magnitude thresholds deterministically (proved: true, proof/valid?: true)
 * - [prove] classifyTimingHeat and shouldFoldProfilerNode protect root and hot nodes while folding cold nodes (proved: true, proof/valid?: true)
 * - [prove] advanceMonotonicProgress clamps to [0, 100] and never regresses (proved: true, proof/valid?: true)
 */

export interface ElisionPlan {
  readonly elided: boolean;
  readonly head: number;
  readonly hidden: number;
  readonly tail: number;
}

export type DuckBoxFormat = "json" | "box" | "markdown" | "csv";

export type LargeNumberMode = "none" | "footer" | "all";

export type LargeNumberScale = "none" | "thousand" | "million" | "billion" | "trillion" | "quadrillion";

export type TimingHeat = "critical" | "high" | "moderate" | "low";

export type ProfilerOperatorKind = "scan" | "join" | "aggregate" | "filter" | "order" | "project";

/** Caveat gate (dk-c-cli-tty-pipe-script-breakage): returns explicit format if valid; otherwise unconditionally returns json on non-TTY/piped stdout, and returns box only when isTty and ttyOptIn are both true. */
export const resolveOutputFormat = (explicitFormat: string, isTty: boolean, ttyOptIn: boolean): DuckBoxFormat => {
  if (explicitFormat === "box") {
    return "box";
  }
  if (explicitFormat === "markdown") {
    return "markdown";
  }
  if (explicitFormat === "csv") {
    return "csv";
  }
  if (explicitFormat === "json") {
    return "json";
  }
  if (isTty && ttyOptIn) {
    return "box";
  }
  return "json";
};

/** ANSI styling gate: never emits escape codes on non-TTY streams or when NO_COLOR is set; enabled only when isTty && !noColorEnv && colorOptIn. */
export const resolveColorEnabled = (isTty: boolean, noColorEnv: boolean, colorOptIn: boolean): boolean =>
  isTty && !(noColorEnv) && colorOptIn;

/** Computes the number of leading items shown in a middle-elided DuckBox row or column layout. */
export const computeElisionHead = (total: number, maxVisible: number): number => {
  if (total <= 0) {
    return 0;
  }
  if ((maxVisible <= 0) || (total <= maxVisible)) {
    return total;
  }
  if (maxVisible === 1) {
    return 1;
  }
  return Math.floor(((maxVisible + 1) / 2));
};

/** Computes the number of trailing items shown after the middle-elision marker. */
export const computeElisionTail = (total: number, maxVisible: number): number =>
  (total <= 0) || (maxVisible <= 1) || (total <= maxVisible) ? 0 : (maxVisible - computeElisionHead(total, maxVisible));

/** Computes the exact number of middle-elided hidden items (conserving head + tail + hidden === total). */
export const computeElisionHidden = (total: number, maxVisible: number): number =>
  (total <= 0) || (maxVisible <= 0) || (total <= maxVisible) ? 0 : (total - maxVisible);

/** Returns the complete middle-elision plan { elided, head, hidden, tail } for DuckBox rows or columns. */
export const computeElisionPlan = (total: number, maxVisible: number): ElisionPlan => {
  const head = computeElisionHead(total, maxVisible);
  const tail = computeElisionTail(total, maxVisible);
  const hidden = computeElisionHidden(total, maxVisible);
  return { "elided": (hidden > 0), head, hidden, tail };
};

/** Matches DuckDB LargeNumberRendering::FOOTER: renders a second human-readable footer row iff mode is footer, rowCount === 1, and at least one numeric cell is >= 1000 in magnitude. */
export const shouldRenderLargeNumberFooter = (mode: LargeNumberMode, rowCount: number, hasLargeNumber: boolean): boolean =>
  (mode === "footer") && (rowCount === 1) && hasLargeNumber;

/** Classifies a non-negative numeric magnitude into DuckDB human-readable large-number scale buckets. */
export const classifyLargeNumberScale = (absValue: number): LargeNumberScale => {
  if (absValue >= 1000000000000000) {
    return "quadrillion";
  }
  if (absValue >= 1_000_000_000_000) {
    return "trillion";
  }
  if (absValue >= 1_000_000_000) {
    return "billion";
  }
  if (absValue >= 1_000_000) {
    return "million";
  }
  if (absValue >= 1000) {
    return "thousand";
  }
  return "none";
};

/** Maps a query clause's timing percentage [0..100] onto DuckDB TreeRenderType heat categories: critical (>=50%), high (>=20%), moderate (>=5%), or low (<5%). */
export const classifyTimingHeat = (sharePct: number): TimingHeat => {
  if (sharePct >= 50) {
    return "critical";
  }
  if (sharePct >= 20) {
    return "high";
  }
  if (sharePct >= 5) {
    return "moderate";
  }
  return "low";
};

/** Determines whether a visual query-stats profiler tree node should be folded: root (depth<=0) is never folded, nodes beyond maxDepth fold, high/critical nodes (>=20%) stay visible within maxDepth, and low-share nodes below minSharePct fold. */
export const shouldFoldProfilerNode = (depth: number, maxDepth: number, sharePct: number, minSharePct: number): boolean =>
  !(depth <= 0) && ((depth > maxDepth) || (!(sharePct >= 20) && (sharePct < minSharePct)));

/** Clamps a raw progress percentage strictly into [0, 100]. */
export const clampProgressPct = (rawPct: number): number => {
  if (rawPct < 0) {
    return 0;
  }
  if (rawPct > 100) {
    return 100;
  }
  return rawPct;
};

/** Advances a monotonic progress percentage in [0, 100] matching DuckDB verify_progress.json: output is bounded in [0, 100] and never regresses below clamped prevPct. */
export const advanceMonotonicProgress = (prevPct: number, nextRawPct: number): number => {
  const prev = clampProgressPct(prevPct);
  const next = clampProgressPct(nextRawPct);
  if (next > prev) {
    return next;
  }
  return prev;
};
