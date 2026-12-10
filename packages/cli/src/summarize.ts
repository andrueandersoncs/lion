/**
 * DuckDB-inspired one-command `lion summarize` column profiler computing min, max, exact distinct count, avg, std, q25/q50/q75 quartiles, count, and null_percentage over Lion databases, query results, and JSON/JSONL/CSV/TSV files.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import {
  type DuckBoxColumn,
  type DuckBoxTableInput,
  extractNumericValue,
  inferScalarTypeName,
  mergeColumnTypeName,
  type SummarizeColumnProfile,
} from "@lionlang/ui/duckbox";
import { Effect } from "effect";

const parseDelimitedTable = (
  text: string,
  delimiter: string
): { readonly headers: string[]; readonly rows: unknown[][] } => {
  const rawRows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      field = "";
      if (row.some((cell) => cell.length > 0)) {
        rawRows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) {
      rawRows.push(row);
    }
  }
  if (rawRows.length === 0) {
    return { headers: [], rows: [] };
  }
  const headers = rawRows[0] ?? [];
  const coerceCell = (val: string): unknown => {
    const t = val.trim();
    if (t === "") {
      return null;
    }
    if (t === "true") {
      return true;
    }
    if (t === "false") {
      return false;
    }
    const n = Number(t);
    return Number.isFinite(n) && t !== "" ? n : val;
  };
  const rows = rawRows.slice(1).map((r) => r.map(coerceCell));
  return { headers, rows };
};

export interface SummarizeDatabaseOptions {
  readonly derived?: boolean | undefined;
  readonly relation?: string | undefined;
}

export interface NumericSummaryStats {
  readonly avg: number;
  readonly max: number;
  readonly min: number;
  readonly q25: number;
  readonly q50: number;
  readonly q75: number;
  readonly std: number;
}

/** Rounds a floating summary metric to 6 decimal places to avoid IEEE binary display noise. */
export const roundMetric = (val: number): number =>
  Math.round(val * 1_000_000) / 1_000_000;

/** Computes exact linear-interpolation quantile p in [0, 1] over a non-empty ascending sorted numeric array. */
export const sortedQuantile = (
  sorted: readonly number[],
  p: number
): number => {
  const n = sorted.length;
  if (n === 1) {
    return sorted[0] ?? 0;
  }
  const pos = (n - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const loVal = sorted[lo] ?? 0;
  const hiVal = sorted[hi] ?? 0;
  if (lo === hi) {
    return roundMetric(loVal);
  }
  const weight = pos - lo;
  const interp = loVal * (1 - weight) + hiVal * weight;
  return roundMetric(interp);
};

/** Computes exact min, max, avg, population std, and q25/q50/q75 over a non-empty list of numeric values. */
export const computeNumericStats = (
  nums: readonly number[]
): NumericSummaryStats => {
  const sorted = [...nums].sort((a, b) => a - b);
  let sum = 0;
  for (const v of sorted) {
    sum += v;
  }
  const mean = sum / sorted.length;
  let sqDiff = 0;
  for (const v of sorted) {
    const d = v - mean;
    sqDiff += d * d;
  }
  const std = Math.sqrt(sqDiff / sorted.length);
  return {
    avg: roundMetric(mean),
    max: sorted.at(-1) ?? 0,
    min: sorted[0] ?? 0,
    q25: sortedQuantile(sorted, 0.25),
    q50: sortedQuantile(sorted, 0.5),
    q75: sortedQuantile(sorted, 0.75),
    std: roundMetric(std),
  };
};

/** Produces a stable distinct-count key for any non-null Lion value. */
export const canonicalDistinctKey = (val: unknown): string => {
  const num = extractNumericValue(val);
  if (num !== undefined) {
    return `n:${num}`;
  }
  if (typeof val === "string") {
    return `s:${val}`;
  }
  if (typeof val === "boolean") {
    return `b:${val}`;
  }
  return `j:${JSON.stringify(val)}`;
};

/** Formats null_count / count as a DuckDB-style two-decimal percentage string (e.g. 0.00%, 25.00%). */
export const formatNullPercentage = (
  nullCount: number,
  totalCount: number
): string =>
  totalCount <= 0 ? "0.00%" : `${((nullCount * 100) / totalCount).toFixed(2)}%`;

/** Computes a complete DuckDB-style SummarizeColumnProfile for one column across rows. */
export const profileSingleColumn = (
  columnName: string,
  colIndex: number,
  rows: readonly (readonly unknown[])[],
  relationName?: string | undefined
): SummarizeColumnProfile => {
  const count = rows.length;
  let nullCount = 0;
  let colType = "null";
  const distinct = new Set();
  const nums = [] as number[];
  const texts = [] as string[];
  let allNumeric = true;
  for (const row of rows) {
    const v = row[colIndex];
    if (v === null || v === undefined) {
      nullCount += 1;
    } else {
      colType = mergeColumnTypeName(colType, inferScalarTypeName(v));
      distinct.add(canonicalDistinctKey(v));
      const n = extractNumericValue(v);
      if (n === undefined) {
        allNumeric = false;
        texts.push(typeof v === "string" ? v : String(v));
      } else {
        nums.push(n);
      }
    }
  }
  const nullPct = formatNullPercentage(nullCount, count);
  const hasNumericStats = allNumeric && nums.length > 0;
  if (hasNumericStats) {
    const ns = computeNumericStats(nums);
    return {
      avg: ns.avg,
      column_name: columnName,
      column_type: colType,
      count,
      distinct: distinct.size,
      max: ns.max,
      min: ns.min,
      null_count: nullCount,
      null_percentage: nullPct,
      q25: ns.q25,
      q50: ns.q50,
      q75: ns.q75,
      relation: relationName,
      std: ns.std,
    };
  }
  const allText = [...texts, ...nums.map((x) => String(x))].sort();
  const minVal = allText.length > 0 ? allText[0] : null;
  const maxVal = allText.length > 0 ? allText.at(-1) : null;
  return {
    avg: null,
    column_name: columnName,
    column_type: colType,
    count,
    distinct: distinct.size,
    max: maxVal,
    min: minVal,
    null_count: nullCount,
    null_percentage: nullPct,
    q25: null,
    q50: null,
    q75: null,
    relation: relationName,
    std: null,
  };
};

/** Profiles every column of a row matrix, returning DuckDB SUMMARIZE statistics per column. */
export const summarizeRows = (
  columns: readonly string[],
  rows: readonly (readonly unknown[])[],
  relationName?: string | undefined
): readonly SummarizeColumnProfile[] =>
  columns.map((colName, idx) =>
    profileSingleColumn(colName, idx, rows, relationName)
  );

/** Profiles an array of JSON records into DuckDB SUMMARIZE column statistics. */
export const summarizeRecords = (
  records: readonly Record<string, unknown>[],
  relationName?: string | undefined
): readonly SummarizeColumnProfile[] => {
  const keySet = new Set();
  const columns = [] as string[];
  for (const rec of records) {
    for (const k of Object.keys(rec)) {
      if (!keySet.has(k)) {
        keySet.add(k);
        columns.push(k);
      }
    }
  }
  const rows = records.map((rec) => columns.map((k) => rec[k]));
  return summarizeRows(columns, rows, relationName);
};

/** Profiles all (or one selected) relations in a Lion LogicDatabase, supporting base facts or --derived rule evaluation. */
export const summarizeDatabase = (
  store: LogicDatabase,
  options?: SummarizeDatabaseOptions | undefined
): Effect.Effect<readonly SummarizeColumnProfile[], unknown> =>
  Effect.gen(function* () {
    const opts = options ?? {};
    const targetRel = opts.relation;
    const useDerived = opts.derived === true;
    const names = [...store.relations.keys()].sort();
    const selected =
      targetRel === undefined ? names : names.filter((n) => n === targetRel);
    if (targetRel !== undefined && selected.length === 0) {
      return yield* Effect.fail(
        new Error(`Relation "${targetRel}" not found in database.`)
      );
    }
    const profiles = [] as SummarizeColumnProfile[];
    for (const name of selected) {
      const rel = store.relations.get(name);
      if (rel === undefined) {
        continue;
      }
      const cols = rel.columns;
      let rows = [] as (readonly unknown[])[];
      if (useDerived) {
        const vars = cols.map((_c, i) => `?c${i}`);
        const found = yield* run(["query", [name, ...vars]], stdlib, {
          database: store,
        });
        if (Array.isArray(found)) {
          rows = found.map((rec) =>
            vars.map((v) => (rec as Record<string, unknown>)[v.slice(1)])
          );
        }
      } else {
        const factSet = store.facts.get(name);
        if (factSet !== undefined) {
          rows = [...factSet.values()];
        }
      }
      const relProfiles = summarizeRows(cols, rows, name);
      for (const p of relProfiles) {
        profiles.push(p);
      }
    }
    return profiles;
  });

/** Profiles tabular data directly from CSV, TSV, JSON, or JSONL text. */
export const summarizeTextFile = (
  text: string,
  ext: string,
  sourceName?: string | undefined
): readonly SummarizeColumnProfile[] => {
  const lowerExt = ext.toLowerCase();
  if (lowerExt === ".csv" || lowerExt === ".tsv") {
    const parsed = parseDelimitedTable(text, lowerExt === ".tsv" ? "\t" : ",");
    return summarizeRows(parsed.headers, parsed.rows, sourceName);
  }
  if (lowerExt === ".jsonl" || lowerExt === ".ndjson") {
    const recs = [] as Record<string, unknown>[];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        continue;
      }
      const obj = JSON.parse(trimmed);
      if (typeof obj === "object" && obj !== null && !Array.isArray(obj)) {
        recs.push(obj as Record<string, unknown>);
      }
    }
    return summarizeRecords(recs, sourceName);
  }
  const parsedJson = JSON.parse(text);
  if (Array.isArray(parsedJson)) {
    const recs = parsedJson.filter(
      (x) => typeof x === "object" && x !== null && !Array.isArray(x)
    );
    return summarizeRecords(recs as Record<string, unknown>[], sourceName);
  }
  if (typeof parsedJson === "object" && parsedJson !== null) {
    return summarizeRecords(
      [parsedJson as Record<string, unknown>],
      sourceName
    );
  }
  return [];
};

/** Converts SummarizeColumnProfile[] into a DuckBoxTableInput with DuckDB SUMMARIZE column layout and alignments. */
export const summarizeProfilesToTable = (
  profiles: readonly SummarizeColumnProfile[],
  title?: string | undefined
): DuckBoxTableInput => {
  const includeRel = profiles.some((p) => p.relation !== undefined);
  const baseCols = [
    { align: "left", name: "column_name", type: "string" },
    { align: "left", name: "column_type", type: "string" },
    { align: "right", name: "min", type: "mixed" },
    { align: "right", name: "max", type: "mixed" },
    { align: "right", name: "distinct", type: "integer" },
    { align: "right", name: "avg", type: "number" },
    { align: "right", name: "std", type: "number" },
    { align: "right", name: "q25", type: "number" },
    { align: "right", name: "q50", type: "number" },
    { align: "right", name: "q75", type: "number" },
    { align: "right", name: "count", type: "integer" },
    { align: "right", name: "null_percentage", type: "string" },
  ] as DuckBoxColumn[];
  const columns = (
    includeRel
      ? [{ align: "left", name: "relation", type: "string" }, ...baseCols]
      : baseCols
  ) as readonly DuckBoxColumn[];
  const rows = profiles.map((p) =>
    includeRel
      ? [
          p.relation ?? "",
          p.column_name,
          p.column_type,
          p.min,
          p.max,
          p.distinct,
          p.avg,
          p.std,
          p.q25,
          p.q50,
          p.q75,
          p.count,
          p.null_percentage,
        ]
      : [
          p.column_name,
          p.column_type,
          p.min,
          p.max,
          p.distinct,
          p.avg,
          p.std,
          p.q25,
          p.q50,
          p.q75,
          p.count,
          p.null_percentage,
        ]
  );
  return { columns, rows, title };
};
