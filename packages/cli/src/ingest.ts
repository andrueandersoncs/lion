/**
 * Lean declarative loader for JSON, JSONL, CSV, TSV, and contract specifications
 * producing standard Lion `["begin", ["relation", ...], ["fact", ...]]` programs.
 */

import { readdir, readFile } from "node:fs/promises";
import { join as joinPath, relative } from "node:path";
import { isPlainObject } from "@lionlang/core/logic/terms";
import { Effect } from "effect";
import {
  ingestContractSpecDocument,
  ingestContractSpecFile,
} from "./contract-ingest.ts";

export type {
  ContractEdgeRecord,
  ContractIngestFinding,
  ContractIngestReport,
  ContractMessageRecord,
  ContractServiceRecord,
} from "./contract-ingest.ts";

export interface CsvDialectOptions {
  readonly delimiter?: string;
  readonly hasHeader?: boolean;
}

export interface IngestionSourceSpec {
  readonly csv?: CsvDialectOptions;
  readonly format?: "csv" | "json" | "jsonl" | "tsv";
  readonly path: string;
}

export interface IngestionManifest {
  readonly columns: readonly string[];
  readonly key?: readonly string[];
  readonly relation: string;
  readonly requiredColumns?: readonly string[];
  readonly sources: readonly IngestionSourceSpec[];
}

export interface IngestionReject {
  readonly detail: string;
  readonly line: number;
  readonly source: string;
}

export interface IngestionRow {
  readonly source: string;
  readonly values: readonly unknown[];
}

export interface IngestionReport {
  readonly filesRead: readonly string[];
  readonly lionProgram: readonly unknown[];
  readonly ok: boolean;
  readonly rejectCount: number;
  readonly rejects: readonly IngestionReject[];
  readonly rows: readonly IngestionRow[];
}

const parseDelimitedRows = (
  text: string,
  delimiter: string
): readonly (readonly string[])[] => {
  const rows: string[][] = [];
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
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.length > 0)) {
      rows.push(row);
    }
  }
  return rows;
};

const coerceCsvScalar = (raw: string): unknown => {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }
  if (trimmed === "true") {
    return true;
  }
  if (trimmed === "false") {
    return false;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) && trimmed !== "" ? n : raw;
};

const inferFormat = (
  spec: IngestionSourceSpec
): "csv" | "json" | "jsonl" | "tsv" => {
  if (spec.format !== undefined) {
    return spec.format;
  }
  const lower = spec.path.toLowerCase();
  if (lower.endsWith(".tsv")) {
    return "tsv";
  }
  if (lower.endsWith(".csv")) {
    return "csv";
  }
  if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson")) {
    return "jsonl";
  }
  return "json";
};

const encodeFactAtom = (val: unknown): unknown =>
  Array.isArray(val) || isPlainObject(val) ? ["quote", val] : val;

const recordsToRows = (
  records: readonly Record<string, unknown>[],
  columns: readonly string[],
  requiredColumns: readonly string[],
  sourcePath: string,
  rows: IngestionRow[],
  rejects: IngestionReject[]
): void => {
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec === undefined || !isPlainObject(rec)) {
      rejects.push({
        detail: "Expected JSON object row",
        line: i + 1,
        source: sourcePath,
      });
      continue;
    }
    const missing = requiredColumns.find(
      (col) => rec[col] === undefined || rec[col] === null
    );
    if (missing !== undefined) {
      rejects.push({
        detail: `Missing required column "${missing}"`,
        line: i + 1,
        source: sourcePath,
      });
      continue;
    }
    rows.push({
      source: sourcePath,
      values: columns.map((c) => (rec[c] === undefined ? null : rec[c])),
    });
  }
};

/** Ingests an in-memory map of files according to `manifest`, producing a declarative Lion program. */
export const ingestInMemory = (
  manifest: IngestionManifest,
  files: Readonly<Record<string, string>>
): Effect.Effect<IngestionReport, unknown> =>
  Effect.sync(() => {
    const filesRead: string[] = [];
    const rows: IngestionRow[] = [];
    const rejects: IngestionReject[] = [];
    const required = manifest.requiredColumns ?? manifest.key ?? [];
    for (const source of manifest.sources) {
      const content = files[source.path];
      if (content === undefined) {
        rejects.push({
          detail: `Missing source file "${source.path}"`,
          line: 0,
          source: source.path,
        });
        continue;
      }
      filesRead.push(source.path);
      const fmt = inferFormat(source);
      if (fmt === "csv" || fmt === "tsv") {
        const delim = source.csv?.delimiter ?? (fmt === "tsv" ? "\t" : ",");
        const matrix = parseDelimitedRows(content, delim);
        if (matrix.length === 0) {
          continue;
        }
        const hasHeader = source.csv?.hasHeader ?? true;
        const headers = hasHeader
          ? (matrix[0] ?? manifest.columns).map((h) => h.trim())
          : manifest.columns;
        const dataStart = hasHeader ? 1 : 0;
        for (let r = dataStart; r < matrix.length; r += 1) {
          const lineCells = matrix[r] ?? [];
          const rec: Record<string, unknown> = {};
          for (let c = 0; c < headers.length; c += 1) {
            const name = headers[c];
            if (name !== undefined && lineCells[c] !== undefined) {
              rec[name] = coerceCsvScalar(lineCells[c] ?? "");
            }
          }
          recordsToRows(
            [rec],
            manifest.columns,
            required,
            source.path,
            rows,
            rejects
          );
        }
      } else if (fmt === "jsonl") {
        const objs: Record<string, unknown>[] = [];
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i += 1) {
          const trimmed = (lines[i] ?? "").trim();
          if (trimmed.length === 0) {
            continue;
          }
          try {
            objs.push(JSON.parse(trimmed) as Record<string, unknown>);
          } catch (err) {
            rejects.push({
              detail: err instanceof Error ? err.message : String(err),
              line: i + 1,
              source: source.path,
            });
          }
        }
        recordsToRows(
          objs,
          manifest.columns,
          required,
          source.path,
          rows,
          rejects
        );
      } else {
        try {
          const parsed = JSON.parse(content) as unknown;
          const objs = Array.isArray(parsed)
            ? (parsed as Record<string, unknown>[])
            : [parsed as Record<string, unknown>];
          recordsToRows(
            objs,
            manifest.columns,
            required,
            source.path,
            rows,
            rejects
          );
        } catch (err) {
          rejects.push({
            detail: err instanceof Error ? err.message : String(err),
            line: 1,
            source: source.path,
          });
        }
      }
    }
    const relMeta =
      manifest.key !== undefined && manifest.key.length > 0
        ? [{ key: [...manifest.key] }]
        : [];
    const relDecl = [
      "relation",
      manifest.relation,
      [...manifest.columns],
      ...relMeta,
    ];
    const factAtoms = rows.map((row) => [
      manifest.relation,
      ...row.values.map(encodeFactAtom),
    ]);
    const lionProgram: unknown[] =
      factAtoms.length > 0
        ? ["begin", relDecl, ["fact", ...factAtoms]]
        : ["begin", relDecl];
    return {
      filesRead,
      lionProgram,
      ok: rejects.length === 0,
      rejectCount: rejects.length,
      rejects,
      rows,
    };
  });

const listFilesRecursive = async (
  baseDir: string,
  dir: string,
  out: Record<string, string>
): Promise<void> => {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = joinPath(dir, entry.name);
    if (entry.isDirectory()) {
      await listFilesRecursive(baseDir, full, out);
    } else if (entry.isFile()) {
      const rel = relative(baseDir, full).replaceAll("\\", "/");
      out[rel] = await readFile(full, "utf8");
    }
  }
};

/** Walks `rootDir` and runs `ingestInMemory` on all discovered files. */
export const ingestFromDirectory = (
  manifest: IngestionManifest,
  rootDir: string,
  excludeRelativePaths: readonly string[] = []
): Effect.Effect<IngestionReport, unknown> =>
  Effect.gen(function* () {
    const files: Record<string, string> = {};
    yield* Effect.tryPromise(() => listFilesRecursive(rootDir, rootDir, files));
    for (const excluded of excludeRelativePaths) {
      Reflect.deleteProperty(files, excluded.replaceAll("\\", "/"));
    }
    return yield* ingestInMemory(manifest, files);
  });

/** Ingests standalone CSV or TSV text into a declared Lion relation. */
export const ingestCsvText = (
  rawText: string,
  options: {
    readonly csv?: CsvDialectOptions;
    readonly key?: readonly string[];
    readonly relation?: string;
    readonly requiredColumns?: readonly string[];
    readonly sourcePath?: string;
  } = {}
): Effect.Effect<IngestionReport, unknown> => {
  const sourcePath = options.sourcePath ?? "inline.csv";
  const delim =
    options.csv?.delimiter ??
    (sourcePath.toLowerCase().endsWith(".tsv") ? "\t" : ",");
  const matrix = parseDelimitedRows(rawText, delim);
  const firstRow = matrix[0] ?? [];
  const hasHeader = options.csv?.hasHeader ?? true;
  const cols = hasHeader
    ? firstRow.map((h, i) => (h.trim().length > 0 ? h.trim() : `col_${i}`))
    : firstRow.map((_, i) => `col_${i}`);
  const manifest: IngestionManifest = {
    columns: cols,
    ...(options.key === undefined ? {} : { key: options.key }),
    relation: options.relation ?? "csv_row",
    ...(options.requiredColumns === undefined
      ? {}
      : { requiredColumns: options.requiredColumns }),
    sources: [
      {
        csv: options.csv ?? {},
        format: delim === "\t" ? "tsv" : "csv",
        path: sourcePath,
      },
    ],
  };
  return ingestInMemory(manifest, { [sourcePath]: rawText });
};

/** Ingests a parsed AsyncAPI/OpenAPI/Avro/JSON-Schema contract document into Lion Datalog relations. */
export const ingestContractSpec = (
  doc: unknown,
  sourceUri = "inline://contract.json"
) => ingestContractSpecDocument(doc, sourceUri);

/** Reads and ingests a local JSON or YAML contract file with symlink-safe local $ref resolution. */
export const ingestContractSpecFromFile = (
  filePath: string,
  rootDir?: string
) => ingestContractSpecFile(filePath, rootDir);
