/**
 * DuckDB-inspired multi-phase CSV/TSV dialect, header, and schema sniffer with MatchAndReplace mismatch checks, ambiguity confidence warnings, and non-aborting ingest_reject capture with Unicode source-span caret context.
 */

import {
  type CsvRejectReason,
  type CsvScalarType,
  type CsvSnifferConfidence,
  classifySnifferConfidence,
  isCsvTypeCompatible,
  isHeaderRowDistinct,
  matchAndReplaceOption,
  shouldStoreReject,
  widenCsvType,
} from "./csv-sniffer-kernel.ts";
import { formatSpanCaretDiagnostic } from "./span-caret.ts";

export interface CsvDialectOptions {
  readonly columnTypes?: Readonly<Record<string, CsvScalarType>> | undefined;
  readonly comment?: string | undefined;
  readonly delimiter?: string | undefined;
  readonly escape?: string | undefined;
  readonly hasHeader?: boolean | undefined;
  readonly ignoreErrors?: boolean | undefined;
  readonly newLine?: "\n" | "\r\n" | "\r" | undefined;
  readonly quote?: string | undefined;
  readonly sampleRows?: number | undefined;
  readonly skipRows?: number | undefined;
  readonly storeRejects?: boolean | undefined;
}

export interface CsvDialectMismatch {
  readonly message: string;
  readonly option: string;
  readonly sniffedValue: string;
  readonly userValue: string;
}

export interface CsvColumnSchema {
  readonly name: string;
  readonly nullable: boolean;
  readonly type: CsvScalarType;
}

export interface CsvSniffResult {
  readonly bestScore: number;
  readonly columns: readonly CsvColumnSchema[];
  readonly confidence: CsvSnifferConfidence;
  readonly delimiter: string;
  readonly escape: string;
  readonly hasHeader: boolean;
  readonly mismatches: readonly CsvDialectMismatch[];
  readonly newLine: "\n" | "\r\n" | "\r";
  readonly numColumns: number;
  readonly quote: string;
  readonly runnerUpScore: number;
  readonly sampleRows: number;
  readonly warnings: readonly string[];
}

export interface CsvParsedRow {
  readonly fields: readonly string[];
  readonly line: number;
  readonly offset: number;
  readonly raw: string;
  readonly unclosedQuote: boolean;
}

export interface CsvRejectRecord {
  readonly caretContext: string;
  readonly column: number;
  readonly detail: string;
  readonly kind: CsvRejectReason;
  readonly line: number;
  readonly raw: string;
  readonly source: string;
}

export interface CsvParseResult {
  readonly records: readonly Record<string, unknown>[];
  readonly rejects: readonly CsvRejectRecord[];
  readonly sniff: CsvSniffResult;
  readonly warnings: readonly string[];
}

export interface DialectCandidateScore {
  readonly consistentRows: number;
  readonly delimiter: string;
  readonly escape: string;
  readonly modeCols: number;
  readonly quote: string;
  readonly rows: readonly CsvParsedRow[];
  readonly score: number;
}

export const CANDIDATE_DELIMITERS: readonly string[] = [",", "\t", ";", "|"];

export const CANDIDATE_QUOTES: readonly string[] = ['"', "'"];

export const DEFAULT_SAMPLE_ROWS: number = 200;

export const INT_CELL_RE = /^[+-]?\d+$/;

export const NUM_CELL_RE =
  /^[+-]?(?:\d+\.\d*|\.\d+|\d+[eE][+-]?\d+|\d+\.\d*[eE][+-]?\d+)$/;

export const HEADER_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_ .-]{0,63}$/;

/** Detects the dominant newline convention (\r\n, \n, or \r) in raw CSV/TSV text. */
export const detectNewLine = (rawText: string): "\n" | "\r\n" | "\r" => {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  let i = 0;
  const len = rawText.length;
  while (i < len) {
    const c = rawText.charCodeAt(i);
    if (c === 13) {
      if (i + 1 < len && rawText.charCodeAt(i + 1) === 10) {
        crlf += 1;
        i += 1;
      } else {
        cr += 1;
      }
    } else if (c === 10) {
      lf += 1;
    }
    i += 1;
  }
  if (crlf > 0 && crlf >= lf && crlf >= cr) {
    return "\r\n";
  }
  if (cr > 0 && cr > lf) {
    return "\r";
  }
  return "\n";
};

/** Classifies a single raw CSV/TSV cell string into Lion's scalar type lattice (null, boolean, integer, number, or string). */
export const classifyCsvCellText = (raw: string): CsvScalarType => {
  const t = raw.trim();
  if (t.length === 0) {
    return "null";
  }
  const low = t.toLowerCase();
  if (low === "null" || low === "na" || low === "n/a") {
    return "null";
  }
  if (low === "true" || low === "false") {
    return "boolean";
  }
  if (INT_CELL_RE.test(t)) {
    return "integer";
  }
  if (NUM_CELL_RE.test(t)) {
    return "number";
  }
  return "string";
};

/** Coerces a raw CSV cell string to the target CsvScalarType, returning { ok: false } on incompatible values without throwing. */
export const coerceCsvCellValue = (
  raw: string,
  targetType: CsvScalarType
): { readonly ok: boolean; readonly value: unknown } => {
  const observed = classifyCsvCellText(raw);
  if (!isCsvTypeCompatible(targetType, observed)) {
    return { ok: false, value: raw };
  }
  if (targetType === "string") {
    return { ok: true, value: raw };
  }
  if (observed === "null") {
    return { ok: true, value: null };
  }
  const t = raw.trim();
  if (targetType === "boolean") {
    return { ok: true, value: t.toLowerCase() === "true" };
  }
  if (targetType === "integer") {
    const n = Number.parseInt(t, 10);
    return Number.isSafeInteger(n)
      ? { ok: true, value: n }
      : { ok: true, value: t };
  }
  const f = Number(t);
  if (Number.isFinite(f)) {
    return { ok: true, value: f };
  }
  return { ok: false, value: raw };
};

/** Advances index past \r\n, \n, or \r at a row boundary. */
export const advanceCsvLineEnd = (text: string, pos: number): number => {
  if (pos >= text.length) {
    return pos;
  }
  const c = text.charCodeAt(pos);
  if (c === 13 && pos + 1 < text.length && text.charCodeAt(pos + 1) === 10) {
    return pos + 2;
  }
  if (c === 10 || c === 13) {
    return pos + 1;
  }
  return pos;
};

/** RFC 4180 state-machine scanner for one CSV/TSV logical row starting at startPos, tracking exact line count, unclosed quotes, and next offset. */
export const scanSingleCsvRow = (
  text: string,
  startPos: number,
  startLine: number,
  delimiter: string,
  quote: string,
  escapeChar: string
): {
  readonly nextLine: number;
  readonly nextPos: number;
  readonly row: CsvParsedRow;
} => {
  const len = text.length;
  const fields = [] as string[];
  let field = "";
  let inQuotes = false;
  let atFieldStart = true;
  let i = startPos;
  let curLine = startLine;
  let rowEnd = len;
  while (i < len) {
    const ch = text.charAt(i);
    if (inQuotes) {
      if (ch === escapeChar && i + 1 < len && text.charAt(i + 1) === quote) {
        field = `${field}${quote}`;
        i += 2;
        continue;
      }
      if (ch === quote) {
        inQuotes = false;
        i += 1;
        continue;
      }
      if (ch === "\n") {
        curLine += 1;
      }
      field = `${field}${ch}`;
      i += 1;
      continue;
    }
    if (atFieldStart && ch === quote) {
      inQuotes = true;
      atFieldStart = false;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      fields.push(field);
      field = "";
      atFieldStart = true;
      i += 1;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      rowEnd = i;
      break;
    }
    field = `${field}${ch}`;
    atFieldStart = false;
    i += 1;
  }
  fields.push(field);
  const nextPos = advanceCsvLineEnd(text, rowEnd);
  const nextLine = nextPos > rowEnd ? curLine + 1 : curLine;
  return {
    nextLine,
    nextPos,
    row: {
      fields,
      line: startLine,
      offset: startPos,
      raw: text.slice(startPos, rowEnd),
      unclosedQuote: inQuotes,
    },
  };
};

/** Scans logical CSV/TSV rows respecting skipRows, optional comment lines, blank line skipping, and optional maxRows sampling cap. */
export const scanCsvRows = (
  rawText: string,
  delimiter: string,
  quote: string,
  escapeChar: string,
  skipRows = 0,
  comment: string | undefined = undefined,
  maxRows = 0
): readonly CsvParsedRow[] => {
  const rows = [] as CsvParsedRow[];
  const len = rawText.length;
  let pos = 0;
  let line = 1;
  let seenLogical = 0;
  while (pos < len) {
    const step = scanSingleCsvRow(
      rawText,
      pos,
      line,
      delimiter,
      quote,
      escapeChar
    );
    pos = step.nextPos;
    line = step.nextLine;
    const row = step.row;
    const trimmed = row.raw.trim();
    if (trimmed.length === 0) {
      continue;
    }
    if (seenLogical < skipRows) {
      seenLogical += 1;
      continue;
    }
    if (
      comment !== undefined &&
      comment.length > 0 &&
      trimmed.startsWith(comment)
    ) {
      continue;
    }
    rows.push(row);
    if (maxRows > 0 && rows.length >= maxRows) {
      break;
    }
  }
  return rows;
};

/** Scores a (delimiter, quote, escape) candidate over sampled rows by modal column consistency, width, and absence of unclosed-quote parse errors. */
export const scoreDialectCandidate = (
  rawText: string,
  delimiter: string,
  quote: string,
  escapeChar: string,
  skipRows: number,
  comment: string | undefined,
  sampleRows: number
): DialectCandidateScore => {
  const rows = scanCsvRows(
    rawText,
    delimiter,
    quote,
    escapeChar,
    skipRows,
    comment,
    sampleRows
  );
  if (rows.length === 0) {
    return {
      consistentRows: 0,
      delimiter,
      escape: escapeChar,
      modeCols: 0,
      quote,
      rows,
      score: 0,
    };
  }
  const counts = new Map<number, number>();
  let unclosed = 0;
  for (const r of rows) {
    if (r.unclosedQuote) {
      unclosed += 1;
    }
    const k = r.fields.length;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let modeCols = 1;
  let modeFreq = 0;
  for (const entry of counts) {
    const cols = entry[0];
    const freq = entry[1];
    if (freq > modeFreq || (freq === modeFreq && cols > modeCols)) {
      modeCols = cols;
      modeFreq = freq;
    }
  }
  const firstRowCols = rows[0] === undefined ? 0 : rows[0].fields.length;
  const headerAlignBonus = modeCols >= 2 && modeCols === firstRowCols ? 80 : 0;
  const rfcQuoteBonus = quote === '"' && escapeChar === '"' ? 20 : 0;
  const baseScore =
    modeCols >= 2
      ? modeFreq * 100 + modeCols * 10 + (headerAlignBonus + rfcQuoteBonus)
      : modeFreq * 5;
  const inconsistent = rows.length - modeFreq;
  const penalty = inconsistent * 40 + unclosed * 200;
  const rawScore = baseScore - penalty;
  const score = rawScore > 0 ? rawScore : 0;
  return {
    consistentRows: modeFreq,
    delimiter,
    escape: escapeChar,
    modeCols,
    quote,
    rows,
    score,
  };
};

/** Evaluates all candidate (delimiter, quote, escape) tuples and returns the best overall candidate plus the runner-up score from a distinct delimiter. */
export const detectBestDialectCandidates = (
  rawText: string,
  skipRows: number,
  comment: string | undefined,
  sampleRows: number
): { readonly best: DialectCandidateScore; readonly runnerUpScore: number } => {
  const bestPerDelim = [] as DialectCandidateScore[];
  for (const delim of CANDIDATE_DELIMITERS) {
    let delimBest = undefined as DialectCandidateScore | undefined;
    for (const q of CANDIDATE_QUOTES) {
      for (const esc of [q, "\\"]) {
        const cand = scoreDialectCandidate(
          rawText,
          delim,
          q,
          esc,
          skipRows,
          comment,
          sampleRows
        );
        if (delimBest === undefined || cand.score > delimBest.score) {
          delimBest = cand;
        }
      }
    }
    if (delimBest !== undefined) {
      bestPerDelim.push(delimBest);
    }
  }
  bestPerDelim.sort((a, b) => b.score - a.score);
  const best = bestPerDelim[0] ?? {
    consistentRows: 0,
    delimiter: ",",
    escape: '"',
    modeCols: 0,
    quote: '"',
    rows: [],
    score: 0,
  };
  const runnerUp = bestPerDelim[1];
  const runnerUpScore = runnerUp === undefined ? 0 : runnerUp.score;
  return { best, runnerUpScore };
};

/** Phase 2 & Phase 3 sniffer: detects header presence via isHeaderRowDistinct and folds widenCsvType across sampled data rows per column. */
export const inferHeaderAndColumns = (
  rows: readonly CsvParsedRow[],
  numCols: number,
  explicitColumnTypes: Readonly<Record<string, CsvScalarType>> | undefined
): {
  readonly columns: readonly CsvColumnSchema[];
  readonly detectedHasHeader: boolean;
} => {
  if (rows.length === 0 || numCols <= 0) {
    return { columns: [], detectedHasHeader: false };
  }
  const firstRow = rows[0];
  if (firstRow === undefined) {
    return { columns: [], detectedHasHeader: false };
  }
  let allStrings = true;
  let allIdent = true;
  const seenNames = new Set<string>();
  let allUniqueNonEmpty = firstRow.fields.length === numCols;
  for (let c = 0; c < numCols; c += 1) {
    const cell = firstRow.fields[c] ?? "";
    const trimmed = cell.trim();
    if (trimmed.length === 0 || seenNames.has(trimmed)) {
      allUniqueNonEmpty = false;
    }
    seenNames.add(trimmed);
    if (classifyCsvCellText(cell) !== "string") {
      allStrings = false;
    }
    if (!HEADER_IDENT_RE.test(trimmed)) {
      allIdent = false;
    }
  }
  let dataHasNonString = false;
  for (let rIdx = 1; rIdx < rows.length; rIdx += 1) {
    const row = rows[rIdx];
    if (row === undefined || row.fields.length !== numCols) {
      continue;
    }
    for (let c = 0; c < numCols; c += 1) {
      if (classifyCsvCellText(row.fields[c] ?? "") !== "string") {
        dataHasNonString = true;
      }
    }
  }
  const detectedHasHeader = isHeaderRowDistinct(
    allStrings,
    allUniqueNonEmpty,
    rows.length - 1,
    dataHasNonString,
    allIdent
  );
  const startIdx = detectedHasHeader ? 1 : 0;
  const colTypes = [] as CsvScalarType[];
  const colNullable = [] as boolean[];
  for (let c = 0; c < numCols; c += 1) {
    colTypes.push("null");
    colNullable.push(false);
  }
  for (let rIdx = startIdx; rIdx < rows.length; rIdx += 1) {
    const row = rows[rIdx];
    if (
      row === undefined ||
      row.unclosedQuote ||
      row.fields.length !== numCols
    ) {
      continue;
    }
    for (let c = 0; c < numCols; c += 1) {
      const ct = classifyCsvCellText(row.fields[c] ?? "");
      if (ct === "null") {
        colNullable[c] = true;
      }
      colTypes[c] = widenCsvType(colTypes[c] ?? "null", ct);
    }
  }
  const columns = [] as CsvColumnSchema[];
  for (let c = 0; c < numCols; c += 1) {
    const name = detectedHasHeader
      ? (firstRow.fields[c] ?? `${"col_"}${String(c)}`).trim()
      : `${"col_"}${String(c)}`;
    const explicit =
      explicitColumnTypes === undefined ? undefined : explicitColumnTypes[name];
    const inferred = colTypes[c] ?? "string";
    const finalType = explicit ?? (inferred === "null" ? "string" : inferred);
    columns.push({ name, nullable: colNullable[c] ?? false, type: finalType });
  }
  return { columns, detectedHasHeader };
};

/** Runs DuckDB MatchAndReplace verification on a single dialect option and appends an explicit CsvDialectMismatch when user input diverges from the sniffed value. */
export const checkDialectMismatch = (
  optionName: string,
  userVal: string | undefined,
  sniffedVal: string,
  mismatches: CsvDialectMismatch[]
): string => {
  const isSet = userVal !== undefined;
  const status = matchAndReplaceOption(isSet, userVal ?? "", sniffedVal);
  if (status === "mismatch") {
    mismatches.push({
      message: `${"CSV Sniffer: detected value different from user input for "}${optionName}${" (set: "}${JSON.stringify(userVal)}${", sniffed: "}${JSON.stringify(sniffedVal)}${")"}`,
      option: optionName,
      sniffedValue: sniffedVal,
      userValue: userVal ?? "",
    });
  }
  return isSet ? (userVal ?? sniffedVal) : sniffedVal;
};

/** Runs DuckDB-style multi-phase CSV/TSV dialect, header, and schema sniffing with MatchAndReplace mismatch surfacing and ambiguity confidence warnings. */
export const sniffCsvDialect = (
  rawText: string,
  options: CsvDialectOptions = {}
): CsvSniffResult => {
  const storeRejects = options.storeRejects !== false;
  const ignoreSet = options.ignoreErrors !== undefined;
  const rejectStatus = shouldStoreReject(
    storeRejects,
    ignoreSet,
    options.ignoreErrors ?? true
  );
  if (rejectStatus === "conflict") {
    throw new Error(
      "STORE_REJECTS option is only supported when IGNORE_ERRORS is not manually set to false"
    );
  }
  const skipRows = options.skipRows ?? 0;
  const sampleRows = options.sampleRows ?? DEFAULT_SAMPLE_ROWS;
  const detectedNewLine = detectNewLine(rawText);
  const picked = detectBestDialectCandidates(
    rawText,
    skipRows,
    options.comment,
    sampleRows
  );
  const best = picked.best;
  const mismatches = [] as CsvDialectMismatch[];
  const effDelimiter = checkDialectMismatch(
    "Delimiter",
    options.delimiter,
    best.delimiter,
    mismatches
  );
  const effQuote = checkDialectMismatch(
    "Quote",
    options.quote,
    best.quote,
    mismatches
  );
  const effEscape = checkDialectMismatch(
    "Escape",
    options.escape,
    best.escape,
    mismatches
  );
  const effNewLine = checkDialectMismatch(
    "New Line",
    options.newLine,
    detectedNewLine,
    mismatches
  ) as "\n" | "\r\n" | "\r";
  const effRows =
    effDelimiter === best.delimiter &&
    effQuote === best.quote &&
    effEscape === best.escape
      ? best.rows
      : scanCsvRows(
          rawText,
          effDelimiter,
          effQuote,
          effEscape,
          skipRows,
          options.comment,
          sampleRows
        );
  const firstEffRow = effRows[0];
  const effModeCols =
    effDelimiter === best.delimiter && best.modeCols > 0
      ? best.modeCols
      : firstEffRow === undefined
        ? 0
        : firstEffRow.fields.length;
  const schemaInfo = inferHeaderAndColumns(
    effRows,
    effModeCols,
    options.columnTypes
  );
  const userHeaderStr =
    options.hasHeader === undefined
      ? undefined
      : options.hasHeader
        ? "true"
        : "false";
  const sniffedHeaderStr = schemaInfo.detectedHasHeader ? "true" : "false";
  const effHeaderStr = checkDialectMismatch(
    "Header",
    userHeaderStr,
    sniffedHeaderStr,
    mismatches
  );
  const effHasHeader = effHeaderStr === "true";
  const confidence = classifySnifferConfidence(
    best.score,
    picked.runnerUpScore,
    best.rows.length
  );
  const warnings = [] as string[];
  if (confidence === "ambiguous" && options.delimiter === undefined) {
    warnings.push(
      `${"Ambiguous CSV/TSV dialect detected (best="}${JSON.stringify(best.delimiter)}${", score="}${String(best.score)}${", runnerUp="}${String(picked.runnerUpScore)}${"); pass explicit delimiter or columnTypes to silence this warning."}`
    );
  }
  for (const mm of mismatches) {
    warnings.push(mm.message);
  }
  return {
    bestScore: best.score,
    columns: schemaInfo.columns,
    confidence,
    delimiter: effDelimiter,
    escape: effEscape,
    hasHeader: effHasHeader,
    mismatches,
    newLine: effNewLine,
    numColumns: effModeCols,
    quote: effQuote,
    runnerUpScore: picked.runnerUpScore,
    sampleRows: best.rows.length,
    warnings,
  };
};

/** Resolves effective output column names from header row or synthetic col_0..col_N names. */
export const resolveEffectiveColumnNames = (
  rows: readonly CsvParsedRow[],
  sniff: CsvSniffResult
): readonly CsvColumnSchema[] => {
  if (sniff.numColumns === 0) {
    return [];
  }
  const out = [] as CsvColumnSchema[];
  const first = rows[0];
  for (let c = 0; c < sniff.numColumns; c += 1) {
    const colMeta = sniff.columns[c];
    const rawName =
      sniff.hasHeader && first !== undefined
        ? (first.fields[c] ?? `${"col_"}${String(c)}`).trim()
        : `${"col_"}${String(c)}`;
    out.push({
      name: rawName,
      nullable: colMeta === undefined ? false : colMeta.nullable,
      type: colMeta === undefined ? "string" : colMeta.type,
    });
  }
  return out;
};

/** Coerces one well-formed row's fields into a typed object, returning either the record or the first failing column index and message. */
export const coerceRowFields = (
  fields: readonly string[],
  columns: readonly CsvColumnSchema[],
  explicitTypes: Readonly<Record<string, CsvScalarType>> | undefined
): {
  readonly badColIdx?: number | undefined;
  readonly badDetail?: string | undefined;
  readonly ok: boolean;
  readonly record?: Record<string, unknown> | undefined;
} => {
  const rec = {} as Record<string, unknown>;
  for (let c = 0; c < columns.length; c += 1) {
    const col = columns[c];
    if (col === undefined) {
      continue;
    }
    const rawCell = fields[c] ?? "";
    const targetType =
      (explicitTypes === undefined ? undefined : explicitTypes[col.name]) ??
      col.type;
    const coerced = coerceCsvCellValue(rawCell, targetType);
    if (!coerced.ok) {
      return {
        badColIdx: c,
        badDetail: `${'column "'}${col.name}${'" expected '}${targetType}${" but got "}${JSON.stringify(rawCell)}`,
        ok: false,
      };
    }
    rec[col.name] = coerced.value;
  }
  return { ok: true, record: rec };
};

/** Parses a full CSV/TSV text non-abortingly using multi-phase dialect sniffing, returning valid typed records alongside queryable CsvRejectRecord entries annotated with Unicode source-span carets. */
export const parseCsvTable = (
  rawText: string,
  sourcePath: string,
  options: CsvDialectOptions = {}
): CsvParseResult => {
  const sniff = sniffCsvDialect(rawText, options);
  const skipRows = options.skipRows ?? 0;
  const allRows = scanCsvRows(
    rawText,
    sniff.delimiter,
    sniff.quote,
    sniff.escape,
    skipRows,
    options.comment,
    0
  );
  const columns = resolveEffectiveColumnNames(allRows, sniff);
  const startIdx = sniff.hasHeader ? 1 : 0;
  const records = [] as Record<string, unknown>[];
  const rejects = [] as CsvRejectRecord[];
  const storeRejects = options.storeRejects !== false;
  for (let i = startIdx; i < allRows.length; i += 1) {
    const row = allRows[i];
    if (row === undefined) {
      continue;
    }
    if (row.unclosedQuote) {
      const msg = `${"unclosed quoted field on line "}${String(row.line)}`;
      if (storeRejects) {
        rejects.push({
          caretContext: formatSpanCaretDiagnostic(
            rawText,
            row.offset,
            row.raw.length,
            msg,
            { label: sourcePath }
          ).rendered,
          column: 1,
          detail: msg,
          kind: "unclosed_quote",
          line: row.line,
          raw: row.raw,
          source: sourcePath,
        });
      }
      continue;
    }
    if (row.fields.length !== columns.length) {
      const msg = `${"expected "}${String(columns.length)}${" columns, got "}${String(row.fields.length)}`;
      if (storeRejects) {
        rejects.push({
          caretContext: formatSpanCaretDiagnostic(
            rawText,
            row.offset,
            row.raw.length,
            msg,
            { label: sourcePath }
          ).rendered,
          column: 1,
          detail: msg,
          kind: "column_count_mismatch",
          line: row.line,
          raw: row.raw,
          source: sourcePath,
        });
      }
      continue;
    }
    const coerced = coerceRowFields(row.fields, columns, options.columnTypes);
    if (coerced.ok && coerced.record !== undefined) {
      records.push(coerced.record);
    } else {
      const badMsg = coerced.badDetail ?? "type coercion failed";
      const badCol = (coerced.badColIdx ?? 0) + 1;
      if (storeRejects) {
        rejects.push({
          caretContext: formatSpanCaretDiagnostic(
            rawText,
            row.offset,
            row.raw.length,
            badMsg,
            { label: sourcePath }
          ).rendered,
          column: badCol,
          detail: badMsg,
          kind: "type_coercion_error",
          line: row.line,
          raw: row.raw,
          source: sourcePath,
        });
      }
    }
  }
  return {
    records,
    rejects,
    sniff: {
      bestScore: sniff.bestScore,
      columns,
      confidence: sniff.confidence,
      delimiter: sniff.delimiter,
      escape: sniff.escape,
      hasHeader: sniff.hasHeader,
      mismatches: sniff.mismatches,
      newLine: sniff.newLine,
      numColumns: sniff.numColumns,
      quote: sniff.quote,
      runnerUpScore: sniff.runnerUpScore,
      sampleRows: sniff.sampleRows,
      warnings: sniff.warnings,
    },
    warnings: sniff.warnings,
  };
};
