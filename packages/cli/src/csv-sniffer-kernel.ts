// Generated from specs/cli/csv-sniffer-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified kernel for DuckDB-inspired multi-phase CSV/TSV dialect sniffing, MatchAndReplace mismatch checks, store_rejects option validation, header distinction, and join-semilattice scalar type widening.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] matchAndReplaceOption distinguishes adopted, matched, and mismatch cleanly (proved: true, proof/valid?: true)
 * - [prove] classifySnifferConfidence flags insufficient, ambiguous within 10%, and high confidence (proved: true, proof/valid?: true)
 * - [prove] shouldStoreReject enforces DuckDB store_rejects vs ignore_errors=false conflict check (proved: true, proof/valid?: true)
 * - [prove] widenCsvType satisfies identity, absorbing top, commutativity, and integer-to-number promotion (proved: true, proof/valid?: true)
 * - [prove] isCsvTypeCompatible accepts integer for number, null for any, and rejects string for integer (proved: true, proof/valid?: true)
 * - [prove] isHeaderRowDistinct rejects numeric or duplicate first rows and accepts typed-data headers (proved: true, proof/valid?: true)
 * - [prove] classifyRejectFindingKind maps every reject reason to its canonical ingest_finding kind (proved: true, proof/valid?: true)
 */

export type CsvScalarType = "null" | "boolean" | "integer" | "number" | "string";

export type CsvOptionMatchResult = "adopted" | "matched" | "mismatch";

export type CsvSnifferConfidence = "high" | "ambiguous" | "insufficient";

export type CsvStoreRejectsStatus = "ok" | "conflict" | "disabled";

export type CsvRejectReason = "column_count_mismatch" | "unclosed_quote" | "type_coercion_error" | "missing_required_column" | "duplicate_conflicting_key" | "malformed_json" | "dialect_mismatch";

export type CsvRejectFindingKind = "unreadable" | "unbacked" | "contested";

/** DuckDB MatchAndReplace semantics: adopts the sniffed value when unset by user, confirms match when equal, or flags explicit mismatch when user input disagrees with sniffed dialect. */
export const matchAndReplaceOption = (userSet: boolean, userVal: string, sniffedVal: string): CsvOptionMatchResult => {
  if (!(userSet)) {
    return "adopted";
  }
  if (userVal === sniffedVal) {
    return "matched";
  }
  return "mismatch";
};

/** Classifies dialect sniffing confidence into insufficient (no usable rows/score), ambiguous (runner-up delimiter within 10% of best score), or high. */
export const classifySnifferConfidence = (bestScore: number, runnerUpScore: number, sampleRows: number): CsvSnifferConfidence => {
  if ((sampleRows <= 0) || (bestScore <= 0)) {
    return "insufficient";
  }
  if ((runnerUpScore > 0) && (((bestScore - runnerUpScore) * 10) <= bestScore)) {
    return "ambiguous";
  }
  return "high";
};

/** DuckDB CSVReaderOptions::Verify consistency check: rejects incompatible store_rejects=true paired with user-set ignore_errors=false. */
export const shouldStoreReject = (storeRejects: boolean, ignoreErrorsSetByUser: boolean, ignoreErrors: boolean): CsvStoreRejectsStatus => {
  if (!(storeRejects)) {
    return "disabled";
  }
  if (ignoreErrorsSetByUser && !(ignoreErrors)) {
    return "conflict";
  }
  return "ok";
};

/** Join-semilattice type widening over null < { boolean, integer < number } < string for deterministic multi-row CSV schema inference. */
export const widenCsvType = (a: CsvScalarType, b: CsvScalarType): CsvScalarType => {
  if (a === "null") {
    return b;
  }
  if (b === "null") {
    return a;
  }
  if (a === b) {
    return a;
  }
  if (((a === "integer") && (b === "number")) || ((a === "number") && (b === "integer"))) {
    return "number";
  }
  return "string";
};

/** Returns true iff an observed CSV cell scalar type satisfies a declared target column scalar type without coercion loss. */
export const isCsvTypeCompatible = (declared: CsvScalarType, observed: CsvScalarType): boolean =>
  (declared === "string") || (observed === "null") || (declared === observed) || ((declared === "number") && (observed === "integer"));

/** Deterministic Phase-2 CSV header detector: requires all-string unique non-empty first-row labels plus either typed data rows, header-only input, or clean identifier-like column names. */
export const isHeaderRowDistinct = (firstRowAllStrings: boolean, firstRowAllUniqueNonEmpty: boolean, dataRowCount: number, dataHasNonString: boolean, firstRowAllIdentifierLike: boolean): boolean =>
  firstRowAllStrings && firstRowAllUniqueNonEmpty && ((dataRowCount <= 0) || dataHasNonString || firstRowAllIdentifierLike);

const CLASSIFY_REJECT_FINDING_KIND_TABLE: Readonly<Record<string, CsvRejectFindingKind>> = {
  "duplicate_conflicting_key": "contested",
  "missing_required_column": "unbacked",
};

/** Maps each ingest_reject reason to its canonical ingest_finding completeness kind so rejects and completeness findings remain strictly aligned. */
export const classifyRejectFindingKind = (reason: CsvRejectReason): CsvRejectFindingKind =>
  CLASSIFY_REJECT_FINDING_KIND_TABLE[reason] ?? "unreadable";
