/**
 * DuckDB-inspired DuckBox table renderer (--format box|markdown|csv|json with middle-elision, type subtitles, and large-number footers), monotonic progress bar, and declarative @lionlang/ui builders for summarize and query-stats profiler trees.
 */

import {
  advanceMonotonicProgress,
  clampProgressPct,
  classifyLargeNumberScale,
  computeElisionPlan,
  type DuckBoxFormat,
  type LargeNumberMode,
  type ProfilerOperatorKind,
  shouldRenderLargeNumberFooter,
  type TimingHeat,
} from "./duckbox-kernel.ts";
import {
  normalizeChildren,
  type UiChild,
  type UiKind,
  type UiNode,
  type UiProps,
} from "./types.ts";

export interface DuckBoxColumn {
  readonly align?: "left" | "right" | undefined;
  readonly name: string;
  readonly type?: string | undefined;
}

export interface DuckBoxTableInput {
  readonly columns: readonly DuckBoxColumn[];
  readonly rows: readonly (readonly unknown[])[];
  readonly title?: string | undefined;
}

export interface DuckBoxRenderOptions {
  readonly ascii?: boolean | undefined;
  readonly color?: boolean | undefined;
  readonly format?: DuckBoxFormat | undefined;
  readonly hiddenRowsHint?: string | undefined;
  readonly largeNumberMode?: LargeNumberMode | undefined;
  readonly maxCols?: number | undefined;
  readonly maxColWidth?: number | undefined;
  readonly maxRows?: number | undefined;
  readonly maxWidth?: number | undefined;
  readonly nullValue?: string | undefined;
  readonly showTypes?: boolean | undefined;
}

export interface DuckBoxRenderResult {
  readonly format: DuckBoxFormat;
  readonly hasLargeNumberFooter: boolean;
  readonly hiddenCols: number;
  readonly hiddenRows: number;
  readonly maxRenderWidth: number;
  readonly rendered: string;
  readonly shownCols: number;
  readonly shownRows: number;
  readonly totalCols: number;
  readonly totalRows: number;
}

export interface SummarizeColumnProfile {
  readonly avg: number | null;
  readonly column_name: string;
  readonly column_type: string;
  readonly count: number;
  readonly distinct: number;
  readonly max: unknown;
  readonly min: unknown;
  readonly null_count: number;
  readonly null_percentage: string;
  readonly q25: number | null;
  readonly q50: number | null;
  readonly q75: number | null;
  readonly relation?: string | undefined;
  readonly std: number | null;
}

export interface ProfilerTreeNodeView {
  readonly bindsIn: readonly string[];
  readonly bindsOut: readonly string[];
  readonly clause: string;
  readonly depth: number;
  readonly expansion: number;
  readonly folded: boolean;
  readonly heat: TimingHeat;
  readonly id: string;
  readonly ms: number;
  readonly operatorKind: ProfilerOperatorKind;
  readonly rowsIn: number;
  readonly rowsOut: number;
  readonly sharePct: number;
  readonly warning?: string | undefined;
}

export interface ProfilerTreeSummary {
  readonly clauseCount: number;
  readonly foldedCount: number;
  readonly nodes: readonly ProfilerTreeNodeView[];
  readonly resultCount: number;
  readonly totalMs: number;
  readonly warnings: readonly string[];
}

export interface ProgressBarState {
  readonly completed: number;
  readonly done: boolean;
  readonly label: string;
  readonly pct: number;
  readonly total: number;
}

export interface ProgressBarRenderOptions {
  readonly ascii?: boolean | undefined;
  readonly color?: boolean | undefined;
  readonly width?: number | undefined;
}

export interface MonotonicProgressTracker {
  readonly advance: (completed: number, label?: string) => ProgressBarState;
  readonly advancePct: (rawPct: number, label?: string) => ProgressBarState;
  readonly finish: (label?: string) => ProgressBarState;
  readonly state: () => ProgressBarState;
}

export interface BoxChars {
  readonly dmiddle: string;
  readonly dot: string;
  readonly ellipsis: string;
  readonly h: string;
  readonly ld: string;
  readonly lmiddle: string;
  readonly lt: string;
  readonly middle: string;
  readonly rd: string;
  readonly rmiddle: string;
  readonly rt: string;
  readonly tmiddle: string;
  readonly v: string;
}

export interface ResolvedDuckBoxConfig {
  readonly ascii: boolean;
  readonly color: boolean;
  readonly format: DuckBoxFormat;
  readonly hiddenRowsHint: string;
  readonly largeNumberMode: LargeNumberMode;
  readonly maxCols: number;
  readonly maxColWidth: number;
  readonly maxRows: number;
  readonly maxWidth: number;
  readonly nullValue: string;
  readonly showTypes: boolean;
}

export interface VisibleColumnSpec {
  readonly align: "left" | "right";
  readonly elidedMarker: boolean;
  readonly name: string;
  readonly sourceIndex: number;
  readonly type: string;
}

export const UNICODE_BOX_CHARS: BoxChars = {
  dmiddle: "┴",
  dot: "·",
  ellipsis: "…",
  h: "─",
  ld: "└",
  lmiddle: "├",
  lt: "┌",
  middle: "┼",
  rd: "┘",
  rmiddle: "┤",
  rt: "┐",
  tmiddle: "┬",
  v: "│",
};

export const ASCII_BOX_CHARS: BoxChars = {
  dmiddle: "+",
  dot: ".",
  ellipsis: "...",
  h: "-",
  ld: "+",
  lmiddle: "+",
  lt: "+",
  middle: "+",
  rd: "+",
  rmiddle: "+",
  rt: "+",
  tmiddle: "+",
  v: "|",
};

export const DEFAULT_MAX_ROWS: number = 20;

export const DEFAULT_MAX_COL_WIDTH: number = 24;

export const DEFAULT_MAX_WIDTH: number = 100;

/** Constructs a pure JSON UiNode with normalized children. */
export const makeUi = (
  kind: UiKind,
  props: UiProps,
  children: readonly unknown[]
): UiNode => ({ $ui: kind, children: normalizeChildren(children), props });

/** Returns true for non-null plain object records. */
export const isPlainRecord = (
  value: unknown
): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null);

/** Extracts a finite JS number from a number or Lion Exact value, returning undefined otherwise. */
export const extractNumericValue = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "bigint") {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  if (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { readonly valueOf?: unknown }).valueOf === "function"
  ) {
    const prim = (value as { readonly valueOf: () => unknown }).valueOf();
    if (typeof prim === "number" && Number.isFinite(prim)) {
      return prim;
    }
  }
  return undefined;
};

/** Formats numbers with magnitude >= 1000 into DuckDB human-readable large-number labels (thousand, million, billion, trillion, quadrillion). */
export const formatLargeNumberHuman = (value: number): string => {
  if (!Number.isFinite(value)) {
    return "";
  }
  const absVal = Math.abs(value);
  const scale = classifyLargeNumberScale(absVal);
  if (scale === "none") {
    return "";
  }
  const divisor =
    scale === "quadrillion"
      ? 1_000_000_000_000_000
      : scale === "trillion"
        ? 1_000_000_000_000
        : scale === "billion"
          ? 1_000_000_000
          : scale === "million"
            ? 1_000_000
            : 1000;
  const scaled = (value / divisor).toFixed(2);
  return `${scaled} ${scale}`;
};

/** Infers a readable DuckBox column type subtitle from a Lion value. */
export const inferScalarTypeName = (value: unknown): string => {
  if (value === null || value === undefined) {
    return "null";
  }
  if (typeof value === "boolean") {
    return "boolean";
  }
  if (typeof value === "string") {
    return "string";
  }
  const num = extractNumericValue(value);
  if (num !== undefined) {
    return Number.isInteger(num) ? "integer" : "number";
  }
  return "json";
};

/** Widens two DuckBox column type subtitle labels monotonically. */
export const mergeColumnTypeName = (a: string, b: string): string => {
  if (a === "" || a === "null") {
    return b;
  }
  if (b === "" || b === "null") {
    return a;
  }
  if (a === b) {
    return a;
  }
  if (
    (a === "integer" && b === "number") ||
    (a === "number" && b === "integer")
  ) {
    return "number";
  }
  return "mixed";
};

/** Formats a single Lion cell value for DuckBox/Markdown/CSV rendering without leaking newlines. */
export const formatCellValue = (value: unknown, nullValue = "NULL"): string => {
  if (value === null || value === undefined) {
    return nullValue;
  }
  if (typeof value === "string") {
    return value.replaceAll("\n", "\\n");
  }
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return String(value);
  }
  const num = extractNumericValue(value);
  if (num !== undefined) {
    return String(value);
  }
  return JSON.stringify(value);
};

/** Truncates a string to maxWidth characters using the configured ellipsis token. */
export const truncateText = (
  text: string,
  maxWidth: number,
  ellipsis: string
): string => {
  if (maxWidth <= 0 || text.length <= maxWidth) {
    return text;
  }
  const eLen = ellipsis.length;
  if (maxWidth <= eLen) {
    return text.slice(0, maxWidth);
  }
  return `${text.slice(0, maxWidth - eLen)}${ellipsis}`;
};

/** Pads text to exact width with left or right alignment. */
export const padCell = (
  text: string,
  width: number,
  align: "left" | "right"
): string => {
  const gap = width - text.length;
  if (gap <= 0) {
    return text;
  }
  const pad = " ".repeat(gap);
  return align === "right" ? `${pad}${text}` : `${text}${pad}`;
};

/** Wraps text with an ANSI SGR escape code strictly when colorEnabled is true. */
export const styleAnsi = (
  text: string,
  code: string,
  colorEnabled: boolean
): string => (colorEnabled ? `[${code}m${text}[0m` : text);

/** Infers DuckBox column type subtitles and numeric right-alignment from row samples. */
export const inferColumnSpecs = (
  names: readonly string[],
  rows: readonly (readonly unknown[])[]
): readonly DuckBoxColumn[] => {
  const out = [] as DuckBoxColumn[];
  for (let colIdx = 0; colIdx < names.length; colIdx += 1) {
    let colType = "null";
    for (const row of rows) {
      colType = mergeColumnTypeName(colType, inferScalarTypeName(row[colIdx]));
    }
    const isNum = colType === "integer" || colType === "number";
    out.push({
      align: isNum ? "right" : "left",
      name: names[colIdx] ?? "",
      type: colType,
    });
  }
  return out;
};

/** Converts Lion evaluation outputs (array of records, array of tuples, or single record) into a DuckBoxTableInput. */
export const normalizeToDuckBoxTable = (
  value: unknown
): DuckBoxTableInput | undefined => {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return {
        columns: [{ align: "left", name: "value", type: "null" }],
        rows: [],
      };
    }
    if (isPlainRecord(value[0])) {
      return normalizeRecordArray(value);
    }
    if (Array.isArray(value[0])) {
      return normalizeTupleArray(value);
    }
    {
      const rows = value.map((item) => [item]);
      return { columns: inferColumnSpecs(["value"], rows), rows };
    }
  }
  if (isPlainRecord(value)) {
    const keys = Object.keys(value);
    const row = keys.map((k) => value[k]);
    const rows = [row];
    return { columns: inferColumnSpecs(keys, rows), rows };
  }
  return undefined;
};

/** Converts an array of plain records into a columnar DuckBoxTableInput preserving key encounter order. */
export const normalizeRecordArray = (
  items: readonly unknown[]
): DuckBoxTableInput => {
  const keySet = new Set();
  const names = [] as string[];
  for (const item of items) {
    if (isPlainRecord(item)) {
      for (const k of Object.keys(item)) {
        if (!keySet.has(k)) {
          keySet.add(k);
          names.push(k);
        }
      }
    }
  }
  const rows = items.map((item) =>
    isPlainRecord(item)
      ? names.map((k) => item[k])
      : names.map((_k, idx) => (idx === 0 ? item : null))
  );
  return { columns: inferColumnSpecs(names, rows), rows };
};

/** Converts an array of tuple arrays into a DuckBoxTableInput with col_0..col_N column names. */
export const normalizeTupleArray = (
  items: readonly unknown[]
): DuckBoxTableInput => {
  let maxArity = 0;
  for (const item of items) {
    if (Array.isArray(item) && item.length > maxArity) {
      maxArity = item.length;
    }
  }
  const names = [] as string[];
  for (let i = 0; i < maxArity; i += 1) {
    names.push(`col_${i}`);
  }
  const rows = items.map((item) =>
    Array.isArray(item)
      ? names.map((_n, idx) => (idx < item.length ? item[idx] : null))
      : names.map((_n, idx) => (idx === 0 ? item : null))
  );
  return { columns: inferColumnSpecs(names, rows), rows };
};

/** Fills default DuckBoxRenderOptions matching DuckDB BoxRendererConfig defaults. */
export const resolveDuckBoxConfig = (
  options?: DuckBoxRenderOptions | undefined
): ResolvedDuckBoxConfig => {
  const opts = options ?? {};
  return {
    ascii: opts.ascii === true,
    color: opts.color === true,
    format: opts.format ?? "box",
    hiddenRowsHint: opts.hiddenRowsHint ?? "",
    largeNumberMode: opts.largeNumberMode ?? "footer",
    maxCols: opts.maxCols ?? 0,
    maxColWidth: opts.maxColWidth ?? DEFAULT_MAX_COL_WIDTH,
    maxRows: opts.maxRows ?? DEFAULT_MAX_ROWS,
    maxWidth: opts.maxWidth ?? DEFAULT_MAX_WIDTH,
    nullValue: opts.nullValue ?? "NULL",
    showTypes: opts.showTypes !== false,
  };
};

/** Selects visible columns with middle-elision when columns exceed maxCols or maxWidth budget. */
export const selectVisibleColumns = (
  columns: readonly DuckBoxColumn[],
  maxCols: number,
  maxWidth: number,
  ellipsis: string
): {
  readonly hiddenCols: number;
  readonly visible: readonly VisibleColumnSpec[];
} => {
  const total = columns.length;
  const widthCap =
    maxWidth > 0 ? Math.max(2, Math.floor(maxWidth / 10)) : total;
  const effectiveCap = maxCols > 0 && maxCols < widthCap ? maxCols : widthCap;
  const plan = computeElisionPlan(total, effectiveCap);
  const visible = [] as VisibleColumnSpec[];
  for (let i = 0; i < plan.head; i += 1) {
    const c = columns[i];
    if (c === undefined) {
      continue;
    }
    visible.push({
      align: c.align ?? "left",
      elidedMarker: false,
      name: c.name,
      sourceIndex: i,
      type: c.type ?? "",
    });
  }
  if (plan.elided) {
    visible.push({
      align: "left",
      elidedMarker: true,
      name: ellipsis,
      sourceIndex: -1,
      type: "",
    });
  }
  const tailStart = total - plan.tail;
  for (let j = tailStart; j < total; j += 1) {
    const c = columns[j];
    if (c === undefined) {
      continue;
    }
    visible.push({
      align: c.align ?? "left",
      elidedMarker: false,
      name: c.name,
      sourceIndex: j,
      type: c.type ?? "",
    });
  }
  return { hiddenCols: plan.hidden, visible };
};

/** Quotes and escapes a single RFC 4180 CSV field when it contains commas, quotes, or line breaks. */
export const escapeCsvField = (text: string): string =>
  text.includes(",") ||
  text.includes('"') ||
  text.includes("\n") ||
  text.includes("\r")
    ? `"${text.replaceAll('"', '""')}"`
    : text;

/** Renders a DuckBoxTableInput as RFC 4180 CSV. */
export const renderCsvOutput = (
  input: DuckBoxTableInput,
  cfg: ResolvedDuckBoxConfig
): DuckBoxRenderResult => {
  const lines = [] as string[];
  lines.push(input.columns.map((c) => escapeCsvField(c.name)).join(","));
  for (const row of input.rows) {
    lines.push(
      input.columns
        .map((_c, idx) =>
          escapeCsvField(
            formatCellValue(
              row[idx],
              cfg.nullValue === "NULL" ? "" : cfg.nullValue
            )
          )
        )
        .join(",")
    );
  }
  const rendered = lines.join("\n");
  return {
    format: "csv",
    hasLargeNumberFooter: false,
    hiddenCols: 0,
    hiddenRows: 0,
    maxRenderWidth: maxLineWidth(lines),
    rendered,
    shownCols: input.columns.length,
    shownRows: input.rows.length,
    totalCols: input.columns.length,
    totalRows: input.rows.length,
  };
};

/** Renders a DuckBoxTableInput as indented JSON records. */
export const renderJsonTableOutput = (
  input: DuckBoxTableInput
): DuckBoxRenderResult => {
  const records = input.rows.map((row) => {
    const rec = {} as Record<string, unknown>;
    for (let i = 0; i < input.columns.length; i += 1) {
      const col = input.columns[i];
      if (col !== undefined) {
        rec[col.name] = row[i];
      }
    }
    return rec;
  });
  const rendered = JSON.stringify(records, null, 2);
  const lines = rendered.split("\n");
  return {
    format: "json",
    hasLargeNumberFooter: false,
    hiddenCols: 0,
    hiddenRows: 0,
    maxRenderWidth: maxLineWidth(lines),
    rendered,
    shownCols: input.columns.length,
    shownRows: input.rows.length,
    totalCols: input.columns.length,
    totalRows: input.rows.length,
  };
};

/** Escapes pipe characters in Markdown table cells. */
export const escapeMarkdownCell = (text: string): string =>
  text.replaceAll("|", "\\|");

/** Renders a DuckBoxTableInput as a GitHub-flavored Markdown table with middle-elision. */
export const renderMarkdownOutput = (
  input: DuckBoxTableInput,
  cfg: ResolvedDuckBoxConfig
): DuckBoxRenderResult => {
  const colSel = selectVisibleColumns(
    input.columns,
    cfg.maxCols,
    cfg.maxWidth,
    "..."
  );
  const visibleCols = colSel.visible;
  const rowPlan = computeElisionPlan(input.rows.length, cfg.maxRows);
  const lines = [] as string[];
  lines.push(
    `| ${(visibleCols.map((c) => escapeMarkdownCell(c.name))).join(" | ")} |`
  );
  lines.push(
    `| ${(visibleCols.map((c) => (c.align === "right" ? "---:" : "---"))).join(" | ")} |`
  );
  for (let r = 0; r < rowPlan.head; r += 1) {
    const row = input.rows[r];
    if (row !== undefined) {
      lines.push(formatMarkdownRow(row, visibleCols, cfg.nullValue));
    }
  }
  if (rowPlan.elided) {
    lines.push(`| ${(visibleCols.map((_c) => "...")).join(" | ")} |`);
  }
  const tailStart = input.rows.length - rowPlan.tail;
  for (let r2 = tailStart; r2 < input.rows.length; r2 += 1) {
    const row2 = input.rows[r2];
    if (row2 !== undefined) {
      lines.push(formatMarkdownRow(row2, visibleCols, cfg.nullValue));
    }
  }
  const rendered = lines.join("\n");
  return {
    format: "markdown",
    hasLargeNumberFooter: false,
    hiddenCols: colSel.hiddenCols,
    hiddenRows: rowPlan.hidden,
    maxRenderWidth: maxLineWidth(lines),
    rendered,
    shownCols: input.columns.length - colSel.hiddenCols,
    shownRows: rowPlan.head + rowPlan.tail,
    totalCols: input.columns.length,
    totalRows: input.rows.length,
  };
};

/** Formats a single Markdown table data row across visible columns. */
export const formatMarkdownRow = (
  row: readonly unknown[],
  visibleCols: readonly VisibleColumnSpec[],
  nullValue: string
): string =>
  `| ${(visibleCols.map((c) => (c.elidedMarker ? "..." : escapeMarkdownCell(formatCellValue(row[c.sourceIndex], nullValue))))).join(" | ")} |`;

/** Returns the maximum character length among rendered lines. */
export const maxLineWidth = (lines: readonly string[]): number => {
  let maxW = 0;
  for (const line of lines) {
    if (line.length > maxW) {
      maxW = line.length;
    }
  }
  return maxW;
};

/** Formats a cell value for box mode, applying LargeNumberRendering::ALL when configured. */
export const formatBoxCellText = (
  raw: unknown,
  cfg: ResolvedDuckBoxConfig,
  ellipsis: string
): string => {
  if (cfg.largeNumberMode === "all") {
    const num = extractNumericValue(raw);
    if (num !== undefined) {
      const human = formatLargeNumberHuman(num);
      if (human.length > 0) {
        return truncateText(human, cfg.maxColWidth, ellipsis);
      }
    }
  }
  return truncateText(
    formatCellValue(raw, cfg.nullValue),
    cfg.maxColWidth,
    ellipsis
  );
};

/** Builds a horizontal DuckBox border or separator line. */
export const buildBoxRuleLine = (
  widths: readonly number[],
  left: string,
  mid: string,
  right: string,
  fill: string
): string =>
  `${left}${(widths.map((w) => fill.repeat(w + 2))).join(mid)}${right}`;

/** Builds a single vertical-bar-delimited DuckBox row with per-column alignment and optional ANSI style. */
export const buildBoxDataLine = (
  cells: readonly string[],
  widths: readonly number[],
  cols: readonly VisibleColumnSpec[],
  vBar: string,
  ansiCode: string,
  color: boolean
): string => {
  const parts = [] as string[];
  for (let i = 0; i < cols.length; i += 1) {
    const col = cols[i];
    if (col === undefined) {
      continue;
    }
    const padded = padCell(cells[i] ?? "", widths[i] ?? 0, col.align);
    const styled =
      ansiCode.length > 0 ? styleAnsi(padded, ansiCode, color) : padded;
    parts.push(` ${styled} `);
  }
  return `${vBar}${parts.join(vBar)}${vBar}`;
};

/** Constructs human-readable large-number footer cells for a single-row result. */
export const buildLargeNumberFooterCells = (
  row: readonly unknown[],
  visibleCols: readonly VisibleColumnSpec[],
  maxColWidth: number,
  ellipsis: string
): { readonly cells: readonly string[]; readonly hasLarge: boolean } => {
  let hasLarge = false;
  const cells = [] as string[];
  for (const col of visibleCols) {
    if (col.elidedMarker) {
      cells.push("");
    } else {
      const num = extractNumericValue(row[col.sourceIndex]);
      const human = num === undefined ? "" : formatLargeNumberHuman(num);
      if (human.length > 0) {
        hasLarge = true;
      }
      cells.push(
        truncateText(
          human.length > 0 ? `(${human})` : "",
          maxColWidth,
          ellipsis
        )
      );
    }
  }
  return { cells, hasLarge };
};

/** Computes per-column DuckBox character widths from headers, type subtitles, data rows, and optional footer. */
export const computeColumnWidths = (
  visibleCols: readonly VisibleColumnSpec[],
  dataRows: readonly (readonly string[])[],
  footerCells: readonly string[] | undefined,
  showTypes: boolean
): readonly number[] => {
  const widths = [] as number[];
  for (let i = 0; i < visibleCols.length; i += 1) {
    const col = visibleCols[i];
    if (col === undefined) {
      continue;
    }
    let w = Math.max(1, col.name.length);
    if (showTypes && col.type.length > w) {
      w = col.type.length;
    }
    for (const r of dataRows) {
      const cell = r[i] ?? "";
      if (cell.length > w) {
        w = cell.length;
      }
    }
    if (footerCells !== undefined) {
      const fc = footerCells[i] ?? "";
      if (fc.length > w) {
        w = fc.length;
      }
    }
    widths.push(w);
  }
  return widths;
};

/** Renders a DuckDB BoxRenderer Unicode/ASCII framed table with type subtitles, middle-elision, and large-number footers. */
export const renderBoxOutput = (
  input: DuckBoxTableInput,
  cfg: ResolvedDuckBoxConfig
): DuckBoxRenderResult => {
  const box = cfg.ascii ? ASCII_BOX_CHARS : UNICODE_BOX_CHARS;
  const colSel = selectVisibleColumns(
    input.columns,
    cfg.maxCols,
    cfg.maxWidth,
    box.ellipsis
  );
  const visibleCols = colSel.visible;
  const totalRows = input.rows.length;
  const rowPlan = computeElisionPlan(totalRows, cfg.maxRows);
  const headRows = [] as (readonly string[])[];
  for (let r = 0; r < rowPlan.head; r += 1) {
    const srcRow = input.rows[r];
    if (srcRow === undefined) {
      continue;
    }
    headRows.push(
      visibleCols.map((c) =>
        c.elidedMarker
          ? box.ellipsis
          : formatBoxCellText(srcRow[c.sourceIndex], cfg, box.ellipsis)
      )
    );
  }
  const tailRows = [] as (readonly string[])[];
  const tailStart = totalRows - rowPlan.tail;
  for (let r2 = tailStart; r2 < totalRows; r2 += 1) {
    const srcRow2 = input.rows[r2];
    if (srcRow2 === undefined) {
      continue;
    }
    tailRows.push(
      visibleCols.map((c) =>
        c.elidedMarker
          ? box.ellipsis
          : formatBoxCellText(srcRow2[c.sourceIndex], cfg, box.ellipsis)
      )
    );
  }
  const firstRow = input.rows[0];
  const footerCheck =
    totalRows === 1 && firstRow !== undefined
      ? buildLargeNumberFooterCells(
          firstRow,
          visibleCols,
          cfg.maxColWidth,
          box.ellipsis
        )
      : { cells: [], hasLarge: false };
  const showLargeFooter = shouldRenderLargeNumberFooter(
    cfg.largeNumberMode,
    totalRows,
    footerCheck.hasLarge
  );
  const allDataRows = [...headRows, ...tailRows];
  const widths = computeColumnWidths(
    visibleCols,
    allDataRows,
    showLargeFooter ? footerCheck.cells : undefined,
    cfg.showTypes
  );
  const lines = [] as string[];
  if (input.title !== undefined) {
    lines.push(styleAnsi(input.title, "1", cfg.color));
  }
  lines.push(buildBoxRuleLine(widths, box.lt, box.tmiddle, box.rt, box.h));
  lines.push(
    buildBoxDataLine(
      visibleCols.map((c) => c.name),
      widths,
      visibleCols,
      box.v,
      "1",
      cfg.color
    )
  );
  if (cfg.showTypes) {
    lines.push(
      buildBoxDataLine(
        visibleCols.map((c) => c.type),
        widths,
        visibleCols,
        box.v,
        "2",
        cfg.color
      )
    );
  }
  lines.push(
    buildBoxRuleLine(widths, box.lmiddle, box.middle, box.rmiddle, box.h)
  );
  for (const rowCells of headRows) {
    lines.push(
      buildBoxDataLine(rowCells, widths, visibleCols, box.v, "", cfg.color)
    );
  }
  if (rowPlan.elided) {
    lines.push(
      buildBoxDataLine(
        visibleCols.map((_c) => box.dot),
        widths,
        visibleCols,
        box.v,
        "2",
        cfg.color
      )
    );
  }
  for (const tailCells of tailRows) {
    lines.push(
      buildBoxDataLine(tailCells, widths, visibleCols, box.v, "", cfg.color)
    );
  }
  if (showLargeFooter) {
    lines.push(
      buildBoxRuleLine(widths, box.lmiddle, box.middle, box.rmiddle, box.h)
    );
    lines.push(
      buildBoxDataLine(
        footerCheck.cells,
        widths,
        visibleCols,
        box.v,
        "2",
        cfg.color
      )
    );
  }
  lines.push(buildBoxRuleLine(widths, box.ld, box.dmiddle, box.rd, box.h));
  const shownRows = rowPlan.head + rowPlan.tail;
  const shownCols = input.columns.length - colSel.hiddenCols;
  const footerSummary = formatDuckBoxFooterSummary(
    totalRows,
    shownRows,
    input.columns.length,
    shownCols,
    cfg.hiddenRowsHint
  );
  lines.push(styleAnsi(footerSummary, "2", cfg.color));
  const rendered = lines.join("\n");
  return {
    format: "box",
    hasLargeNumberFooter: showLargeFooter,
    hiddenCols: colSel.hiddenCols,
    hiddenRows: rowPlan.hidden,
    maxRenderWidth: maxLineWidth(lines),
    rendered,
    shownCols,
    shownRows,
    totalCols: input.columns.length,
    totalRows,
  };
};

/** Formats the DuckBox row/column count and elision footer summary line. */
export const formatDuckBoxFooterSummary = (
  totalRows: number,
  shownRows: number,
  totalCols: number,
  shownCols: number,
  hiddenRowsHint: string
): string => {
  const rowPart =
    shownRows < totalRows
      ? `${totalRows} rows (${shownRows} shown)`
      : `${totalRows} ${totalRows === 1 ? "row" : "rows"}`;
  const colPart =
    shownCols < totalCols ? ` | ${totalCols} columns (${shownCols} shown)` : "";
  const hintPart =
    shownRows < totalRows && hiddenRowsHint.length > 0
      ? ` | ${hiddenRowsHint}`
      : "";
  return `${rowPart}${colPart}${hintPart}`;
};

/** Renders a DuckBoxTableInput in box, markdown, csv, or json format with middle-elision, type subtitles, and large-number footers. */
export const renderDuckBoxTable = (
  input: DuckBoxTableInput,
  options?: DuckBoxRenderOptions | undefined
): DuckBoxRenderResult => {
  const cfg = resolveDuckBoxConfig(options);
  if (cfg.format === "json") {
    return renderJsonTableOutput(input);
  }
  if (cfg.format === "csv") {
    return renderCsvOutput(input, cfg);
  }
  if (cfg.format === "markdown") {
    return renderMarkdownOutput(input, cfg);
  }
  return renderBoxOutput(input, cfg);
};

/** Renders a deterministic monotonic Unicode or ASCII progress bar string. */
export const renderMonotonicProgressBar = (
  state: ProgressBarState,
  options?: ProgressBarRenderOptions | undefined
): string => {
  const opts = options ?? {};
  const width = Math.max(4, opts.width ?? 24);
  const ascii = opts.ascii === true;
  const color = opts.color === true;
  const pct = clampProgressPct(state.pct);
  const filled = Math.round((pct * width) / 100);
  const empty = width - filled;
  const fillCh = ascii ? "#" : "█";
  const emptyCh = ascii ? "-" : "░";
  const bar = `${fillCh.repeat(filled)}${emptyCh.repeat(empty)}`;
  const styledBar = styleAnsi(bar, state.done ? "32" : "36", color);
  const pctText = String(Math.round(pct)).padStart(3, " ");
  const countPart =
    state.total > 0 ? ` (${state.completed}/${state.total})` : "";
  const labelPart = state.label.length > 0 ? ` ${state.label}` : "";
  return `[${styledBar}] ${pctText}%${countPart}${labelPart}`;
};

/** Creates a stateful progress tracker whose percentage is strictly monotonic in [0, 100] via advanceMonotonicProgress. */
export const createMonotonicProgressTracker = (
  total: number,
  initialLabel = ""
): MonotonicProgressTracker => {
  const safeTotal = Math.max(0, total);
  let curPct = 0;
  let curCompleted = 0;
  let curLabel = initialLabel;
  let isDone = false;
  const snapshot = () => ({
    completed: curCompleted,
    done: isDone,
    label: curLabel,
    pct: curPct,
    total: safeTotal,
  });
  return {
    advance: (completed, nextLabel) => {
      if (nextLabel !== undefined) {
        curLabel = nextLabel;
      }
      const clampedDone = Math.max(
        curCompleted,
        Math.min(safeTotal, completed)
      );
      curCompleted = clampedDone;
      const rawPct = safeTotal <= 0 ? 100 : (clampedDone * 100) / safeTotal;
      curPct = advanceMonotonicProgress(curPct, rawPct);
      if (curPct === 100) {
        isDone = true;
      }
      return snapshot();
    },
    advancePct: (rawPct, nextLabel) => {
      if (nextLabel !== undefined) {
        curLabel = nextLabel;
      }
      curPct = advanceMonotonicProgress(curPct, rawPct);
      if (curPct === 100) {
        isDone = true;
      }
      return snapshot();
    },
    finish: (nextLabel) => {
      if (nextLabel !== undefined) {
        curLabel = nextLabel;
      }
      curCompleted = safeTotal;
      curPct = advanceMonotonicProgress(curPct, 100);
      isDone = true;
      return snapshot();
    },
    state: snapshot,
  };
};

/** Builds a declarative @lionlang/ui table node preserving column type subtitles, middle-elision, and footer counts. */
export const buildDuckBoxTableUiNode = (
  input: DuckBoxTableInput,
  options?: DuckBoxRenderOptions | undefined
): UiNode => {
  const cfg = resolveDuckBoxConfig(options);
  const rowPlan = computeElisionPlan(input.rows.length, cfg.maxRows);
  const uiColumns = input.columns.map((c) => ({
    key: c.name,
    label:
      cfg.showTypes && c.type !== undefined ? `${c.name} (${c.type})` : c.name,
  }));
  const uiRows = [] as Record<string, unknown>[];
  for (let r = 0; r < rowPlan.head; r += 1) {
    const row = input.rows[r];
    if (row !== undefined) {
      uiRows.push(
        rowArrayToUiRecord(row, input.columns, cfg.nullValue, `row-${r}`)
      );
    }
  }
  if (rowPlan.elided) {
    const elideRec = { id: "row-elided" } as Record<string, unknown>;
    for (const c of input.columns) {
      elideRec[c.name] = "…";
    }
    uiRows.push(elideRec);
  }
  const tailStart = input.rows.length - rowPlan.tail;
  for (let r2 = tailStart; r2 < input.rows.length; r2 += 1) {
    const row2 = input.rows[r2];
    if (row2 !== undefined) {
      uiRows.push(
        rowArrayToUiRecord(row2, input.columns, cfg.nullValue, `row-${r2}`)
      );
    }
  }
  return makeUi("stack", { gap: "sm", id: "duckbox-table" }, [
    makeUi(
      "table",
      {
        columns: uiColumns,
        id: "duckbox-grid",
        rows: uiRows,
        title: input.title ?? "Result",
      },
      []
    ),
    makeUi("text", { tone: "muted" }, [
      formatDuckBoxFooterSummary(
        input.rows.length,
        rowPlan.head + rowPlan.tail,
        input.columns.length,
        input.columns.length,
        cfg.hiddenRowsHint
      ),
    ]),
  ]);
};

/** Converts a positional DuckBox row into a keyed UiNode table record. */
export const rowArrayToUiRecord = (
  row: readonly unknown[],
  columns: readonly DuckBoxColumn[],
  nullValue: string,
  rowId: string
): Record<string, unknown> => {
  const rec = { id: rowId } as Record<string, unknown>;
  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i];
    if (col !== undefined) {
      rec[col.name] = formatCellValue(row[i], nullValue);
    }
  }
  return rec;
};

/** Builds a declarative @lionlang/ui table node summarizing column profiles (min, max, distinct, avg, std, q25, q50, q75, count, null_percentage). */
export const buildSummarizeUiNode = (
  profiles: readonly SummarizeColumnProfile[],
  title = "Column Summary"
): UiNode => {
  const columns = [
    { key: "column_name", label: "column_name" },
    { key: "column_type", label: "column_type" },
    { key: "min", label: "min" },
    { key: "max", label: "max" },
    { key: "distinct", label: "distinct" },
    { key: "avg", label: "avg" },
    { key: "q25", label: "q25" },
    { key: "q50", label: "q50" },
    { key: "q75", label: "q75" },
    { key: "count", label: "count" },
    { key: "null_percentage", label: "null_percentage" },
  ];
  const rows = profiles.map((p, idx) => ({
    avg: formatCellValue(p.avg, "NULL"),
    column_name:
      p.relation === undefined
        ? p.column_name
        : `${p.relation}.${p.column_name}`,
    column_type: p.column_type,
    count: String(p.count),
    distinct: String(p.distinct),
    id: `col-${idx}`,
    max: formatCellValue(p.max, "NULL"),
    min: formatCellValue(p.min, "NULL"),
    null_percentage: p.null_percentage,
    q25: formatCellValue(p.q25, "NULL"),
    q50: formatCellValue(p.q50, "NULL"),
    q75: formatCellValue(p.q75, "NULL"),
  }));
  return makeUi(
    "table",
    { columns, id: "lion-summarize-table", rows, title },
    []
  );
};

const HEAT_TO_UI_TONE_TABLE: Readonly<Record<string, string>> = {
  critical: "error",
  high: "warn",
  moderate: "accent",
};

/** Maps profiler timing heat onto canonical @lionlang/ui tone classes. */
export const heatToUiTone = (heat: TimingHeat): string =>
  HEAT_TO_UI_TONE_TABLE[heat] ?? "muted";

/** Builds a declarative @lionlang/ui card/stack representation of a framed query-stats profiler tree with timing-heat badges and folding indicators. */
export const buildQueryStatsTreeUiNode = (
  summary: ProfilerTreeSummary,
  title = "Query Plan Profile"
): UiNode => {
  const visibleNodes = summary.nodes.filter((n) => !n.folded);
  const nodeCards = visibleNodes.map((n) =>
    makeUi(
      "card",
      { id: n.id, title: `${n.operatorKind.toUpperCase()} · ${n.clause}` },
      [
        makeUi("row", { gap: "sm" }, [
          makeUi("badge", { tone: heatToUiTone(n.heat) }, [
            `${n.heat} (${n.sharePct.toFixed(1)}%)`,
          ]),
          makeUi("badge", { tone: "muted" }, [`${n.ms.toFixed(2)} ms`]),
          makeUi("badge", { tone: "muted" }, [
            `${n.rowsIn} -> ${n.rowsOut} rows (x${n.expansion.toFixed(2)})`,
          ]),
        ]),
      ]
    )
  );
  const children = [
    makeUi("row", { gap: "sm" }, [
      makeUi(
        "metric",
        { label: "Total Time", value: `${summary.totalMs.toFixed(2)} ms` },
        []
      ),
      makeUi(
        "metric",
        { label: "Rows", value: String(summary.resultCount) },
        []
      ),
      makeUi(
        "metric",
        { label: "Clauses", value: String(summary.clauseCount) },
        []
      ),
    ]),
    ...nodeCards,
  ] as UiChild[];
  if (summary.foldedCount > 0) {
    children.push(
      makeUi("alert", { title: "Folded low-heat clauses", tone: "muted" }, [
        `${summary.foldedCount} low-heat clause(s) folded; pass --no-fold to expand.`,
      ])
    );
  }
  return makeUi("section", { id: "lion-profiler-tree", title }, children);
};

/** Builds a declarative @lionlang/ui progress node from a monotonic ProgressBarState. */
export const buildMonotonicProgressUiNode = (
  state: ProgressBarState
): UiNode => {
  const pct = clampProgressPct(state.pct);
  return makeUi(
    "progress",
    {
      display: `${Math.round(pct)}%`,
      id: "lion-monotonic-progress",
      label: state.label.length > 0 ? state.label : "Progress",
      max: 100,
      tone: state.done ? "ok" : "accent",
      value: pct,
    },
    []
  );
};
