import { readdir, readFile } from "node:fs/promises";
import { join as joinPath, relative } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { sha256Hex } from "@lionlang/core/logic/envelope";
import type { JournaledDatabase } from "@lionlang/core/logic/journal";
import { isPlainObject as isPlainRecord } from "@lionlang/core/logic/terms";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import {
  type AttachedQuote,
  attachCodeQuotes as attachCodeQuotesImpl,
  buildAtomicIngestCommitProgram,
  buildDocumentRecord,
  buildStagedFactRecord,
  buildWithdrawDocumentCommitProgram,
  type CitedFactRecord,
  chunkPassages as chunkPassagesImpl,
  collectReconciledFactUpdates,
  DEFAULT_DECISION_FLOORS as DEFAULT_DECISION_FLOORS_IMPL,
  type DecisionFloorEvaluation,
  type DecisionFloors,
  type DecisionScores,
  type ExtractedCandidate,
  type ExtractFactsResult,
  evaluateDecisionFloors as evaluateDecisionFloorsImpl,
  formatNumberedPassages as formatNumberedPassagesImpl,
  type HydratedQuoteResult,
  type HydrateTextResult,
  type IngestDocumentRecord,
  makeHydratedQuote,
  makeMismatchHydratedQuotes,
  type PassageChunk,
  type ProseDocumentInput,
  type RejectedCandidate,
  type RetractUndoResult,
  type SupersedeEdgeInput,
  segmentPassages as segmentPassagesImpl,
  type WithdrawDocumentResult,
} from "./citation-ingest.ts";
import {
  type ContractIngestReport,
  ingestContractSpecDocument as ingestContractSpecDocumentImpl,
  ingestContractSpecFile as ingestContractSpecFileImpl,
} from "./contract-ingest.ts";
import {
  type CsvDialectOptions,
  type CsvSniffResult,
  parseCsvTable,
  sniffCsvDialect,
} from "./csv-sniffer.ts";
import { classifyRejectFindingKind } from "./csv-sniffer-kernel.ts";
import ingestRulesProgram from "./ingest-rules.json";

export type {
  AttachedQuote,
  CitedFactRecord,
  DecisionFloors,
  DecisionScores,
  ExtractedCandidate,
  ExtractFactsResult,
  HydratedQuoteResult,
  HydrateTextResult,
  IngestDocumentRecord,
  Passage,
  PassageChunk,
  ProseDocumentInput,
  RejectedCandidate,
  RetractUndoResult,
  WithdrawDocumentResult,
} from "./citation-ingest.ts";
export type {
  ContractEdgeRecord,
  ContractIngestFinding,
  ContractIngestReport,
  ContractMessageRecord,
  ContractServiceRecord,
} from "./contract-ingest.ts";
export type {
  CsvColumnSchema,
  CsvDialectMismatch,
  CsvDialectOptions,
  CsvParseResult,
  CsvRejectRecord,
  CsvSniffResult,
} from "./csv-sniffer.ts";
export type {
  CsvOptionMatchResult,
  CsvRejectReason,
  CsvScalarType,
  CsvSnifferConfidence,
  CsvStoreRejectsStatus,
} from "./csv-sniffer-kernel.ts";

export interface RawFindingInput {
  readonly detail: string;
  readonly kind: FindingKind;
  readonly question: string;
  readonly source: string;
  readonly where: string;
}

export interface IngestionFinding extends RawFindingInput {
  readonly category: FindingCategory;
}

export interface IngestionLandmark {
  readonly card: LandmarkCard;
  readonly name: string;
  readonly parent?: string;
  readonly paths?: readonly string[];
}

export interface IngestionDeclaredCheck {
  readonly card?: string;
  readonly name: string;
  readonly reason: string;
  readonly underLandmark: string;
}

export interface IngestionIgnoredFile {
  readonly path: string;
  readonly reason: string;
}

export interface IngestionReject {
  readonly caretContext?: string | undefined;
  readonly column: number;
  readonly detail: string;
  readonly kind: string;
  readonly line: number;
  readonly raw: string;
  readonly source: string;
}

export interface IngestionSourceSpec {
  readonly csv?: CsvDialectOptions;
  readonly format?: "json" | "jsonl" | "csv" | "tsv";
  readonly minRows?: number;
  readonly path: string;
  readonly reader?: string;
}

export interface IngestionManifest {
  readonly checks?: readonly IngestionDeclaredCheck[];
  readonly columns: readonly string[];
  readonly ignored?: readonly IngestionIgnoredFile[];
  readonly key?: readonly string[];
  readonly landmarks?: readonly IngestionLandmark[];
  readonly relation: string;
  readonly requiredColumns?: readonly string[];
  readonly sources: readonly IngestionSourceSpec[];
}

export interface IngestionRow {
  readonly source: string;
  readonly values: readonly unknown[];
}

export interface IngestionInput {
  readonly checks?: readonly IngestionDeclaredCheck[];
  readonly columns?: readonly string[];
  readonly filesIgnored?: readonly IngestionIgnoredFile[];
  readonly filesRead?: readonly {
    readonly path: string;
    readonly reader: string;
  }[];
  readonly filesSeen?: readonly string[];
  readonly key?: readonly string[];
  readonly landmarkSites?: readonly {
    readonly name: string;
    readonly path: string;
  }[];
  readonly landmarks?: readonly {
    readonly card: LandmarkCard;
    readonly name: string;
    readonly parent: string;
  }[];
  readonly rawFindings?: readonly RawFindingInput[];
  readonly rejects?: readonly IngestionReject[];
  readonly relation?: string;
  readonly rows?: readonly IngestionRow[];
  readonly sniffedDialects?: Readonly<Record<string, CsvSniffResult>>;
}

export interface IngestionReport {
  readonly diagnosticCount: number;
  readonly findings: readonly IngestionFinding[];
  readonly lionProgram: readonly unknown[];
  readonly lossCount: number;
  readonly ok: boolean;
  readonly quiet: boolean;
  readonly rejectCount: number;
  readonly rejects: readonly IngestionReject[];
  readonly rows: readonly IngestionRow[];
  readonly sniffedDialects?: Readonly<Record<string, CsvSniffResult>>;
}

interface RowExtractionState {
  readonly keyIndices: readonly number[];
  readonly manifest: IngestionManifest;
  readonly rawFindings: RawFindingInput[];
  readonly rejects: IngestionReject[];
  readonly requiredSet: ReadonlySet<string>;
  readonly rows: IngestionRow[];
  readonly seenKeys: Map<string, string>;
  readonly sniffedDialects: Record<string, CsvSniffResult>;
}

export interface ExtractFactsOptions {
  readonly chunkOverlap?: number | string;
  readonly chunkSize?: number;
  readonly evaluator?: (
    candidate: ExtractedCandidate,
    quotes: readonly AttachedQuote[],
    evidenceContext: string
  ) =>
    | Effect.Effect<DecisionScores, unknown>
    | Promise<DecisionScores>
    | DecisionScores;
  readonly extractor: (
    chunk: PassageChunk,
    numberedPrompt: string
  ) =>
    | Effect.Effect<readonly ExtractedCandidate[], unknown>
    | Promise<readonly ExtractedCandidate[]>
    | readonly ExtractedCandidate[];
  readonly floors?: Partial<DecisionFloors>;
  readonly journal?: JournaledDatabase;
  readonly keepDocumentText?: boolean;
  readonly maxPassageChars?: number;
  readonly repairer?: (
    candidate: ExtractedCandidate,
    failedAxes: readonly string[],
    quotes: readonly AttachedQuote[]
  ) =>
    | Effect.Effect<ExtractedCandidate, unknown>
    | Promise<ExtractedCandidate>
    | ExtractedCandidate;
  readonly sentencePassages?: boolean;
  readonly situator?: (
    documentText: string,
    chunk: PassageChunk
  ) => Effect.Effect<string, unknown> | Promise<string> | string;
  readonly supersedes?: readonly SupersedeEdgeInput[];
}

export type LossKind = (typeof LOSS_KINDS)[number];

export type DiagnosticKind = (typeof DIAGNOSTIC_KINDS)[number];

export type FindingKind = LossKind | DiagnosticKind;

export type FindingCategory = "loss" | "diagnostic";

export type LandmarkCard = "one" | "at-least-one" | "any";

type MaybeEffect<T> = Effect.Effect<T, unknown> | Promise<T> | T;

export const DEFAULT_DECISION_FLOORS: DecisionFloors =
  DEFAULT_DECISION_FLOORS_IMPL;

export const attachCodeQuotes = attachCodeQuotesImpl;

export const chunkPassages = chunkPassagesImpl;

export const evaluateDecisionFloors = evaluateDecisionFloorsImpl;

export const formatNumberedPassages = formatNumberedPassagesImpl;

export const segmentPassages = segmentPassagesImpl;

export const LOSS_KINDS = [
  "missing",
  "coverage",
  "unread",
  "unreadable",
  "unbacked",
] as const;

export const DIAGNOSTIC_KINDS = ["contested", "orphan", "unchecked"] as const;

const LOSS_KIND_SET = new Set<string>(LOSS_KINDS);

const LINE_SPLIT_RE = /\r?\n/;

const INGEST_QUERY_EXPR = {
  clean: ["find", "?v", ["ingest_clean", "?v"]],
  findings: [
    "find",
    [
      "array/make",
      "?kind",
      "?cat",
      "?question",
      "?where",
      "?source",
      "?detail",
    ],
    ["finding", "?kind", "?cat", "?question", "?where", "?source", "?detail"],
  ],
  quiet: ["find", "?v", ["ingest_quiet", "?v"]],
};

export const findingCategoryOf = (kind: FindingKind): FindingCategory =>
  LOSS_KIND_SET.has(kind) ? "loss" : "diagnostic";

const compareStr = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
};

export const sortFindings = (
  findings: readonly IngestionFinding[]
): readonly IngestionFinding[] =>
  [...findings].sort(
    (a, b) =>
      compareStr(a.kind, b.kind) ||
      compareStr(a.question, b.question) ||
      compareStr(a.where, b.where) ||
      compareStr(a.source, b.source) ||
      compareStr(a.detail, b.detail)
  );

const buildOutputLionProgram = (
  relation: string | undefined,
  columns: readonly string[] | undefined,
  key: readonly string[] | undefined,
  rows: readonly IngestionRow[],
  findings: readonly IngestionFinding[],
  rejects: readonly IngestionReject[] = []
): readonly unknown[] => {
  const forms: unknown[] = ["begin"];
  if (relation !== undefined && columns !== undefined && columns.length > 0) {
    const relForm: unknown[] = ["relation", relation, [...columns]];
    if (key !== undefined && key.length > 0) {
      relForm.push({ key: key.length === 1 ? key[0] : [...key] });
    }
    forms.push(relForm);
    for (const row of rows) {
      forms.push(["fact", [relation, ...row.values]]);
    }
  }
  forms.push([
    "relation",
    "ingest_finding",
    ["kind", "category", "question", "where", "source", "detail"],
  ]);
  for (const finding of findings) {
    forms.push([
      "fact",
      [
        "ingest_finding",
        finding.kind,
        finding.category,
        finding.question,
        finding.where,
        finding.source,
        finding.detail,
      ],
    ]);
  }
  forms.push([
    "relation",
    "ingest_reject",
    ["source", "line", "column", "kind", "raw", "detail"],
  ]);
  for (const rej of rejects) {
    forms.push([
      "fact",
      [
        "ingest_reject",
        rej.source,
        rej.line,
        rej.column,
        rej.kind,
        rej.raw,
        rej.detail,
      ],
    ]);
  }
  return forms;
};

const buildEvaluationFacts = (input: IngestionInput): unknown[] => {
  const facts: unknown[] = [] as unknown[];
  for (const lm of input.landmarks ?? []) {
    facts.push(["fact", ["landmark", lm.name, lm.parent, lm.card]]);
  }
  for (const site of input.landmarkSites ?? []) {
    facts.push(["fact", ["landmark_site", site.name, site.path]]);
  }
  for (const check of input.checks ?? []) {
    facts.push([
      "fact",
      [
        "declared_check",
        check.name,
        check.underLandmark,
        check.card ?? "required",
        check.reason,
      ],
    ]);
  }
  for (const path of input.filesSeen ?? []) {
    facts.push(["fact", ["file_seen", path]]);
  }
  for (const read of input.filesRead ?? []) {
    facts.push(["fact", ["file_read", read.path, read.reader]]);
  }
  for (const ignored of input.filesIgnored ?? []) {
    facts.push(["fact", ["file_ignored", ignored.path, ignored.reason]]);
  }
  for (const rf of input.rawFindings ?? []) {
    facts.push([
      "fact",
      ["raw_finding", rf.kind, rf.question, rf.where, rf.source, rf.detail],
    ]);
  }
  for (const rej of input.rejects ?? []) {
    facts.push([
      "fact",
      [
        "raw_reject",
        rej.source,
        rej.line,
        rej.column,
        rej.kind,
        rej.raw,
        rej.detail,
      ],
    ]);
  }
  return facts;
};

export const evaluateIngestionFindings = (
  input: IngestionInput
): Effect.Effect<IngestionReport, unknown> =>
  Effect.gen(function* () {
    const baseForms = (ingestRulesProgram as readonly unknown[]).slice(1);
    const forms: unknown[] = [
      "begin",
      ...baseForms,
      ...buildEvaluationFacts(input),
      INGEST_QUERY_EXPR,
    ];
    const result = (yield* run(forms, stdlib)) as {
      readonly clean: readonly unknown[];
      readonly findings: readonly (readonly [
        FindingKind,
        FindingCategory,
        string,
        string,
        string,
        string,
      ])[];
      readonly quiet: readonly unknown[];
    };
    const findings = sortFindings(
      result.findings.map((__p0) => {
        const kind = __p0[0];
        const category = __p0[1];
        const question = __p0[2];
        const where = __p0[3];
        const source = __p0[4];
        const detail = __p0[5];
        return { category, detail, kind, question, source, where };
      })
    );
    const lossCount = findings.filter((f) => f.category === "loss").length;
    const rows = input.rows ?? [];
    const rejects = input.rejects ?? [];
    return {
      diagnosticCount: findings.length - lossCount,
      findings,
      lionProgram: buildOutputLionProgram(
        input.relation,
        input.columns,
        input.key,
        rows,
        findings,
        rejects
      ),
      lossCount,
      ok: result.clean.length > 0 && lossCount === 0,
      quiet: result.quiet.length > 0 && findings.length === 0,
      rejectCount: rejects.length,
      rejects,
      rows,
      ...(input.sniffedDialects === undefined
        ? {}
        : { sniffedDialects: input.sniffedDialects }),
    };
  });

const parseJsonlRecords = (
  source: IngestionSourceSpec,
  rawText: string,
  rawFindings: RawFindingInput[],
  rejects: IngestionReject[]
): readonly Record<string, unknown>[] => {
  const reader = source.reader ?? "jsonl-reader";
  const records: Record<string, unknown>[] = [] as Record<string, unknown>[];
  const lines = rawText.split(LINE_SPLIT_RE);
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (trimmed.length === 0) {
      continue;
    }
    const where = `${source.path}:${String(i + 1)}`;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isPlainRecord(parsed)) {
        records.push(parsed);
      } else {
        rawFindings.push({
          detail: `line ${String(i + 1)} is not a JSON object`,
          kind: "unreadable",
          question: "parse",
          source: reader,
          where,
        });
        rejects.push({
          column: 1,
          detail: `line ${String(i + 1)} is not a JSON object`,
          kind: "malformed_json",
          line: i + 1,
          raw: trimmed,
          source: source.path,
        });
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      rawFindings.push({
        detail: errMsg,
        kind: "unreadable",
        question: "parse",
        source: reader,
        where,
      });
      rejects.push({
        column: 1,
        detail: errMsg,
        kind: "malformed_json",
        line: i + 1,
        raw: trimmed,
        source: source.path,
      });
    }
  }
  return records;
};

const parseJsonRecords = (
  source: IngestionSourceSpec,
  rawText: string,
  rawFindings: RawFindingInput[]
): readonly Record<string, unknown>[] => {
  const reader = source.reader ?? "json-reader";
  const records: Record<string, unknown>[] = [] as Record<string, unknown>[];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    rawFindings.push({
      detail: err instanceof Error ? err.message : String(err),
      kind: "unreadable",
      question: "parse",
      source: reader,
      where: source.path,
    });
    return records;
  }
  if (Array.isArray(parsed)) {
    for (let i = 0; i < parsed.length; i += 1) {
      const entry = parsed[i];
      if (isPlainRecord(entry)) {
        records.push(entry);
      } else {
        rawFindings.push({
          detail: `element ${String(i)} is not a JSON object`,
          kind: "unreadable",
          question: "parse",
          source: reader,
          where: `${source.path}[${String(i)}]`,
        });
      }
    }
    return records;
  }
  if (isPlainRecord(parsed)) {
    records.push(parsed);
    return records;
  }
  rawFindings.push({
    detail: "JSON root must be an object or array of objects",
    kind: "unreadable",
    question: "parse",
    source: reader,
    where: source.path,
  });
  return records;
};

const parseCsvRecords = (
  source: IngestionSourceSpec,
  format: "csv" | "tsv",
  rawText: string,
  rawFindings: RawFindingInput[],
  rejects: IngestionReject[],
  sniffedDialects: Record<string, CsvSniffResult>
): readonly Record<string, unknown>[] => {
  const reader = source.reader ?? `${format}${"-reader"}`;
  const csvOpts = source.csv ?? {};
  const parsed = parseCsvTable(rawText, source.path, csvOpts);
  sniffedDialects[source.path] = parsed.sniff;
  for (const warn of parsed.warnings) {
    rawFindings.push({
      detail: warn,
      kind: "contested",
      question: "csv-dialect",
      source: reader,
      where: source.path,
    });
  }
  for (const rej of parsed.rejects) {
    rejects.push(rej);
    rawFindings.push({
      detail: rej.detail,
      kind: classifyRejectFindingKind(rej.kind),
      question: "csv-parse",
      source: reader,
      where: `${source.path}${":"}${String(rej.line)}${":"}${String(rej.column)}`,
    });
  }
  return parsed.records;
};

const parseSourceRecords = (
  source: IngestionSourceSpec,
  rawText: string,
  rawFindings: RawFindingInput[],
  rejects: IngestionReject[],
  sniffedDialects: Record<string, CsvSniffResult>
): readonly Record<string, unknown>[] => {
  const format =
    source.format ??
    (source.path.endsWith(".jsonl")
      ? "jsonl"
      : source.path.endsWith(".csv")
        ? "csv"
        : source.path.endsWith(".tsv")
          ? "tsv"
          : "json");
  return format === "jsonl"
    ? parseJsonlRecords(source, rawText, rawFindings, rejects)
    : format === "csv" || format === "tsv"
      ? parseCsvRecords(
          source,
          format,
          rawText,
          rawFindings,
          rejects,
          sniffedDialects
        )
      : parseJsonRecords(source, rawText, rawFindings);
};

const extractSingleRecord = (
  state: RowExtractionState,
  source: IngestionSourceSpec,
  rec: Record<string, unknown>,
  idx: number
): boolean => {
  const reader = source.reader ?? "manifest";
  const where = `${source.path}#${String(idx)}`;
  let missingRequired = false;
  const values: unknown[] = [] as unknown[];
  for (const col of state.manifest.columns) {
    const val = rec[col];
    if (state.requiredSet.has(col) && (val === undefined || val === null)) {
      state.rawFindings.push({
        detail: `missing required column "${col}"`,
        kind: "unbacked",
        question: "schema",
        source: reader,
        where,
      });
      missingRequired = true;
    }
    values.push(val === undefined ? null : val);
  }
  if (missingRequired) {
    state.rejects.push({
      column: 1,
      detail: "missing required column(s)",
      kind: "missing_required_column",
      line: idx + 1,
      raw: JSON.stringify(rec),
      source: source.path,
    });
    return false;
  }
  if (state.keyIndices.length > 0) {
    const kVal = JSON.stringify(state.keyIndices.map((k) => values[k]));
    const fullVal = JSON.stringify(values);
    const prev = state.seenKeys.get(kVal);
    if (prev !== undefined && prev !== fullVal) {
      state.rawFindings.push({
        detail: `duplicate key ${kVal} with conflicting column values`,
        kind: "contested",
        question: "key-uniqueness",
        source: reader,
        where,
      });
      state.rejects.push({
        column: 1,
        detail: `duplicate key ${kVal} with conflicting column values`,
        kind: "duplicate_conflicting_key",
        line: idx + 1,
        raw: JSON.stringify(rec),
        source: source.path,
      });
      return false;
    }
    state.seenKeys.set(kVal, fullVal);
  }
  state.rows.push({ source: source.path, values });
  return true;
};

const collectLandmarks = (
  manifest: IngestionManifest,
  files: Readonly<Record<string, string>>
) => {
  const landmarks: { card: LandmarkCard; name: string; parent: string }[] =
    [] as { card: LandmarkCard; name: string; parent: string }[];
  const landmarkSites: { name: string; path: string }[] = [] as {
    name: string;
    path: string;
  }[];
  for (const lm of manifest.landmarks ?? []) {
    landmarks.push({
      card: lm.card,
      name: lm.name,
      parent: lm.parent ?? "root",
    });
    for (const p of lm.paths ?? []) {
      if (files[p] !== undefined) {
        landmarkSites.push({ name: lm.name, path: p });
      }
    }
  }
  return { landmarks, landmarkSites };
};

const ingestSingleSource = (
  state: RowExtractionState,
  source: IngestionSourceSpec,
  files: Readonly<Record<string, string>>,
  filesRead: { path: string; reader: string }[]
): void => {
  const rawText = files[source.path];
  if (rawText === undefined) {
    state.rawFindings.push({
      detail: "declared source file is missing",
      kind: "missing",
      question: "source",
      source: source.reader ?? "manifest",
      where: source.path,
    });
    return;
  }
  filesRead.push({
    path: source.path,
    reader: source.reader ?? source.format ?? "json",
  });
  const records = parseSourceRecords(
    source,
    rawText,
    state.rawFindings,
    state.rejects,
    state.sniffedDialects
  );
  let validFromSource = 0;
  for (let idx = 0; idx < records.length; idx += 1) {
    const rec = records[idx];
    if (rec !== undefined && extractSingleRecord(state, source, rec, idx)) {
      validFromSource += 1;
    }
  }
  if (source.minRows !== undefined && validFromSource < source.minRows) {
    state.rawFindings.push({
      detail: `expected at least ${String(source.minRows)} valid rows, got ${String(validFromSource)}`,
      kind: "coverage",
      question: "row-coverage",
      source: source.reader ?? "manifest",
      where: source.path,
    });
  }
};

export const ingestInMemory = (
  manifest: IngestionManifest,
  files: Readonly<Record<string, string>>
): Effect.Effect<IngestionReport, unknown> => {
  const filesSeen = Object.keys(files).sort(compareStr);
  const filesRead: { path: string; reader: string }[] = [] as {
    path: string;
    reader: string;
  }[];
  const rawFindings: RawFindingInput[] = [] as RawFindingInput[];
  const rows: IngestionRow[] = [] as IngestionRow[];
  const rejects: IngestionReject[] = [] as IngestionReject[];
  const sniffedDialects: Record<string, CsvSniffResult> = {} as Record<
    string,
    CsvSniffResult
  >;
  const rawKeyIndices = (manifest.key ?? []).map((col) =>
    manifest.columns.indexOf(col)
  );
  const keyIndices = rawKeyIndices.every((k) => k >= 0) ? rawKeyIndices : [];
  const state: RowExtractionState = {
    keyIndices,
    manifest,
    rawFindings,
    rejects,
    requiredSet: new Set(manifest.requiredColumns ?? []),
    rows,
    seenKeys: new Map<string, string>(),
    sniffedDialects,
  };
  for (const source of manifest.sources) {
    ingestSingleSource(state, source, files, filesRead);
  }
  const __d0 = collectLandmarks(manifest, files);
  const landmarks = __d0.landmarks;
  const landmarkSites = __d0.landmarkSites;
  return evaluateIngestionFindings({
    ...(manifest.checks === undefined ? {} : { checks: manifest.checks }),
    columns: manifest.columns,
    ...(manifest.ignored === undefined
      ? {}
      : { filesIgnored: manifest.ignored }),
    filesRead,
    filesSeen,
    ...(manifest.key === undefined ? {} : { key: manifest.key }),
    landmarks,
    landmarkSites,
    rawFindings,
    rejects,
    relation: manifest.relation,
    rows,
    ...(Object.keys(sniffedDialects).length > 0 ? { sniffedDialects } : {}),
  });
};

const listFilesRecursive = async (
  rootDir: string,
  currentDir: string,
  out: Record<string, string>
): Promise<void> => {
  const entries = await readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = joinPath(currentDir, entry.name);
    if (entry.isDirectory()) {
      await listFilesRecursive(rootDir, fullPath, out);
    } else if (entry.isFile()) {
      const relPath = relative(rootDir, fullPath).replaceAll("\\", "/");
      out[relPath] = await readFile(fullPath, "utf8");
    }
  }
};

export const ingestFromDirectory = (
  manifest: IngestionManifest,
  rootDir: string,
  excludeRelativePaths: readonly string[] = []
): Effect.Effect<IngestionReport, unknown> =>
  Effect.gen(function* () {
    const files: Record<string, string> = {} as Record<string, string>;
    yield* Effect.tryPromise(() => listFilesRecursive(rootDir, rootDir, files));
    for (const excluded of excludeRelativePaths) {
      Reflect.deleteProperty(files, excluded.replaceAll("\\", "/"));
    }
    return yield* ingestInMemory(manifest, files);
  });

const toEffect = <T>(value: MaybeEffect<T>): Effect.Effect<T, unknown> => {
  if (Effect.isEffect(value)) {
    return value;
  }
  return value instanceof Promise
    ? Effect.tryPromise(() => value)
    : Effect.succeed(value);
};

export const situateChunk = (
  documentText: string,
  chunk: PassageChunk,
  situator?: ExtractFactsOptions["situator"]
): Effect.Effect<PassageChunk, unknown> =>
  situator === undefined
    ? Effect.succeed(chunk)
    : Effect.map(toEffect(situator(documentText, chunk)), (situation) => ({
        ...chunk,
        situation: situation.trim(),
      }));

const evaluateOrRepairCandidate = (
  candidate: ExtractedCandidate,
  quotes: readonly AttachedQuote[],
  evidenceContext: string,
  options: ExtractFactsOptions
): Effect.Effect<
  {
    readonly candidate: ExtractedCandidate;
    readonly evaluation: DecisionFloorEvaluation;
    readonly scores?: DecisionScores;
  },
  unknown
> =>
  Effect.gen(function* () {
    if (options.evaluator === undefined) {
      return {
        candidate,
        evaluation: { failedAxes: [], passed: true, repairable: false },
      };
    }
    let current = candidate;
    let scores = yield* toEffect(
      options.evaluator(current, quotes, evidenceContext)
    );
    let evaluation = evaluateDecisionFloors(scores, options.floors);
    if (
      !evaluation.passed &&
      evaluation.repairable &&
      options.repairer !== undefined
    ) {
      current = yield* toEffect(
        options.repairer(current, evaluation.failedAxes, quotes)
      );
      scores = yield* toEffect(
        options.evaluator(current, quotes, evidenceContext)
      );
      evaluation = evaluateDecisionFloors(scores, options.floors);
    }
    return { candidate: current, evaluation, scores };
  });

const processExtractedCandidate = (
  cand: ExtractedCandidate,
  chunk: PassageChunk,
  input: ProseDocumentInput,
  passageHashes: ReadonlyMap<number, string>,
  keepDocumentText: boolean,
  options: ExtractFactsOptions
): Effect.Effect<
  { readonly fact?: CitedFactRecord; readonly rejected?: RejectedCandidate },
  unknown
> =>
  Effect.gen(function* () {
    const quotes = attachCodeQuotes(
      cand,
      chunk,
      input.documentId,
      input.uri,
      passageHashes,
      keepDocumentText
    );
    if (quotes === undefined) {
      return {
        rejected: { candidate: cand, reason: "invalid_passage_citation" },
      };
    }
    const firstStart = quotes[0]?.startOffset ?? 0;
    const judged = yield* evaluateOrRepairCandidate(
      cand,
      quotes,
      input.text.slice(Math.max(0, firstStart - 1200), firstStart),
      options
    );
    if (!judged.evaluation.passed) {
      return {
        rejected: {
          candidate: judged.candidate,
          failedAxes: judged.evaluation.failedAxes,
          reason: "decision_floors",
        },
      };
    }
    const normKey = JSON.stringify([
      judged.candidate.entity ?? "",
      judged.candidate.slot ?? "",
      judged.candidate.claim.trim(),
    ]);
    const factId = `fact_${(yield* sha256Hex(normKey)).slice(0, 16)}`;
    return {
      fact: buildStagedFactRecord(
        judged.candidate,
        factId,
        input.documentId,
        quotes,
        judged.scores
      ),
    };
  });

export const extractFacts = (
  input: ProseDocumentInput,
  options: ExtractFactsOptions
): Effect.Effect<ExtractFactsResult, unknown> =>
  Effect.gen(function* () {
    const keepDocumentText = options.keepDocumentText !== false;
    const passages = segmentPassages(
      input.text,
      options.maxPassageChars ?? 1200,
      options.sentencePassages === true
    );
    const contentHash = yield* sha256Hex(input.text);
    const passageHashes = new Map<number, string>();
    for (const p of passages) {
      passageHashes.set(p.index, yield* sha256Hex(p.text));
    }
    const rawChunks = chunkPassages(
      passages,
      options.chunkSize ?? 4000,
      options.chunkOverlap ?? 400
    );
    const chunks: PassageChunk[] = [] as PassageChunk[];
    const stagedFacts: CitedFactRecord[] = [] as CitedFactRecord[];
    const rejected: RejectedCandidate[] = [] as RejectedCandidate[];
    for (const rawChunk of rawChunks) {
      const chunk = yield* situateChunk(input.text, rawChunk, options.situator);
      chunks.push(chunk);
      const candidates = yield* toEffect(
        options.extractor(
          chunk,
          formatNumberedPassages(chunk, input.sourceDatetime)
        )
      );
      for (const cand of candidates) {
        const outcome = yield* processExtractedCandidate(
          cand,
          chunk,
          input,
          passageHashes,
          keepDocumentText,
          options
        );
        if (outcome.rejected !== undefined) {
          rejected.push(outcome.rejected);
        } else if (outcome.fact !== undefined) {
          stagedFacts.push(outcome.fact);
        }
      }
    }
    const docRecord = buildDocumentRecord(
      input,
      contentHash,
      passages,
      passageHashes,
      keepDocumentText
    );
    if (options.journal === undefined) {
      return {
        chunks,
        committed: false,
        document: docRecord,
        facts: stagedFacts,
        rejected,
      };
    }
    const commitProgram = buildAtomicIngestCommitProgram(
      options.journal.database,
      docRecord,
      chunks,
      stagedFacts,
      options.supersedes
    );
    const res = yield* options.journal.commit(commitProgram);
    return {
      chunks,
      committed: true,
      document: docRecord,
      facts: stagedFacts.map((f) => ({ ...f, status: "current" as const })),
      rejected,
      revision: res.revision,
    };
  });

export const fetchText = (
  doc: Pick<IngestDocumentRecord, "contentHash" | "uri">,
  quotes: readonly AttachedQuote[],
  loader: (uri: string) => MaybeEffect<string | null | undefined>
): Effect.Effect<HydrateTextResult, unknown> =>
  Effect.gen(function* () {
    const raw = yield* toEffect(loader(doc.uri));
    if (
      typeof raw !== "string" ||
      (yield* sha256Hex(raw)) !== doc.contentHash
    ) {
      return {
        docHashValid: false,
        quotes: makeMismatchHydratedQuotes(quotes),
      };
    }
    const hydrated: HydratedQuoteResult[] = [] as HydratedQuoteResult[];
    for (const q of quotes) {
      const cut = raw.slice(q.startOffset, q.endOffset);
      const ok = (yield* sha256Hex(cut)) === q.textHash;
      hydrated.push(makeHydratedQuote(q, ok ? cut : null));
    }
    return { docHashValid: true, quotes: hydrated };
  });

export const withdrawDocument = (
  journal: JournaledDatabase,
  documentId: string,
  _reason = "withdrawn"
): Effect.Effect<WithdrawDocumentResult, unknown> =>
  Effect.gen(function* () {
    const plan = buildWithdrawDocumentCommitProgram(
      journal.database,
      documentId
    );
    const res = yield* journal.commit(plan.forms);
    return {
      replacedFacts: plan.replacedFacts,
      restoredFacts: plan.restoredFacts,
      revision: res.revision,
      transferredOwners: plan.transferredOwners,
    };
  });

export const retractUndo = (
  journal: JournaledDatabase,
  factId: string,
  reason = "retracted"
): Effect.Effect<RetractUndoResult, unknown> =>
  Effect.gen(function* () {
    const rec = collectReconciledFactUpdates(
      journal.database,
      undefined,
      factId
    );
    const res = yield* journal.commit([
      "begin",
      ["fact", ["fact_retracted", factId, reason]],
      ...rec.forms,
    ]);
    return { restoredFacts: rec.restoredFacts, revision: res.revision };
  });

/** Declaratively ingests an asyncapi, openapi, avro, or json-schema contract specification into Lion Datalog relations and executable schemas. */
export const ingestContractSpec = (
  doc: unknown,
  sourceUri = "inline://contract.json"
): ContractIngestReport => {
  return ingestContractSpecDocumentImpl(doc, sourceUri);
};

/** Reads and ingests a local JSON or YAML asyncapi, openapi, avro, or json-schema contract file with safe root-contained local $ref resolution. */
export const ingestContractSpecFromFile = (
  filePath: string,
  rootDir?: string
): ContractIngestReport => {
  return ingestContractSpecFileImpl(filePath, rootDir);
};

/** Sniffs CSV/TSV dialect, header presence, column schema, MatchAndReplace mismatches, and confidence warnings. */
export const sniffCsv = (
  rawText: string,
  options: CsvDialectOptions = {}
): CsvSniffResult => sniffCsvDialect(rawText, options);

/** Declaratively sniffs and ingests a standalone CSV/TSV text into a Lion relation alongside non-aborting queryable ingest_reject and ingest_finding facts. */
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
  const csvOpts = options.csv ?? {};
  const sniffed = sniffCsvDialect(rawText, csvOpts);
  const cols = sniffed.columns.map((c) => c.name);
  const format = sourcePath.endsWith(".tsv") ? "tsv" : "csv";
  const manifest = {
    columns: cols,
    ...(options.key === undefined ? {} : { key: options.key }),
    relation: options.relation ?? "csv_row",
    ...(options.requiredColumns === undefined
      ? {}
      : { requiredColumns: options.requiredColumns }),
    sources: [{ csv: csvOpts, format, path: sourcePath }],
  } as IngestionManifest;
  const files = {} as Record<string, string>;
  files[sourcePath] = rawText;
  return ingestInMemory(manifest, files);
};
