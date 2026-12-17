/**
 * DuckDB-inspired framed Unicode EXPLAIN ANALYZE query-stats tree profiler with
 * timing-heat classification, folding, and monotonic progress bar integration
 * for `@lionlang/cli`.
 */

import {
  type ProfilerTreeNodeView,
  type ProfilerTreeSummary,
  styleAnsi,
} from "@lionlang/ui/duckbox";
import {
  classifyTimingHeat,
  type ProfilerOperatorKind,
  resolveColorEnabled,
  shouldFoldProfilerNode,
  type TimingHeat,
} from "@lionlang/ui/duckbox-kernel";

export {
  buildQueryStatsTreeUiNode,
  createMonotonicProgressTracker,
  type MonotonicProgressTracker,
  type ProfilerTreeNodeView,
  type ProfilerTreeSummary,
  type ProgressBarRenderOptions,
  type ProgressBarState,
  renderMonotonicProgressBar,
} from "@lionlang/ui/duckbox";

export interface ClauseStats {
  readonly bindsIn: readonly string[];
  readonly bindsOut: readonly string[];
  readonly clause: string;
  readonly expansion: number;
  readonly ms: number;
  readonly rowsIn: number;
  readonly rowsOut: number;
}

export interface QueryStatsWarning {
  readonly clause: string;
  readonly message: string;
}

export interface QueryStatsReport {
  readonly clauses: readonly ClauseStats[];
  readonly resultCount: number;
  readonly topExpansions: readonly ClauseStats[];
  readonly totalMs: number;
  readonly warnings: readonly QueryStatsWarning[];
}

export interface ProfilerTreeOptions {
  readonly ascii?: boolean | undefined;
  readonly boxWidth?: number | undefined;
  readonly colorOptIn?: boolean | undefined;
  readonly isTty?: boolean | undefined;
  readonly maxDepth?: number | undefined;
  readonly minSharePct?: number | undefined;
  readonly noColor?: boolean | undefined;
  readonly noFold?: boolean | undefined;
}

export interface ProfilerTreeRenderResult {
  readonly folded: boolean;
  readonly heatCounts: Readonly<Record<TimingHeat, number>>;
  readonly hiddenCount: number;
  readonly maxRenderWidth: number;
  readonly rendered: string;
  readonly summary: ProfilerTreeSummary;
}

export interface QueryStatsEnvelope {
  readonly rows: readonly unknown[];
  readonly stats: QueryStatsReport;
}

export const DEFAULT_PROFILER_BOX_WIDTH: number = 44;

export const DEFAULT_FOLD_MAX_DEPTH: number = 12;

export const DEFAULT_FOLD_MIN_SHARE_PCT: number = 2;

/** Classifies a Lion Datalog clause into DuckDB-style operator buckets (`scan`, `join`, `aggregate`, `filter`, `order`, `project`). */
export const classifyClauseOperator = (
  clause: string,
  bindsInCount: number
): ProfilerOperatorKind => {
  const lc = clause.toLowerCase();
  if (
    lc.includes("aggregate") ||
    lc.includes("count") ||
    lc.includes("quantile") ||
    lc.includes("sum")
  ) {
    return "aggregate";
  }
  if (lc.includes("order") || lc.includes("sort")) {
    return "order";
  }
  if (
    lc.startsWith("(not ") ||
    lc.startsWith('["not"') ||
    lc.startsWith('["when"') ||
    lc.startsWith("(=") ||
    lc.startsWith('["="') ||
    lc.startsWith("(<") ||
    lc.startsWith("(>")
  ) {
    return "filter";
  }
  if (bindsInCount > 0) {
    return "join";
  }
  return "scan";
};

/** Type guard identifying a `{ rows, stats: QueryStatsReport }` query profile result. */
export const isQueryStatsEnvelope = (
  value: unknown
): value is QueryStatsEnvelope => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  if (!Array.isArray(rec.rows)) {
    return false;
  }
  const st = rec.stats;
  if (typeof st !== "object" || st === null || Array.isArray(st)) {
    return false;
  }
  const stRec = st as Record<string, unknown>;
  return (
    Array.isArray(stRec.clauses) &&
    typeof stRec.totalMs === "number" &&
    typeof stRec.resultCount === "number"
  );
};

const HEAT_ANSI_CODE_TABLE: Readonly<Record<string, string>> = {
  critical: "1;31",
  high: "1;33",
  moderate: "36",
};

/** Maps `TimingHeat` to ANSI SGR foreground color codes. */
export const heatAnsiCode = (heat: TimingHeat): string =>
  HEAT_ANSI_CODE_TABLE[heat] ?? "2";

/** Clips a line to `innerWidth` characters using an ellipsis when needed. */
export const clipToWidth = (
  text: string,
  innerWidth: number,
  ascii: boolean
): string => {
  if (text.length <= innerWidth) {
    return text;
  }
  const el = ascii ? "..." : "…";
  if (innerWidth <= el.length) {
    return text.slice(0, innerWidth);
  }
  return `${text.slice(0, innerWidth - el.length)}${el}`;
};

/** Renders a single DuckDB-style framed box for a query-stats tree node with top/bottom connector pins. */
export const renderFramedBox = (
  bodyLines: readonly string[],
  innerWidth: number,
  hasTopPin: boolean,
  hasBottomPin: boolean,
  ascii: boolean,
  headerAnsi: string,
  color: boolean
): readonly string[] => {
  const lt = ascii ? "+" : "┌";
  const rt = ascii ? "+" : "┐";
  const ld = ascii ? "+" : "└";
  const rd = ascii ? "+" : "┘";
  const hCh = ascii ? "-" : "─";
  const vCh = ascii ? "|" : "│";
  const tPin = ascii ? "+" : "┴";
  const bPin = ascii ? "+" : "┬";
  const totalSpan = innerWidth + 2;
  const leftSpan = Math.floor(totalSpan / 2);
  const rightSpan = totalSpan - leftSpan - 1;
  const topBar = hasTopPin
    ? `${lt}${hCh.repeat(leftSpan)}${tPin}${hCh.repeat(rightSpan)}${rt}`
    : `${lt}${hCh.repeat(totalSpan)}${rt}`;
  const botBar = hasBottomPin
    ? `${ld}${hCh.repeat(leftSpan)}${bPin}${hCh.repeat(rightSpan)}${rd}`
    : `${ld}${hCh.repeat(totalSpan)}${rd}`;
  const out: string[] = [topBar];
  for (let idx = 0; idx < bodyLines.length; idx += 1) {
    const clipped = clipToWidth(bodyLines[idx] ?? "", innerWidth, ascii);
    const padded = `${clipped}${" ".repeat(innerWidth - clipped.length)}`;
    const styled =
      idx === 0 && headerAnsi.length > 0
        ? styleAnsi(padded, headerAnsi, color)
        : padded;
    out.push(`${vCh} ${styled} ${vCh}`);
  }
  out.push(botBar);
  return out;
};

/** Transforms a `QueryStatsReport` into structured `ProfilerTreeNodeView` nodes with timing heat and folding flags. */
export const buildProfilerTreeSummary = (
  report: QueryStatsReport,
  options?: ProfilerTreeOptions | undefined
): ProfilerTreeSummary => {
  const opts = options ?? {};
  const noFold = opts.noFold === true;
  const maxDepth = opts.maxDepth ?? DEFAULT_FOLD_MAX_DEPTH;
  const minSharePct = opts.minSharePct ?? DEFAULT_FOLD_MIN_SHARE_PCT;
  const clauses = report.clauses;
  let sumClauseMs = 0;
  for (const c of clauses) {
    sumClauseMs += c.ms;
  }
  const denomMs = report.totalMs > 0 ? report.totalMs : sumClauseMs;
  const warningByClause = new Map<string, string>();
  for (const w of report.warnings) {
    warningByClause.set(w.clause, w.message);
  }
  const nodes: ProfilerTreeNodeView[] = [];
  let foldedCount = 0;
  for (let i = 0; i < clauses.length; i += 1) {
    const cl = clauses[i] as ClauseStats;
    const depth = i + 1;
    const sharePct =
      denomMs > 0
        ? (cl.ms * 100) / denomMs
        : clauses.length > 0
          ? 100 / clauses.length
          : 0;
    const heat = classifyTimingHeat(sharePct);
    const folded =
      !noFold && shouldFoldProfilerNode(depth, maxDepth, sharePct, minSharePct);
    if (folded) {
      foldedCount += 1;
    }
    const warnMsg = warningByClause.get(cl.clause);
    nodes.push({
      bindsIn: cl.bindsIn,
      bindsOut: cl.bindsOut,
      clause: cl.clause,
      depth,
      expansion: cl.expansion,
      folded,
      heat,
      id: `clause-${i}`,
      ms: cl.ms,
      operatorKind: classifyClauseOperator(cl.clause, cl.bindsIn.length),
      rowsIn: cl.rowsIn,
      rowsOut: cl.rowsOut,
      sharePct,
      warning: warnMsg,
    });
  }
  return {
    clauseCount: clauses.length,
    foldedCount,
    nodes,
    resultCount: report.resultCount,
    totalMs: report.totalMs,
    warnings: report.warnings.map((w) => w.message),
  };
};

/** Renders a DuckDB EXPLAIN ANALYZE framed Unicode (or ASCII) query-stats tree with timing-heat classification, ANSI gating, and low-heat folding. */
export const renderQueryStatsTree = (
  report: QueryStatsReport,
  options?: ProfilerTreeOptions | undefined
): ProfilerTreeRenderResult => {
  const opts = options ?? {};
  const ascii = opts.ascii === true;
  const innerWidth = Math.max(28, opts.boxWidth ?? DEFAULT_PROFILER_BOX_WIDTH);
  const isTty = opts.isTty ?? process.stdout.isTTY === true;
  const noColor = opts.noColor ?? process.env.NO_COLOR !== undefined;
  const color = resolveColorEnabled(isTty, noColor, opts.colorOptIn !== false);
  const summary = buildProfilerTreeSummary(report, options);
  const visibleNodes = summary.nodes.filter((n) => !n.folded);
  const hasChildren = visibleNodes.length > 0 || summary.foldedCount > 0;
  const sepLine = (ascii ? "-" : "─").repeat(innerWidth);
  const connPad = " ".repeat(1 + Math.floor((innerWidth + 2) / 2));
  const connLine = `${connPad}${ascii ? "|" : "│"}`;
  const lines: string[] = [];
  const headerLines = [
    "QUERY PLAN PROFILE",
    sepLine,
    `Total Time:  ${summary.totalMs.toFixed(2)} ms`,
    `Result Rows: ${summary.resultCount}`,
    `Clauses:     ${summary.clauseCount}${summary.foldedCount > 0 ? ` (${summary.foldedCount} folded)` : ""}`,
  ];
  for (const hl of renderFramedBox(
    headerLines,
    innerWidth,
    false,
    hasChildren,
    ascii,
    "1;36",
    color
  )) {
    lines.push(hl);
  }
  const totalRenderedBoxes =
    visibleNodes.length + (summary.foldedCount > 0 ? 1 : 0);
  for (let idx = 0; idx < visibleNodes.length; idx += 1) {
    const node = visibleNodes[idx];
    if (node === undefined) {
      continue;
    }
    const hasNext = idx + 1 < totalRenderedBoxes;
    lines.push(connLine);
    const nodeLines: string[] = [
      `${node.operatorKind.toUpperCase()} [${node.heat} ${node.sharePct.toFixed(1)}%]`,
      node.clause,
      sepLine,
      `Time:  ${node.ms.toFixed(2)} ms`,
      `Rows:  ${node.rowsIn} -> ${node.rowsOut} (x${node.expansion.toFixed(2)})`,
      `Binds: [${node.bindsIn.join(", ")}] -> [${node.bindsOut.join(", ")}]`,
    ];
    if (node.warning !== undefined) {
      nodeLines.push(`WARN:  ${node.warning}`);
    }
    for (const bl of renderFramedBox(
      nodeLines,
      innerWidth,
      true,
      hasNext,
      ascii,
      heatAnsiCode(node.heat),
      color
    )) {
      lines.push(bl);
    }
  }
  if (summary.foldedCount > 0) {
    lines.push(connLine);
    const foldLines = [
      `FOLDED (${summary.foldedCount} low-heat clause(s))`,
      "Pass --no-fold to expand all clauses",
    ];
    for (const fl of renderFramedBox(
      foldLines,
      innerWidth,
      true,
      false,
      ascii,
      "2",
      color
    )) {
      lines.push(fl);
    }
  }
  const heatCounts: Record<TimingHeat, number> = {
    critical: 0,
    high: 0,
    low: 0,
    moderate: 0,
  };
  for (const n of summary.nodes) {
    heatCounts[n.heat] += 1;
  }
  let maxW = 0;
  for (const ln of lines) {
    if (ln.length > maxW) {
      maxW = ln.length;
    }
  }
  return {
    folded: summary.foldedCount > 0,
    heatCounts,
    hiddenCount: summary.foldedCount,
    maxRenderWidth: maxW,
    rendered: lines.join("\n"),
    summary,
  };
};
