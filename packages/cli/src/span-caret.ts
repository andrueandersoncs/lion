// Generated from specs/cli/span-caret.lion.json by `bun run extract`. Do not edit by hand.
/**
 * DuckDB-inspired Unicode grapheme-width source-span caret diagnostics for CLI JSON parse, analysis JSON Pointer, and CSV/TSV ingestion errors.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] codePointRenderWidth classifies ASCII, combining zero-width, and wide CJK/emoji code points accurately (proved: true, proof/valid?: true)
 * - [prove] codePointRenderWidth always returns 0, 1, or 2 and never negative (proved: true, proof/valid?: true)
 */

export interface SourceSpan {
  readonly column: number;
  readonly length: number;
  readonly line: number;
  readonly offset: number;
}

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

export interface JsonScanToken {
  readonly end: number;
  readonly kind: "lbrace" | "rbrace" | "lbracket" | "rbracket" | "colon" | "comma" | "string" | "number" | "literal" | "eof" | "invalid";
  readonly start: number;
  readonly text: string;
}

export const DEFAULT_MAX_RENDER_WIDTH: number = 100;

export const POS_RE = /position\s+(\d+)/i;

export const LINE_COL_RE = /line\s+(\d+)[,\s]+col(?:umn)?\s+(\d+)/i;

export const NUMBER_TOKEN_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/;

export const GRAPHEME_SEGMENTER = new Intl.Segmenter("en", { "granularity": "grapheme" });

/** Returns true for control characters, combining marks, zero-width joiners/formatters, and variation selectors that occupy zero terminal columns. */
export const isZeroWidthCodePoint = (cp: number): boolean =>
  (cp < 32) || ((cp >= 127) && (cp < 160)) || ((cp >= 768) && (cp <= 879)) || ((cp >= 6832) && (cp <= 6911)) || ((cp >= 7616) && (cp <= 7679)) || ((cp >= 8203) && (cp <= 8207)) || ((cp >= 8400) && (cp <= 8447)) || ((cp >= 65_024) && (cp <= 65_039)) || ((cp >= 65_056) && (cp <= 65_071)) || (cp === 65_279) || ((cp >= 917_760) && (cp <= 917_999));

/** Returns true for East Asian Wide, Fullwidth, CJK, Hangul, and Emoji code points that occupy two terminal columns. */
export const isWideCodePoint = (cp: number): boolean =>
  ((cp >= 4352) && (cp <= 4447)) || ((cp >= 11_904) && (cp <= 12_350)) || ((cp >= 12_353) && (cp <= 13_311)) || ((cp >= 13_312) && (cp <= 19_903)) || ((cp >= 19_968) && (cp <= 42_191)) || ((cp >= 44_032) && (cp <= 55_203)) || ((cp >= 63_744) && (cp <= 64_255)) || ((cp >= 65_040) && (cp <= 65_049)) || ((cp >= 65_072) && (cp <= 65_135)) || ((cp >= 65_280) && (cp <= 65_376)) || ((cp >= 65_504) && (cp <= 65_510)) || ((cp >= 127_462) && (cp <= 127_487)) || ((cp >= 127_744) && (cp <= 129_791)) || ((cp >= 131_072) && (cp <= 262_141));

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
  if (cluster.includes("‍") || cluster.includes("️")) {
    return 2;
  }
  let maxW = 0;
  for (const ch of cluster) {
    {
      const cp = ch.codePointAt(0) ?? 0;
      const w = codePointRenderWidth(cp);
      if (w > maxW) {
        maxW = w;
      }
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
  const cells = [] as GraphemeCell[];
  for (const seg of GRAPHEME_SEGMENTER.segment(lineText)) {
    {
      const raw = seg.segment;
      const start = seg.index;
      const end = start + raw.length;
      const display = raw === "\t" ? "  " : raw;
      cells.push({ end, start, "text": display, "width": singleGraphemeWidth(raw) });
    }
  }
  return cells;
};

/** Maps a UTF-16 character offset in source text to 1-based line, 1-based column, and line start/end offsets (handling \r\n, \n, and \r). */
export const lineAndColumnAtOffset = (source: string, rawOffset: number): { readonly column: number; readonly line: number; readonly lineEnd: number; readonly lineStart: number } => {
  const len = source.length;
  const offset = rawOffset < 0 ? 0 : (rawOffset > len ? len : rawOffset);
  let line = 1;
  let lineStart = 0;
  let i = 0;
  while (i < offset) {
    {
      const ch = source.charCodeAt(i);
      if (ch === 10) {
        {
          line += 1;
          lineStart = i + 1;
        }
      } else if (ch === 13) {
        {
          if (((i + 1) < offset) && (source.charCodeAt((i + 1)) === 10)) {
            i += 1;
          }
          line += 1;
          lineStart = i + 1;
        }
      }
      i += 1;
    }
  }
  let lineEnd = len;
  let j = lineStart;
  while (j < len) {
    {
      const c2 = source.charCodeAt(j);
      if ((c2 === 10) || (c2 === 13)) {
        {
          lineEnd = j;
          break;
        }
      }
      j += 1;
    }
  }
  return { "column": ((offset - lineStart) + 1), line, lineEnd, lineStart };
};

/** Converts a 1-based line and 1-based column into a clamped UTF-16 offset in source text. */
export const offsetAtLineAndColumn = (source: string, targetLine: number, targetCol: number): number => {
  let line = 1;
  let i = 0;
  const len = source.length;
  while ((i < len) && (line < targetLine)) {
    {
      const ch = source.charCodeAt(i);
      if (ch === 10) {
        line += 1;
      } else if (ch === 13) {
        {
          if (((i + 1) < len) && (source.charCodeAt((i + 1)) === 10)) {
            i += 1;
          }
          line += 1;
        }
      }
      i += 1;
    }
  }
  const colOff = targetCol > 1 ? (targetCol - 1) : 0;
  const res = i + colOff;
  return res > len ? len : res;
};

/** Clips a grapheme-segmented line to maxRenderWidth centered around the error span, adding '...' ellipses when clipped. */
export const clipLineWindow = (cells: readonly GraphemeCell[], relStart: number, relEnd: number, maxWidth: number): { readonly caretOffset: number; readonly caretWidth: number; readonly snippet: string } => {
  const n = cells.length;
  let totalW = 0;
  let errCell = n;
  for (let idx = 0; idx < n; idx += 1) {
    {
      const c = cells[idx];
      if (c === undefined) {
        continue;
      }
      totalW += c.width;
      if ((errCell === n) && (c.end > relStart)) {
        errCell = idx;
      }
    }
  }
  let lo = 0;
  let hi = n;
  if (totalW > maxWidth) {
    {
      const budget = maxWidth > 10 ? (maxWidth - 6) : maxWidth;
      const half = Math.floor((budget / 2));
      const anchor = errCell < n ? errCell : (n > 0 ? (n - 1) : 0);
      lo = anchor;
      let leftW = 0;
      while ((lo > 0) && (leftW < half)) {
        {
          lo -= 1;
          const loCell = cells[lo];
          leftW += (loCell !== undefined ? loCell.width : 0);
        }
      }
      hi = lo;
      let usedW = 0;
      while (hi < n) {
        {
          const hiCell = cells[hi];
          const hiW = hiCell !== undefined ? hiCell.width : 0;
          if ((usedW + hiW) > budget) {
            break;
          }
          usedW += hiW;
          hi += 1;
        }
      }
    }
  }
  const leftEllipsis = lo > 0 ? "..." : "";
  const rightEllipsis = hi < n ? "..." : "";
  const parts = [leftEllipsis] as string[];
  let caretOffset = leftEllipsis.length;
  let caretWidth = 0;
  for (let k = lo; k < hi; k += 1) {
    {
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
  }
  parts.push(rightEllipsis);
  const finalCaretWidth = caretWidth > 0 ? caretWidth : 1;
  return { caretOffset, "caretWidth": finalCaretWidth, "snippet": parts.join("") };
};

/** Formats a DuckDB-style Unicode grapheme-width-aligned source-span caret diagnostic for any line/column offset in source text. */
export const formatSpanCaretDiagnostic = (source: string, offset: number, length: number, message: string, options: SpanCaretOptions = {}): FormattedSpanCaret => {
  const loc = lineAndColumnAtOffset(source, offset);
  const lineText = source.slice(loc.lineStart, loc.lineEnd);
  const relStart = (offset < loc.lineStart ? loc.lineStart : (offset > loc.lineEnd ? loc.lineEnd : offset)) - loc.lineStart;
  const spanLen = length > 0 ? length : 1;
  const relEnd = relStart + spanLen;
  const cells = segmentLineCells(lineText);
  const maxW = options.maxRenderWidth ?? DEFAULT_MAX_RENDER_WIDTH;
  const win = clipLineWindow(cells, relStart, relEnd, maxW);
  const lineNumStr = String(loc.line);
  const gutterPad = (" ").repeat(lineNumStr.length);
  const caretPrefix = (" ").repeat(win.caretOffset);
  const tildes = ("~").repeat((win.caretWidth - 1));
  const labelPrefix = (options.label !== undefined) && (options.label.length > 0) ? `${options.label}${": "}` : "";
  const displayCol = graphemeRenderWidth(lineText.slice(0, relStart)) + 1;
  const header = `${labelPrefix}${"Line "}${lineNumStr}${", Col "}${String(displayCol)}${": "}${message}`;
  const codeLine = `${"  "}${lineNumStr}${" | "}${win.snippet}`;
  const caretLine = `${"  "}${gutterPad}${" | "}${caretPrefix}${"^"}${tildes}`;
  return { "column": loc.column, "displayColumn": displayCol, "line": loc.line, "rendered": `${header}${"\n"}${codeLine}${"\n"}${caretLine}` };
};

/** Advances index past JSON whitespace characters (space, tab, LF, CR). */
export const skipJsonWhitespace = (source: string, pos: number): number => {
  let i = pos;
  const len = source.length;
  while (i < len) {
    {
      const c = source.charCodeAt(i);
      if ((c === 32) || (c === 9) || (c === 10) || (c === 13)) {
        i += 1;
      } else {
        break;
      }
    }
  }
  return i;
};

/** Scans one JSON string token starting at an opening double quote, returning an invalid token if unclosed. */
export const scanJsonStringToken = (source: string, start: number): JsonScanToken => {
  let i = start + 1;
  const len = source.length;
  while (i < len) {
    {
      const c = source.charCodeAt(i);
      if (c === 92) {
        {
          i += 2;
          continue;
        }
      }
      if (c === 34) {
        return { "end": (i + 1), "kind": "string", start, "text": source.slice(start, (i + 1)) };
      }
      if (c < 32) {
        return { "end": (i + 1), "kind": "invalid", "start": i, "text": source.slice(i, (i + 1)) };
      }
      i += 1;
    }
  }
  return { "end": len, "kind": "invalid", start, "text": source.slice(start, len) };
};

/** Reads the next JSON lexical token from source starting at pos. */
export const nextJsonToken = (source: string, pos: number): JsonScanToken => {
  const start = skipJsonWhitespace(source, pos);
  const len = source.length;
  if (start >= len) {
    return { "end": len, "kind": "eof", "start": len, "text": "" };
  }
  const ch = source.charAt(start);
  if (ch === "{") {
    return { "end": (start + 1), "kind": "lbrace", start, "text": ch };
  }
  if (ch === "}") {
    return { "end": (start + 1), "kind": "rbrace", start, "text": ch };
  }
  if (ch === "[") {
    return { "end": (start + 1), "kind": "lbracket", start, "text": ch };
  }
  if (ch === "]") {
    return { "end": (start + 1), "kind": "rbracket", start, "text": ch };
  }
  if (ch === ":") {
    return { "end": (start + 1), "kind": "colon", start, "text": ch };
  }
  if (ch === ",") {
    return { "end": (start + 1), "kind": "comma", start, "text": ch };
  }
  if (ch === "\"") {
    return scanJsonStringToken(source, start);
  }
  const rest = source.slice(start);
  if (rest.startsWith("true")) {
    return { "end": (start + 4), "kind": "literal", start, "text": "true" };
  }
  if (rest.startsWith("false")) {
    return { "end": (start + 5), "kind": "literal", start, "text": "false" };
  }
  if (rest.startsWith("null")) {
    return { "end": (start + 4), "kind": "literal", start, "text": "null" };
  }
  const numMatch = NUMBER_TOKEN_RE.exec(rest);
  if (numMatch !== null) {
    {
      const rawNum = numMatch[0];
      return { "end": (start + rawNum.length), "kind": "number", start, "text": rawNum };
    }
  }
  return { "end": (start + 1), "kind": "invalid", start, "text": ch };
};

/** Parses one JSON value starting at pos, optionally descending along RFC 6901 pointer segments to capture the target node span or first syntax error offset. */
export const scanJsonValueSpan = (source: string, pos: number, segments: readonly string[], depth: number): { readonly end: number; readonly errorAt?: number | undefined; readonly matched?: { readonly end: number; readonly start: number } | undefined; readonly start: number } => {
  const tok = nextJsonToken(source, pos);
  if ((tok.kind === "invalid") || (tok.kind === "eof")) {
    return { "end": tok.end, "errorAt": tok.start, "start": tok.start };
  }
  const isTarget = depth === segments.length;
  if ((tok.kind === "string") || (tok.kind === "number") || (tok.kind === "literal")) {
    return { "end": tok.end, "matched": (isTarget ? { "end": tok.end, "start": tok.start } : undefined), "start": tok.start };
  }
  if (tok.kind === "lbracket") {
    return scanJsonArraySpan(source, tok, segments, depth);
  }
  if (tok.kind === "lbrace") {
    return scanJsonObjectSpan(source, tok, segments, depth);
  }
  return { "end": tok.end, "errorAt": tok.start, "start": tok.start };
};

/** Scans a JSON array value, tracking element indices for RFC 6901 pointer resolution and reporting the first syntax error offset. */
export const scanJsonArraySpan = (source: string, openTok: JsonScanToken, segments: readonly string[], depth: number): { readonly end: number; readonly errorAt?: number | undefined; readonly matched?: { readonly end: number; readonly start: number } | undefined; readonly start: number } => {
  let cur = openTok.end;
  const peek = nextJsonToken(source, cur);
  const isTarget = depth === segments.length;
  if (peek.kind === "rbracket") {
    return { "end": peek.end, "matched": (isTarget ? { "end": peek.end, "start": openTok.start } : undefined), "start": openTok.start };
  }
  let idx = 0;
  let matched = undefined as { readonly end: number; readonly start: number } | undefined;
  const wantIdx = depth < segments.length ? segments[depth] : undefined;
  while (true) {
    {
      const follow = (wantIdx !== undefined) && (String(idx) === wantIdx);
      const child = scanJsonValueSpan(source, cur, (follow ? segments : []), (follow ? (depth + 1) : 1));
      if (child.errorAt !== undefined) {
        return child;
      }
      if (follow && (child.matched !== undefined)) {
        matched = child.matched;
      }
      cur = child.end;
      const sep = nextJsonToken(source, cur);
      if (sep.kind === "comma") {
        {
          cur = sep.end;
          idx += 1;
          continue;
        }
      }
      if (sep.kind === "rbracket") {
        return { "end": sep.end, "matched": (isTarget ? { "end": sep.end, "start": openTok.start } : matched), "start": openTok.start };
      }
      return { "end": sep.end, "errorAt": sep.start, "start": openTok.start };
    }
  }
};

/** Scans a JSON object value, matching property keys for RFC 6901 pointer resolution and reporting the first syntax error offset. */
export const scanJsonObjectSpan = (source: string, openTok: JsonScanToken, segments: readonly string[], depth: number): { readonly end: number; readonly errorAt?: number | undefined; readonly matched?: { readonly end: number; readonly start: number } | undefined; readonly start: number } => {
  let cur = openTok.end;
  const peek = nextJsonToken(source, cur);
  const isTarget = depth === segments.length;
  if (peek.kind === "rbrace") {
    return { "end": peek.end, "matched": (isTarget ? { "end": peek.end, "start": openTok.start } : undefined), "start": openTok.start };
  }
  let matched = undefined as { readonly end: number; readonly start: number } | undefined;
  const wantKey = depth < segments.length ? segments[depth] : undefined;
  while (true) {
    {
      const keyTok = nextJsonToken(source, cur);
      if (keyTok.kind !== "string") {
        return { "end": keyTok.end, "errorAt": keyTok.start, "start": openTok.start };
      }
      const colonTok = nextJsonToken(source, keyTok.end);
      if (colonTok.kind !== "colon") {
        return { "end": colonTok.end, "errorAt": colonTok.start, "start": openTok.start };
      }
      const keyName = JSON.parse(keyTok.text) as string;
      const follow = (wantKey !== undefined) && (keyName === wantKey);
      const valRes = scanJsonValueSpan(source, colonTok.end, (follow ? segments : []), (follow ? (depth + 1) : 1));
      if (valRes.errorAt !== undefined) {
        return valRes;
      }
      if (follow && (valRes.matched !== undefined)) {
        matched = valRes.matched;
      }
      cur = valRes.end;
      const sep = nextJsonToken(source, cur);
      if (sep.kind === "comma") {
        {
          cur = sep.end;
          continue;
        }
      }
      if (sep.kind === "rbrace") {
        return { "end": sep.end, "matched": (isTarget ? { "end": sep.end, "start": openTok.start } : matched), "start": openTok.start };
      }
      return { "end": sep.end, "errorAt": sep.start, "start": openTok.start };
    }
  }
};

/** Decodes an RFC 6901 JSON Pointer string into unescaped path segments. */
export const decodeJsonPointerSegments = (pointer: string): readonly string[] => {
  if ((pointer === "") || (pointer === "/")) {
    return [];
  }
  const trimmed = pointer.startsWith("/") ? pointer.slice(1) : pointer;
  const parts = trimmed.split("/");
  return parts.map(((seg) => (seg.replaceAll("~1", "/")).replaceAll("~0", "~")));
};

/** Resolves an RFC 6901 JSON Pointer against raw JSON source text to obtain its exact { line, column, offset, length } span. */
export const locateJsonPointerSpan = (source: string, pointer: string): SourceSpan | undefined => {
  const segments = decodeJsonPointerSegments(pointer);
  const res = scanJsonValueSpan(source, 0, segments, 0);
  if (res.matched === undefined) {
    return undefined;
  }
  const m = res.matched;
  const loc = lineAndColumnAtOffset(source, m.start);
  return { "column": loc.column, "length": (m.end > m.start ? (m.end - m.start) : 1), "line": loc.line, "offset": m.start };
};

/** Extracts the best-effort character offset of a JSON parse error from engine diagnostics or by scanning the malformed JSON source directly. */
export const extractJsonErrorOffset = (source: string, errorMessage: string): number => {
  const posMatch = POS_RE.exec(errorMessage);
  if (posMatch !== null) {
    return Number(posMatch[1]);
  }
  const lcMatch = LINE_COL_RE.exec(errorMessage);
  if (lcMatch !== null) {
    return offsetAtLineAndColumn(source, Number(lcMatch[1]), Number(lcMatch[2]));
  }
  const scanned = scanJsonValueSpan(source, 0, [], 1);
  if (scanned.errorAt !== undefined) {
    return scanned.errorAt;
  }
  const trailing = nextJsonToken(source, scanned.end);
  if (trailing.kind !== "eof") {
    return trailing.start;
  }
  return source.length > 0 ? (source.length - 1) : 0;
};

/** Formats a JSON parse error with a Unicode grapheme-width-aligned source-span caret snippet. */
export const formatJsonParseErrorWithCaret = (source: string, message: string, label: string | undefined = undefined): string => {
  const off = extractJsonErrorOffset(source, message);
  const formatted = formatSpanCaretDiagnostic(source, off, 1, message, { label });
  return formatted.rendered;
};

/** Formats Lion analysis error findings against raw JSON source using RFC 6901 JSON Pointer span resolution and Unicode grapheme-width caret alignment. */
export const formatAnalysisFindingsWithCarets = (source: string, items: readonly { readonly at: string; readonly error?: string; readonly warning?: string }[], label: string | undefined = undefined): string => {
  const blocks = [] as string[];
  const limit = 5;
  for (const item of items) {
    {
      const msg = item.error ?? item.warning;
      if (msg === undefined) {
        continue;
      }
      if (blocks.length >= limit) {
        break;
      }
      const span = locateJsonPointerSpan(source, item.at);
      if (span === undefined) {
        blocks.push(`${item.at}${": "}${msg}`);
      } else {
        blocks.push((formatSpanCaretDiagnostic(source, span.offset, span.length, `${"("}${item.at}${") "}${msg}`, { label })).rendered);
      }
    }
  }
  return blocks.join("\n\n");
};
