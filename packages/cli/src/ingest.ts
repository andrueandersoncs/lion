import { readdir, readFile } from "node:fs/promises";
import { join as joinPath, relative } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";

import ingestRulesProgram from "./ingest-rules.json" with { type: "json" };

export const LOSS_KINDS = [
  "missing",
  "coverage",
  "unread",
  "unreadable",
  "unbacked",
] as const;

export const DIAGNOSTIC_KINDS = ["contested", "orphan", "unchecked"] as const;

export type LossKind = (typeof LOSS_KINDS)[number];
export type DiagnosticKind = (typeof DIAGNOSTIC_KINDS)[number];
export type FindingKind = LossKind | DiagnosticKind;
export type FindingCategory = "loss" | "diagnostic";
export type LandmarkCard = "one" | "at-least-one" | "any";

const LOSS_KIND_SET = new Set<string>(LOSS_KINDS);
const LINE_SPLIT_RE = /\r?\n/;

export const findingCategoryOf = (kind: FindingKind): FindingCategory =>
  LOSS_KIND_SET.has(kind) ? "loss" : "diagnostic";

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

export interface IngestionSourceSpec {
  readonly format?: "json" | "jsonl";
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
  readonly relation?: string;
  readonly rows?: readonly IngestionRow[];
}

export interface IngestionReport {
  readonly diagnosticCount: number;
  readonly findings: readonly IngestionFinding[];
  readonly lionProgram: readonly unknown[];
  readonly lossCount: number;
  readonly ok: boolean;
  readonly quiet: boolean;
  readonly rows: readonly IngestionRow[];
}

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
  findings: readonly IngestionFinding[]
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
  return forms;
};

const buildEvaluationFacts = (input: IngestionInput): unknown[] => {
  const facts: unknown[] = [];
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
  return facts;
};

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
      result.findings.map(
        ([kind, category, question, where, source, detail]) => ({
          category,
          detail,
          kind,
          question,
          source,
          where,
        })
      )
    );

    const lossCount = findings.filter((f) => f.category === "loss").length;
    const rows = input.rows ?? [];

    return {
      diagnosticCount: findings.length - lossCount,
      findings,
      lionProgram: buildOutputLionProgram(
        input.relation,
        input.columns,
        input.key,
        rows,
        findings
      ),
      lossCount,
      ok: result.clean.length > 0 && lossCount === 0,
      quiet: result.quiet.length > 0 && findings.length === 0,
      rows,
    };
  });

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJsonlRecords = (
  source: IngestionSourceSpec,
  rawText: string,
  rawFindings: RawFindingInput[]
): readonly Record<string, unknown>[] => {
  const reader = source.reader ?? "jsonl-reader";
  const records: Record<string, unknown>[] = [];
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
      }
    } catch (err) {
      rawFindings.push({
        detail: err instanceof Error ? err.message : String(err),
        kind: "unreadable",
        question: "parse",
        source: reader,
        where,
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
  const records: Record<string, unknown>[] = [];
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

const parseSourceRecords = (
  source: IngestionSourceSpec,
  rawText: string,
  rawFindings: RawFindingInput[]
): readonly Record<string, unknown>[] => {
  const format =
    source.format ?? (source.path.endsWith(".jsonl") ? "jsonl" : "json");
  return format === "jsonl"
    ? parseJsonlRecords(source, rawText, rawFindings)
    : parseJsonRecords(source, rawText, rawFindings);
};

interface RowExtractionState {
  readonly keyIndices: readonly number[];
  readonly manifest: IngestionManifest;
  readonly rawFindings: RawFindingInput[];
  readonly requiredSet: ReadonlySet<string>;
  readonly rows: IngestionRow[];
  readonly seenKeys: Map<string, string>;
}

const extractSingleRecord = (
  state: RowExtractionState,
  source: IngestionSourceSpec,
  rec: Record<string, unknown>,
  idx: number
): boolean => {
  const reader = source.reader ?? "manifest";
  const where = `${source.path}#${String(idx)}`;
  let missingRequired = false;
  const values: unknown[] = [];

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
  const landmarks: { card: LandmarkCard; name: string; parent: string }[] = [];
  const landmarkSites: { name: string; path: string }[] = [];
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
  const records = parseSourceRecords(source, rawText, state.rawFindings);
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
  const filesRead: { path: string; reader: string }[] = [];
  const rawFindings: RawFindingInput[] = [];
  const rows: IngestionRow[] = [];
  const rawKeyIndices = (manifest.key ?? []).map((col) =>
    manifest.columns.indexOf(col)
  );
  const keyIndices = rawKeyIndices.every((k) => k >= 0) ? rawKeyIndices : [];
  const state: RowExtractionState = {
    keyIndices,
    manifest,
    rawFindings,
    requiredSet: new Set(manifest.requiredColumns ?? []),
    rows,
    seenKeys: new Map<string, string>(),
  };

  for (const source of manifest.sources) {
    ingestSingleSource(state, source, files, filesRead);
  }

  const { landmarks, landmarkSites } = collectLandmarks(manifest, files);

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
    relation: manifest.relation,
    rows,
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
    const files: Record<string, string> = {};
    yield* Effect.tryPromise(() => listFilesRecursive(rootDir, rootDir, files));
    for (const excluded of excludeRelativePaths) {
      delete files[excluded.replaceAll("\\", "/")];
    }
    return yield* ingestInMemory(manifest, files);
  });
