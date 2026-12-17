/**
 * JSON lexical scanner, RFC 6901 JSON Pointer source-span resolver, and JSON
 * parse error offset extractor backing CLI caret diagnostics.
 */

export interface SourceSpan {
  readonly column: number;
  readonly length: number;
  readonly line: number;
  readonly offset: number;
}

export interface JsonScanToken {
  readonly end: number;
  readonly kind:
    | "colon"
    | "comma"
    | "eof"
    | "invalid"
    | "lbrace"
    | "lbracket"
    | "literal"
    | "number"
    | "rbrace"
    | "rbracket"
    | "string";
  readonly start: number;
  readonly text: string;
}

export const POS_RE = /position\s+(\d+)/i;

export const LINE_COL_RE = /line\s+(\d+)[,\s]+col(?:umn)?\s+(\d+)/i;

export const NUMBER_TOKEN_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/;

/** Maps a UTF-16 character offset in source text to 1-based line, 1-based column, and line start/end offsets (handling \r\n, \n, and \r). */
export const lineAndColumnAtOffset = (
  source: string,
  rawOffset: number
): {
  readonly column: number;
  readonly line: number;
  readonly lineEnd: number;
  readonly lineStart: number;
} => {
  const len = source.length;
  const offset = rawOffset < 0 ? 0 : rawOffset > len ? len : rawOffset;
  let line = 1;
  let lineStart = 0;
  let i = 0;
  while (i < offset) {
    const ch = source.charCodeAt(i);
    if (ch === 10) {
      line += 1;
      lineStart = i + 1;
    } else if (ch === 13) {
      if (i + 1 < offset && source.charCodeAt(i + 1) === 10) {
        i += 1;
      }
      line += 1;
      lineStart = i + 1;
    }
    i += 1;
  }
  let lineEnd = len;
  let j = lineStart;
  while (j < len) {
    const c2 = source.charCodeAt(j);
    if (c2 === 10 || c2 === 13) {
      lineEnd = j;
      break;
    }
    j += 1;
  }
  return { column: offset - lineStart + 1, line, lineEnd, lineStart };
};

/** Converts a 1-based line and 1-based column into a clamped UTF-16 offset in source text. */
export const offsetAtLineAndColumn = (
  source: string,
  targetLine: number,
  targetCol: number
): number => {
  let line = 1;
  let i = 0;
  const len = source.length;
  while (i < len && line < targetLine) {
    const ch = source.charCodeAt(i);
    if (ch === 10) {
      line += 1;
    } else if (ch === 13) {
      if (i + 1 < len && source.charCodeAt(i + 1) === 10) {
        i += 1;
      }
      line += 1;
    }
    i += 1;
  }
  const colOff = targetCol > 1 ? targetCol - 1 : 0;
  const res = i + colOff;
  return res > len ? len : res;
};

/** Advances index past JSON whitespace characters (space, tab, LF, CR). */
export const skipJsonWhitespace = (source: string, pos: number): number => {
  let i = pos;
  const len = source.length;
  while (i < len) {
    const c = source.charCodeAt(i);
    if (c === 32 || c === 9 || c === 10 || c === 13) {
      i += 1;
    } else {
      break;
    }
  }
  return i;
};

/** Scans one JSON string token starting at an opening double quote, returning an invalid token if unclosed. */
export const scanJsonStringToken = (
  source: string,
  start: number
): JsonScanToken => {
  let i = start + 1;
  const len = source.length;
  while (i < len) {
    const c = source.charCodeAt(i);
    if (c === 92) {
      i += 2;
      continue;
    }
    if (c === 34) {
      return {
        end: i + 1,
        kind: "string",
        start,
        text: source.slice(start, i + 1),
      };
    }
    if (c < 32) {
      return {
        end: i + 1,
        kind: "invalid",
        start: i,
        text: source.slice(i, i + 1),
      };
    }
    i += 1;
  }
  return { end: len, kind: "invalid", start, text: source.slice(start, len) };
};

/** Reads the next JSON lexical token from source starting at pos. */
export const nextJsonToken = (source: string, pos: number): JsonScanToken => {
  const start = skipJsonWhitespace(source, pos);
  const len = source.length;
  if (start >= len) {
    return { end: len, kind: "eof", start: len, text: "" };
  }
  const ch = source.charAt(start);
  if (ch === "{") {
    return { end: start + 1, kind: "lbrace", start, text: ch };
  }
  if (ch === "}") {
    return { end: start + 1, kind: "rbrace", start, text: ch };
  }
  if (ch === "[") {
    return { end: start + 1, kind: "lbracket", start, text: ch };
  }
  if (ch === "]") {
    return { end: start + 1, kind: "rbracket", start, text: ch };
  }
  if (ch === ":") {
    return { end: start + 1, kind: "colon", start, text: ch };
  }
  if (ch === ",") {
    return { end: start + 1, kind: "comma", start, text: ch };
  }
  if (ch === '"') {
    return scanJsonStringToken(source, start);
  }
  const rest = source.slice(start);
  if (rest.startsWith("true")) {
    return { end: start + 4, kind: "literal", start, text: "true" };
  }
  if (rest.startsWith("false")) {
    return { end: start + 5, kind: "literal", start, text: "false" };
  }
  if (rest.startsWith("null")) {
    return { end: start + 4, kind: "literal", start, text: "null" };
  }
  const numMatch = NUMBER_TOKEN_RE.exec(rest);
  if (numMatch !== null) {
    const rawNum = numMatch[0];
    return { end: start + rawNum.length, kind: "number", start, text: rawNum };
  }
  return { end: start + 1, kind: "invalid", start, text: ch };
};

interface SpanScanResult {
  readonly end: number;
  readonly errorAt?: number | undefined;
  readonly matched?:
    | { readonly end: number; readonly start: number }
    | undefined;
  readonly start: number;
}

/** Parses one JSON value starting at pos, optionally descending along RFC 6901 pointer segments. */
export const scanJsonValueSpan = (
  source: string,
  pos: number,
  segments: readonly string[],
  depth: number
): SpanScanResult => {
  const tok = nextJsonToken(source, pos);
  if (tok.kind === "invalid" || tok.kind === "eof") {
    return { end: tok.end, errorAt: tok.start, start: tok.start };
  }
  const isTarget = depth === segments.length;
  if (
    tok.kind === "string" ||
    tok.kind === "number" ||
    tok.kind === "literal"
  ) {
    return {
      end: tok.end,
      matched: isTarget ? { end: tok.end, start: tok.start } : undefined,
      start: tok.start,
    };
  }
  if (tok.kind === "lbracket") {
    return scanJsonArraySpan(source, tok, segments, depth);
  }
  if (tok.kind === "lbrace") {
    return scanJsonObjectSpan(source, tok, segments, depth);
  }
  return { end: tok.end, errorAt: tok.start, start: tok.start };
};

/** Scans a JSON array value, tracking element indices for RFC 6901 pointer resolution. */
export const scanJsonArraySpan = (
  source: string,
  openTok: JsonScanToken,
  segments: readonly string[],
  depth: number
): SpanScanResult => {
  let cur = openTok.end;
  const peek = nextJsonToken(source, cur);
  const isTarget = depth === segments.length;
  if (peek.kind === "rbracket") {
    return {
      end: peek.end,
      matched: isTarget ? { end: peek.end, start: openTok.start } : undefined,
      start: openTok.start,
    };
  }
  let idx = 0;
  let matched: { readonly end: number; readonly start: number } | undefined;
  const wantIdx = depth < segments.length ? segments[depth] : undefined;
  while (true) {
    const follow = wantIdx !== undefined && String(idx) === wantIdx;
    const child = scanJsonValueSpan(
      source,
      cur,
      follow ? segments : [],
      follow ? depth + 1 : 1
    );
    if (child.errorAt !== undefined) {
      return child;
    }
    if (follow && child.matched !== undefined) {
      matched = child.matched;
    }
    cur = child.end;
    const sep = nextJsonToken(source, cur);
    if (sep.kind === "comma") {
      cur = sep.end;
      idx += 1;
      continue;
    }
    if (sep.kind === "rbracket") {
      return {
        end: sep.end,
        matched: isTarget ? { end: sep.end, start: openTok.start } : matched,
        start: openTok.start,
      };
    }
    return { end: sep.end, errorAt: sep.start, start: openTok.start };
  }
};

/** Scans a JSON object value, matching property keys for RFC 6901 pointer resolution. */
export const scanJsonObjectSpan = (
  source: string,
  openTok: JsonScanToken,
  segments: readonly string[],
  depth: number
): SpanScanResult => {
  let cur = openTok.end;
  const peek = nextJsonToken(source, cur);
  const isTarget = depth === segments.length;
  if (peek.kind === "rbrace") {
    return {
      end: peek.end,
      matched: isTarget ? { end: peek.end, start: openTok.start } : undefined,
      start: openTok.start,
    };
  }
  let matched: { readonly end: number; readonly start: number } | undefined;
  const wantKey = depth < segments.length ? segments[depth] : undefined;
  while (true) {
    const keyTok = nextJsonToken(source, cur);
    if (keyTok.kind !== "string") {
      return { end: keyTok.end, errorAt: keyTok.start, start: openTok.start };
    }
    const colonTok = nextJsonToken(source, keyTok.end);
    if (colonTok.kind !== "colon") {
      return {
        end: colonTok.end,
        errorAt: colonTok.start,
        start: openTok.start,
      };
    }
    const keyName = JSON.parse(keyTok.text) as string;
    const follow = wantKey !== undefined && keyName === wantKey;
    const valRes = scanJsonValueSpan(
      source,
      colonTok.end,
      follow ? segments : [],
      follow ? depth + 1 : 1
    );
    if (valRes.errorAt !== undefined) {
      return valRes;
    }
    if (follow && valRes.matched !== undefined) {
      matched = valRes.matched;
    }
    cur = valRes.end;
    const sep = nextJsonToken(source, cur);
    if (sep.kind === "comma") {
      cur = sep.end;
      continue;
    }
    if (sep.kind === "rbrace") {
      return {
        end: sep.end,
        matched: isTarget ? { end: sep.end, start: openTok.start } : matched,
        start: openTok.start,
      };
    }
    return { end: sep.end, errorAt: sep.start, start: openTok.start };
  }
};

/** Decodes an RFC 6901 JSON Pointer string into unescaped path segments. */
export const decodeJsonPointerSegments = (
  pointer: string
): readonly string[] => {
  if (pointer === "" || pointer === "/") {
    return [];
  }
  const trimmed = pointer.startsWith("/") ? pointer.slice(1) : pointer;
  return trimmed
    .split("/")
    .map((seg) => seg.replaceAll("~1", "/").replaceAll("~0", "~"));
};

/** Resolves an RFC 6901 JSON Pointer against raw JSON source text to obtain its exact `{ line, column, offset, length }` span. */
export const locateJsonPointerSpan = (
  source: string,
  pointer: string
): SourceSpan | undefined => {
  const segments = decodeJsonPointerSegments(pointer);
  const res = scanJsonValueSpan(source, 0, segments, 0);
  if (res.matched === undefined) {
    return undefined;
  }
  const m = res.matched;
  const loc = lineAndColumnAtOffset(source, m.start);
  return {
    column: loc.column,
    length: m.end > m.start ? m.end - m.start : 1,
    line: loc.line,
    offset: m.start,
  };
};

/** Extracts the best-effort character offset of a JSON parse error from engine diagnostics or by scanning malformed JSON directly. */
export const extractJsonErrorOffset = (
  source: string,
  errorMessage: string
): number => {
  const posMatch = POS_RE.exec(errorMessage);
  if (posMatch !== null) {
    return Number(posMatch[1]);
  }
  const lcMatch = LINE_COL_RE.exec(errorMessage);
  if (lcMatch !== null) {
    return offsetAtLineAndColumn(
      source,
      Number(lcMatch[1]),
      Number(lcMatch[2])
    );
  }
  const scanned = scanJsonValueSpan(source, 0, [], 1);
  if (scanned.errorAt !== undefined) {
    return scanned.errorAt;
  }
  const trailing = nextJsonToken(source, scanned.end);
  if (trailing.kind !== "eof") {
    return trailing.start;
  }
  return source.length > 0 ? source.length - 1 : 0;
};
