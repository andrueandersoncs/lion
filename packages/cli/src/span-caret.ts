/**
 * DuckDB-inspired Unicode grapheme-width source-span caret diagnostics for CLI
 * JSON parse, analysis JSON Pointer, and CSV/TSV ingestion errors.
 */

import {
  extractJsonErrorOffset,
  lineAndColumnAtOffset,
  locateJsonPointerSpan,
} from "./json-span.ts";

export {
  decodeJsonPointerSegments,
  extractJsonErrorOffset,
  type JsonScanToken,
  LINE_COL_RE,
  lineAndColumnAtOffset,
  locateJsonPointerSpan,
  NUMBER_TOKEN_RE,
  nextJsonToken,
  offsetAtLineAndColumn,
  POS_RE,
  type SourceSpan,
  scanJsonArraySpan,
  scanJsonObjectSpan,
  scanJsonStringToken,
  scanJsonValueSpan,
  skipJsonWhitespace,
} from "./json-span.ts";

export interface SpanCaretOptions {
  readonly label?: string | undefined;
  readonly maxRenderWidth?: number | undefined;
}

export interface FormattedSpanCaret {
  readonly column: number;
  readonly displayColumn: number;
  readonly line: number;
  readonly rendered: string;
}

export interface GraphemeCell {
  readonly end: number;
  readonly start: number;
  readonly text: string;
  readonly width: number;
}

export const DEFAULT_MAX_RENDER_WIDTH: number = 100;

export const GRAPHEME_SEGMENTER = new Intl.Segmenter("en", {
  granularity: "grapheme",
});

/** Returns true for control characters, combining marks, zero-width joiners/formatters, and variation selectors that occupy zero terminal columns. */
export const isZeroWidthCodePoint = (cp: number): boolean =>
  cp < 32 ||
  (cp >= 127 && cp < 160) ||
  (cp >= 768 && cp <= 879) ||
  (cp >= 6832 && cp <= 6911) ||
  (cp >= 7616 && cp <= 7679) ||
  (cp >= 8203 && cp <= 8207) ||
  (cp >= 8400 && cp <= 8447) ||
  (cp >= 65_024 && cp <= 65_039) ||
  (cp >= 65_056 && cp <= 65_071) ||
  cp === 65_279 ||
  (cp >= 917_760 && cp <= 917_999);

/** Returns true for East Asian Wide, Fullwidth, CJK, Hangul, and Emoji code points that occupy two terminal columns. */
export const isWideCodePoint = (cp: number): boolean =>
  (cp >= 4352 && cp <= 4447) ||
  (cp >= 11_904 && cp <= 12_350) ||
  (cp >= 12_353 && cp <= 13_311) ||
  (cp >= 13_312 && cp <= 19_903) ||
  (cp >= 19_968 && cp <= 42_191) ||
  (cp >= 44_032 && cp <= 55_203) ||
  (cp >= 63_744 && cp <= 64_255) ||
  (cp >= 65_040 && cp <= 65_049) ||
  (cp >= 65_072 && cp <= 65_135) ||
  (cp >= 65_280 && cp <= 65_376) ||
  (cp >= 65_504 && cp <= 65_510) ||
  (cp >= 127_462 && cp <= 127_487) ||
  (cp >= 127_744 && cp <= 129_791) ||
  (cp >= 131_072 && cp <= 262_141);

/** Returns the terminal column render width (0, 1, or 2) of a single Unicode scalar value. */
export const codePointRenderWidth = (cp: number): number => {
  if (isZeroWidthCodePoint(cp)) {
    return 0;
  }
  if (isWideCodePoint(cp)) {
    return 2;
  }
  return 1;
};

/** Computes visual terminal width of one grapheme cluster (tabs expanded to 2 spaces, ZWJ/emoji presentation wide, combining marks zero-width). */
export const singleGraphemeWidth = (cluster: string): number => {
  if (cluster === "\t") {
    return 2;
  }
  if (cluster.includes("\u200d") || cluster.includes("\ufe0f")) {
    return 2;
  }
  let maxW = 0;
  for (const ch of cluster) {
    const cp = ch.codePointAt(0) ?? 0;
    const w = codePointRenderWidth(cp);
    if (w > maxW) {
      maxW = w;
    }
  }
  return maxW;
};

/** Computes total terminal display column width of a Unicode string across grapheme clusters. */
export const graphemeRenderWidth = (text: string): number => {
  let total = 0;
  for (const seg of GRAPHEME_SEGMENTER.segment(text)) {
    total += singleGraphemeWidth(seg.segment);
  }
  return total;
};

/** Splits a single line into grapheme cells with UTF-16 start/end offsets and terminal render widths. */
export const segmentLineCells = (lineText: string): readonly GraphemeCell[] => {
  const cells: GraphemeCell[] = [];
  for (const seg of GRAPHEME_SEGMENTER.segment(lineText)) {
    const raw = seg.segment;
    const start = seg.index;
    const end = start + raw.length;
    const display = raw === "\t" ? "  " : raw;
    cells.push({ end, start, text: display, width: singleGraphemeWidth(raw) });
  }
  return cells;
};

/** Clips a grapheme-segmented line to maxRenderWidth centered around the error span, adding '...' ellipses when clipped. */
export const clipLineWindow = (
  cells: readonly GraphemeCell[],
  relStart: number,
  relEnd: number,
  maxWidth: number
): {
  readonly caretOffset: number;
  readonly caretWidth: number;
  readonly snippet: string;
} => {
  const n = cells.length;
  let totalW = 0;
  let errCell = n;
  for (let idx = 0; idx < n; idx += 1) {
    const c = cells[idx];
    if (c === undefined) {
      continue;
    }
    totalW += c.width;
    if (errCell === n && c.end > relStart) {
      errCell = idx;
    }
  }
  let lo = 0;
  let hi = n;
  if (totalW > maxWidth) {
    const budget = maxWidth > 10 ? maxWidth - 6 : maxWidth;
    const half = Math.floor(budget / 2);
    const anchor = errCell < n ? errCell : n > 0 ? n - 1 : 0;
    lo = anchor;
    let leftW = 0;
    while (lo > 0 && leftW < half) {
      lo -= 1;
      const loCell = cells[lo];
      leftW += loCell === undefined ? 0 : loCell.width;
    }
    hi = lo;
    let usedW = 0;
    while (hi < n) {
      const hiCell = cells[hi];
      const hiW = hiCell === undefined ? 0 : hiCell.width;
      if (usedW + hiW > budget) {
        break;
      }
      usedW += hiW;
      hi += 1;
    }
  }
  const leftEllipsis = lo > 0 ? "..." : "";
  const rightEllipsis = hi < n ? "..." : "";
  const parts: string[] = [leftEllipsis];
  let caretOffset = leftEllipsis.length;
  let caretWidth = 0;
  for (let k = lo; k < hi; k += 1) {
    const cell = cells[k];
    if (cell === undefined) {
      continue;
    }
    parts.push(cell.text);
    if (cell.end <= relStart) {
      caretOffset += cell.width;
    } else if (cell.start < relEnd) {
      caretWidth += cell.width;
    }
  }
  parts.push(rightEllipsis);
  const finalCaretWidth = caretWidth > 0 ? caretWidth : 1;
  return { caretOffset, caretWidth: finalCaretWidth, snippet: parts.join("") };
};

/** Formats a DuckDB-style Unicode grapheme-width-aligned source-span caret diagnostic for any line/column offset in source text. */
export const formatSpanCaretDiagnostic = (
  source: string,
  offset: number,
  length: number,
  message: string,
  options: SpanCaretOptions = {}
): FormattedSpanCaret => {
  const loc = lineAndColumnAtOffset(source, offset);
  const lineText = source.slice(loc.lineStart, loc.lineEnd);
  const relStart =
    (offset < loc.lineStart
      ? loc.lineStart
      : offset > loc.lineEnd
        ? loc.lineEnd
        : offset) - loc.lineStart;
  const spanLen = length > 0 ? length : 1;
  const relEnd = relStart + spanLen;
  const cells = segmentLineCells(lineText);
  const maxW = options.maxRenderWidth ?? DEFAULT_MAX_RENDER_WIDTH;
  const win = clipLineWindow(cells, relStart, relEnd, maxW);
  const lineNumStr = String(loc.line);
  const gutterPad = " ".repeat(lineNumStr.length);
  const caretPrefix = " ".repeat(win.caretOffset);
  const tildes = "~".repeat(win.caretWidth - 1);
  const labelPrefix =
    options.label !== undefined && options.label.length > 0
      ? `${options.label}: `
      : "";
  const displayCol = graphemeRenderWidth(lineText.slice(0, relStart)) + 1;
  const header = `${labelPrefix}Line ${lineNumStr}, Col ${String(displayCol)}: ${message}`;
  const codeLine = `  ${lineNumStr} | ${win.snippet}`;
  const caretLine = `  ${gutterPad} | ${caretPrefix}^${tildes}`;
  return {
    column: loc.column,
    displayColumn: displayCol,
    line: loc.line,
    rendered: `${header}\n${codeLine}\n${caretLine}`,
  };
};

/** Formats a JSON parse error with a Unicode grapheme-width-aligned source-span caret snippet. */
export const formatJsonParseErrorWithCaret = (
  source: string,
  message: string,
  label: string | undefined = undefined
): string => {
  const off = extractJsonErrorOffset(source, message);
  const formatted = formatSpanCaretDiagnostic(source, off, 1, message, {
    label,
  });
  return formatted.rendered;
};

/** Formats Lion analysis error findings against raw JSON source using RFC 6901 JSON Pointer span resolution and Unicode grapheme-width caret alignment. */
export const formatAnalysisFindingsWithCarets = (
  source: string,
  items: readonly {
    readonly at: string;
    readonly error?: string;
    readonly warning?: string;
  }[],
  label: string | undefined = undefined
): string => {
  const blocks: string[] = [];
  const limit = 5;
  for (const item of items) {
    const msg = item.error ?? item.warning;
    if (msg === undefined) {
      continue;
    }
    if (blocks.length >= limit) {
      break;
    }
    const span = locateJsonPointerSpan(source, item.at);
    if (span === undefined) {
      blocks.push(`${item.at}: ${msg}`);
    } else {
      blocks.push(
        formatSpanCaretDiagnostic(
          source,
          span.offset,
          span.length,
          `(${item.at}) ${msg}`,
          { label }
        ).rendered
      );
    }
  }
  return blocks.join("\n\n");
};
