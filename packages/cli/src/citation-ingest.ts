/**
 * Pure code-attached prose citation segmentation, non-splitting chunking with read-only overlap, conjunctive DecisionFloors evaluation, Lion Datalog citation schema generation, and facts_since_written delta/invalidation analysis.
 */

import type { LogicDatabase } from "@lionlang/core/logic/database";
import {
  clampOverlapChars,
  factStands,
  needsFactRefresh,
  passesDecisionFloors,
} from "./citation-ingest-kernel.ts";

export interface Passage {
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly endOffset: number;
  readonly index: number;
  readonly saidAt?: string;
  readonly speaker?: string;
  readonly startOffset: number;
  readonly text: string;
}

export interface PassageChunk {
  readonly chunkIndex: number;
  readonly overlapIndices: readonly number[];
  readonly ownedIndices: readonly number[];
  readonly passages: readonly Passage[];
  readonly situation?: string;
  readonly text: string;
}

export interface DecisionFloors {
  readonly atomic: number;
  readonly attribution: number;
  readonly distinct: number;
  readonly grounded: number;
  readonly repairGrounded?: boolean;
  readonly selfContained: number;
  readonly useful: number;
}

export interface DecisionScores {
  readonly atomic: number;
  readonly attribution: number;
  readonly distinct: number;
  readonly grounded: number;
  readonly selfContained: number;
  readonly useful: number;
}

export interface DecisionFloorEvaluation {
  readonly failedAxes: readonly string[];
  readonly passed: boolean;
  readonly repairable: boolean;
}

export interface ExtractedCandidate {
  readonly claim: string;
  readonly entity?: string;
  readonly passageIndices: readonly number[];
  readonly slot?: string;
  readonly traits?: readonly string[];
  readonly value?: unknown;
}

export interface AttachedQuote {
  readonly documentId: string;
  readonly endOffset: number;
  readonly passageIndex: number;
  readonly saidAt?: string;
  readonly speaker?: string;
  readonly startOffset: number;
  readonly text: string | null;
  readonly textHash: string;
  readonly uri: string;
}

export interface CitedFactRecord {
  readonly claim: string;
  readonly documentId: string;
  readonly entity?: string;
  readonly factId: string;
  readonly quotes: readonly AttachedQuote[];
  readonly scores?: DecisionScores;
  readonly slot?: string;
  readonly status:
    | "current"
    | "pending"
    | "replaced"
    | "retracted"
    | "superseded";
  readonly supersededBy?: string;
  readonly traits: readonly string[];
  readonly value?: unknown;
  readonly witnesses: readonly string[];
}

export interface IngestDocumentRecord {
  readonly contentHash: string;
  readonly documentId: string;
  readonly keepDocumentText: boolean;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly passages: readonly {
    readonly endOffset: number;
    readonly index: number;
    readonly saidAt?: string;
    readonly speaker?: string;
    readonly startOffset: number;
    readonly textHash: string;
  }[];
  readonly sourceDatetime?: string;
  readonly text: string | null;
  readonly uri: string;
}

export interface HydratedQuoteResult {
  readonly documentId: string;
  readonly endOffset: number;
  readonly hashMismatch: boolean;
  readonly passageIndex: number;
  readonly startOffset: number;
  readonly text: string | null;
  readonly textHash: string;
  readonly uri: string;
}

export interface FactsSinceWrittenEntry {
  readonly claim: string;
  readonly factId: string;
  readonly status: string;
  readonly tx: number;
}

export interface InvalidatedCitationEntry {
  readonly factId: string;
  readonly reason: string;
  readonly status: string;
  readonly supersededBy?: string;
}

export interface FactsSinceWrittenResult {
  readonly currentRevision: number;
  readonly facts_since_written: readonly FactsSinceWrittenEntry[];
  readonly invalidated_facts: readonly InvalidatedCitationEntry[];
  readonly needs_refresh: boolean;
  readonly sinceRevision: number;
}

export interface FactsSinceWrittenOptions {
  readonly cooldownElapsedMs?: number;
  readonly cooldownMs?: number;
  readonly isManual?: boolean;
}

export interface SupersedeEdgeInput {
  readonly kind?: "corrects" | "ends" | "supersedes";
  readonly newerFactId: string;
  readonly olderFactId: string;
}

export interface ReconciledFactUpdates {
  readonly forms: readonly unknown[];
  readonly replacedFacts: readonly string[];
  readonly restoredFacts: readonly string[];
  readonly transferredOwners: Readonly<Record<string, string>>;
}

export interface ParsedFactsSinceWrittenArgs {
  readonly branch?: string;
  readonly citedFactIds: readonly string[];
  readonly cooldownElapsedMs?: number;
  readonly cooldownMs?: number;
  readonly isManual?: boolean;
  readonly sinceRevision: number;
}

export interface ProseDocumentInput {
  readonly documentId: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly sourceDatetime?: string;
  readonly text: string;
  readonly uri: string;
}

export interface RejectedCandidate {
  readonly candidate: ExtractedCandidate;
  readonly failedAxes?: readonly string[];
  readonly reason: "decision_floors" | "invalid_passage_citation";
}

export interface ExtractFactsResult {
  readonly chunks: readonly PassageChunk[];
  readonly committed: boolean;
  readonly document: IngestDocumentRecord;
  readonly facts: readonly CitedFactRecord[];
  readonly rejected: readonly RejectedCandidate[];
  readonly revision?: number;
}

export interface HydrateTextResult {
  readonly docHashValid: boolean;
  readonly quotes: readonly HydratedQuoteResult[];
}

export interface WithdrawDocumentResult {
  readonly replacedFacts: readonly string[];
  readonly restoredFacts: readonly string[];
  readonly revision: number;
  readonly transferredOwners: Readonly<Record<string, string>>;
}

export interface RetractUndoResult {
  readonly restoredFacts: readonly string[];
  readonly revision: number;
}

export const DEFAULT_DECISION_FLOORS: DecisionFloors = {
  atomic: 0.7,
  attribution: 0.8,
  distinct: 0.5,
  grounded: 0.8,
  repairGrounded: true,
  selfContained: 0.7,
  useful: 0.6,
};

const SPEAKER_TIME_RE: RegExp =
  /^([A-Z][A-Za-z0-9 ._-]{0,40})\s*(?:\[([^\]]{1,24})\])?:\s+/;

const PARAGRAPH_BREAK_RE: RegExp = /\r?\n\s*\r?\n+/g;

const SENTENCE_BREAK_RE: RegExp = /[.!?]\s+/g;

const PERCENT_RE: RegExp = /^(\d+(?:\.\d+)?)%$/;

export const FACTS_SINCE_WRITTEN_TOOL = {
  description:
    "Report cited facts added since a revision (facts_since_written), detect invalidated/retracted/superseded citations, and compute whether cooldown-bypassing refresh is required.",
  inputSchema: {
    additionalProperties: false,
    properties: {
      branch: { type: "string" },
      citedFactIds: {
        description:
          "Fact IDs cited by the artifact/article to check for retraction, withdrawal, or supersession.",
        items: { type: "string" },
        type: "array",
      },
      cooldownElapsedMs: {
        description:
          "Milliseconds elapsed since the artifact was last written (default 0).",
        type: "number",
      },
      cooldownMs: {
        description:
          "Cooldown window before non-invalidating new facts trigger refresh (default 14400000).",
        type: "number",
      },
      isManual: {
        description:
          "When true, manual artifacts never auto-refresh (default false).",
        type: "boolean",
      },
      sinceRevision: {
        description:
          "Transaction/revision watermark at which the artifact was written.",
        type: "integer",
      },
    },
    required: ["sinceRevision"],
    type: "object",
  },
  name: "lion_facts_since_written",
  outputSchema: {
    properties: {
      addedFacts: { type: "array" },
      invalidatedFactIds: { type: "array" },
      needsRefresh: { type: "boolean" },
      sinceRevision: { type: "integer" },
    },
    required: ["needsRefresh", "sinceRevision"],
    type: "object",
  },
};

/** Converts numeric character overlap or percentage string (e.g. "15%") into clamped overlap characters strictly less than chunkSize. */
export const resolveOverlapChars = (
  overlap: number | string | undefined,
  chunkSize: number
): number => {
  if (overlap === undefined) {
    return clampOverlapChars(400, chunkSize);
  }
  if (typeof overlap === "number" && Number.isFinite(overlap)) {
    return clampOverlapChars(Math.floor(overlap), chunkSize);
  }
  const m = PERCENT_RE.exec((overlap as string).trim());
  if (m !== null) {
    const pct = Number.parseFloat(m[1] ?? "0");
    const chars = Math.floor((chunkSize * pct) / 100);
    return clampOverlapChars(chars, chunkSize);
  }
  return clampOverlapChars(0, chunkSize);
};

const pushTrimmedSegment = (
  rawText: string,
  segStart: number,
  segEnd: number,
  out: Passage[]
): void => {
  const slice = rawText.slice(segStart, segEnd);
  const trimmed = slice.trim();
  if (trimmed.length === 0) {
    return;
  }
  const leadWs = slice.indexOf(trimmed);
  const startOffset = segStart + leadWs;
  const endOffset = startOffset + trimmed.length;
  const speakerMatch = SPEAKER_TIME_RE.exec(trimmed);
  const speaker =
    speakerMatch === null ? undefined : (speakerMatch[1] ?? "").trim();
  const saidAt = speakerMatch === null ? undefined : speakerMatch[2];
  out.push({
    endOffset,
    index: out.length + 1,
    ...(saidAt === undefined ? {} : { saidAt }),
    ...(speaker === undefined ? {} : { speaker }),
    startOffset,
    text: trimmed,
  });
};

const splitSpanIntoSentences = (
  rawText: string,
  spanStart: number,
  spanEnd: number,
  out: Passage[]
): void => {
  const sub = rawText.slice(spanStart, spanEnd);
  const re = new RegExp(SENTENCE_BREAK_RE.source, "g");
  let cursor = 0;
  let m = re.exec(sub);
  while (m !== null) {
    const cut = m.index + 1;
    pushTrimmedSegment(rawText, spanStart + cursor, spanStart + cut, out);
    cursor = m.index + m[0].length;
    m = re.exec(sub);
  }
  if (cursor < sub.length) {
    pushTrimmedSegment(rawText, spanStart + cursor, spanEnd, out);
  }
};

/** Splits prose into 1-based numbered passages preserving exact UTF-16 offsets into rawText (`rawText.slice(p.startOffset, p.endOffset) === p.text`). Paragraphs longer than maxPassageChars (or all paragraphs when sentencePassages is true) split at sentence boundaries. */
export const segmentPassages = (
  rawText: string,
  maxPassageChars = 1200,
  sentencePassages = false
): readonly Passage[] => {
  const out = [] as Passage[];
  const limit = Math.max(1, Math.floor(maxPassageChars));
  const re = new RegExp(PARAGRAPH_BREAK_RE.source, "g");
  const spans = [] as { readonly end: number; readonly start: number }[];
  let cursor = 0;
  let m = re.exec(rawText);
  while (m !== null) {
    spans.push({ end: m.index, start: cursor });
    cursor = m.index + m[0].length;
    m = re.exec(rawText);
  }
  spans.push({ end: rawText.length, start: cursor });
  for (const span of spans) {
    const len = span.end - span.start;
    if (sentencePassages || len > limit) {
      splitSpanIntoSentences(rawText, span.start, span.end, out);
    } else {
      pushTrimmedSegment(rawText, span.start, span.end, out);
    }
  }
  return out;
};

/** Groups passages into chunks without splitting any passage. Every passage belongs to `ownedIndices` of exactly one chunk; overlap passages appear in `overlapIndices` as read-only context only. */
export const chunkPassages = (
  passages: readonly Passage[],
  chunkSize = 4000,
  chunkOverlap: number | string = 400
): readonly PassageChunk[] => {
  if (passages.length === 0) {
    return [];
  }
  const maxChars = Math.max(1, Math.floor(chunkSize));
  const overlapChars = resolveOverlapChars(chunkOverlap, maxChars);
  const chunks = [] as PassageChunk[];
  let pos = 0;
  while (pos < passages.length) {
    const owned = [] as Passage[];
    let ownedChars = 0;
    while (pos < passages.length) {
      const p = passages[pos] as Passage;
      const addLen = p.text.length + (owned.length === 0 ? 0 : 2);
      if (owned.length > 0 && ownedChars + addLen > maxChars) {
        break;
      }
      owned.push(p);
      ownedChars += addLen;
      pos += 1;
    }
    const overlapPassages = [] as Passage[];
    if (chunks.length > 0 && overlapChars > 0) {
      const prevChunk = chunks[chunks.length - 1] as PassageChunk;
      const prevOwned = prevChunk.passages.filter((pp) =>
        prevChunk.ownedIndices.includes(pp.index)
      );
      let ovChars = 0;
      let i = prevOwned.length - 1;
      while (i >= 0) {
        const cand = prevOwned[i] as Passage;
        const nextOv = ovChars + cand.text.length;
        if (overlapPassages.length > 0 && nextOv > overlapChars) {
          break;
        }
        overlapPassages.unshift(cand);
        ovChars = nextOv;
        i -= 1;
      }
    }
    const allPassages = [...overlapPassages, ...owned];
    chunks.push({
      chunkIndex: chunks.length,
      overlapIndices: overlapPassages.map((p) => p.index),
      ownedIndices: owned.map((p) => p.index),
      passages: allPassages,
      text: allPassages.map((p) => p.text).join("\n\n"),
    });
  }
  return chunks;
};

/** Formats a chunk into a numbered-passage prompt enforcing code-attached provenance (`Cite passages by number. Do not copy quote text.`). */
export const formatNumberedPassages = (
  chunk: PassageChunk,
  sourceDatetime?: string
): string => {
  const lines = ["Cite passages by number. Do not copy quote text."];
  if (sourceDatetime !== undefined) {
    lines.push(`Source date: ${sourceDatetime}`);
  }
  if (chunk.situation !== undefined) {
    lines.push(`Situation: ${chunk.situation}`);
  }
  const ownedSet = new Set(chunk.ownedIndices);
  for (const p of chunk.passages) {
    const tag = ownedSet.has(p.index) ? `[${p.index}]` : `[${p.index} context]`;
    lines.push(`${tag} ${p.text}`);
  }
  return lines.join("\n");
};

/** Evaluates a candidate fact against non-averaged conjunctive DecisionFloors using the verified kernel. */
export const evaluateDecisionFloors = (
  scores: DecisionScores,
  overrides?: Partial<DecisionFloors>
): DecisionFloorEvaluation => {
  const f = { ...DEFAULT_DECISION_FLOORS, ...(overrides ?? {}) };
  const passed = passesDecisionFloors(
    scores.grounded,
    scores.attribution,
    scores.selfContained,
    scores.atomic,
    scores.useful,
    scores.distinct,
    f.grounded,
    f.attribution,
    f.selfContained,
    f.atomic,
    f.useful,
    f.distinct
  );
  const failedAxes = [] as string[];
  if (scores.grounded < f.grounded) {
    failedAxes.push("grounded");
  }
  if (scores.attribution < f.attribution) {
    failedAxes.push("attribution");
  }
  if (scores.selfContained < f.selfContained) {
    failedAxes.push("selfContained");
  }
  if (scores.atomic < f.atomic) {
    failedAxes.push("atomic");
  }
  if (scores.useful < f.useful) {
    failedAxes.push("useful");
  }
  if (scores.distinct < f.distinct) {
    failedAxes.push("distinct");
  }
  const allowGroundedRepair = f.repairGrounded !== false;
  const repairable =
    failedAxes.length > 0 &&
    failedAxes.every(
      (ax) =>
        ax === "selfContained" ||
        ax === "atomic" ||
        ax === "attribution" ||
        (allowGroundedRepair && ax === "grounded")
    );
  return { failedAxes, passed, repairable };
};

/** Deterministically resolves cited passage indices against `chunk.ownedIndices`, rejecting empty, out-of-range, or overlap-only references so models never write quote text. */
export const attachCodeQuotes = (
  candidate: ExtractedCandidate,
  chunk: PassageChunk,
  documentId: string,
  uri: string,
  passageHashes: ReadonlyMap<number, string>,
  keepDocumentText: boolean
): readonly AttachedQuote[] | undefined => {
  if (candidate.passageIndices.length === 0) {
    return undefined;
  }
  const ownedSet = new Set(chunk.ownedIndices);
  const passageByIndex = new Map<number, Passage>();
  for (const p of chunk.passages) {
    passageByIndex.set(p.index, p);
  }
  const unique = [] as number[];
  const seen = new Set<number>();
  for (const idx of candidate.passageIndices) {
    if (!ownedSet.has(idx)) {
      return undefined;
    }
    if (!seen.has(idx)) {
      seen.add(idx);
      unique.push(idx);
    }
  }
  unique.sort((a, b) => a - b);
  const quotes = [] as AttachedQuote[];
  for (const idx of unique) {
    const p = passageByIndex.get(idx);
    const hash = passageHashes.get(idx);
    if (p === undefined || hash === undefined) {
      return undefined;
    }
    quotes.push({
      documentId,
      endOffset: p.endOffset,
      passageIndex: p.index,
      ...(p.saidAt === undefined ? {} : { saidAt: p.saidAt }),
      ...(p.speaker === undefined ? {} : { speaker: p.speaker }),
      startOffset: p.startOffset,
      text: keepDocumentText ? p.text : null,
      textHash: hash,
      uri,
    });
  }
  return quotes;
};

/** Returns the declarative Lion Datalog schema and multi-witness / supersession governance rules for prose citation ingest. */
export const buildCitationSchemaProgram = (): readonly unknown[] => {
  return [
    "begin",
    [
      "relation",
      "cited_document",
      ["doc_id", "uri", "content_hash", "source_datetime", "keep_text", "text"],
      { key: ["doc_id"] },
    ],
    [
      "relation",
      "cited_chunk",
      ["doc_id", "chunk_index", "owned_json", "situation", "text"],
      { key: ["doc_id", "chunk_index"] },
    ],
    [
      "relation",
      "cited_fact",
      ["fact_id", "claim", "entity", "slot", "value", "owner_doc_id", "status"],
      { key: ["fact_id"] },
    ],
    [
      "relation",
      "fact_witness",
      ["fact_id", "doc_id", "order_index"],
      { key: ["fact_id", "doc_id"] },
    ],
    [
      "relation",
      "fact_quote",
      [
        "fact_id",
        "doc_id",
        "passage_index",
        "start_offset",
        "end_offset",
        "text_hash",
        "speaker",
        "said_at",
        "text",
      ],
      { key: ["fact_id", "doc_id", "passage_index"] },
    ],
    [
      "relation",
      "fact_trait",
      ["fact_id", "trait"],
      { key: ["fact_id", "trait"] },
    ],
    [
      "relation",
      "fact_supersedes",
      ["newer_id", "older_id", "kind"],
      { key: ["newer_id", "older_id"] },
    ],
    ["relation", "fact_retracted", ["fact_id", "reason"], { key: ["fact_id"] }],
    ["relation", "fact_has_witness", ["fact_id"]],
    ["relation", "fact_live_witness", ["fact_id"]],
    ["relation", "fact_superseded_by_live", ["older_id"]],
    [
      "relation",
      "standing_fact",
      ["fact_id", "claim", "entity", "slot", "value"],
    ],
    ["rule", ["fact_has_witness", "?f"], ["fact_witness", "?f", "?_d", "?_o"]],
    [
      "rule",
      ["fact_live_witness", "?f"],
      ["fact_has_witness", "?f"],
      ["not", ["fact_retracted", "?f", "?_r"]],
    ],
    [
      "rule",
      ["fact_superseded_by_live", "?old"],
      ["fact_supersedes", "?new", "?old", "?_k"],
      ["fact_live_witness", "?new"],
    ],
    [
      "rule",
      ["standing_fact", "?f", "?c", "?e", "?s", "?v"],
      ["cited_fact", "?f", "?c", "?e", "?s", "?v", "?_d", "current"],
      ["fact_live_witness", "?f"],
      ["not", ["fact_superseded_by_live", "?f"]],
    ],
  ];
};

/** Computes `facts_since_written`, `invalidated_facts`, and cooldown-bypassing `needs_refresh` over a Lion `LogicDatabase`. */
export const computeFactsSinceWritten = (
  database: LogicDatabase,
  sinceRevision: number,
  citedFactIds: readonly string[] = [],
  options: FactsSinceWrittenOptions = {}
): FactsSinceWrittenResult => {
  const factsById = new Map<
    string,
    { readonly claim: string; readonly status: string }
  >();
  const factTable = database.facts.get("cited_fact");
  if (factTable !== undefined) {
    for (const row of factTable.values()) {
      const fid = row[0];
      const claim = row[1];
      const status = row[6];
      if (typeof fid === "string" && typeof claim === "string") {
        factsById.set(fid, { claim, status: String(status ?? "current") });
      }
    }
  }
  const witnessCounts = new Map<string, number>();
  const witnessTable = database.facts.get("fact_witness");
  if (witnessTable !== undefined) {
    for (const row of witnessTable.values()) {
      const fid = row[0];
      if (typeof fid === "string") {
        witnessCounts.set(fid, (witnessCounts.get(fid) ?? 0) + 1);
      }
    }
  }
  const retractedReasons = new Map<string, string>();
  const retractedTable = database.facts.get("fact_retracted");
  if (retractedTable !== undefined) {
    for (const row of retractedTable.values()) {
      const fid = row[0];
      if (typeof fid === "string") {
        retractedReasons.set(fid, String(row[1] ?? "retracted"));
      }
    }
  }
  const liveSuperseders = new Map<string, string>();
  const supTable = database.facts.get("fact_supersedes");
  if (supTable !== undefined) {
    for (const row of supTable.values()) {
      const newerId = row[0];
      const olderId = row[1];
      if (typeof newerId === "string" && typeof olderId === "string") {
        const newerStands = factStands(
          witnessCounts.get(newerId) ?? 0,
          retractedReasons.has(newerId)
        );
        if (newerStands) {
          liveSuperseders.set(olderId, newerId);
        }
      }
    }
  }
  const invalidated = [] as InvalidatedCitationEntry[];
  for (const fid of citedFactIds) {
    const rec = factsById.get(fid);
    const retractReason = retractedReasons.get(fid);
    const supersededBy = liveSuperseders.get(fid);
    const wCount = witnessCounts.get(fid) ?? 0;
    if (retractReason !== undefined) {
      invalidated.push({
        factId: fid,
        reason: retractReason,
        status: "retracted",
      });
    } else if (supersededBy !== undefined) {
      invalidated.push({
        factId: fid,
        reason: "superseded",
        status: "superseded",
        supersededBy,
      });
    } else if (
      rec === undefined ||
      !factStands(wCount, false) ||
      rec.status !== "current"
    ) {
      invalidated.push({
        factId: fid,
        reason: "withdrawn_or_missing",
        status: rec === undefined ? "missing" : rec.status,
      });
    }
  }
  const newById = new Map<string, FactsSinceWrittenEntry>();
  for (const txRec of database.txLog) {
    if (txRec.tx <= sinceRevision) {
      continue;
    }
    for (const datom of txRec.txData) {
      if (datom.relation !== "cited_fact" || !datom.added) {
        continue;
      }
      const fid = datom.tuple[0];
      const claim = datom.tuple[1];
      const status = datom.tuple[6];
      if (typeof fid === "string" && typeof claim === "string") {
        newById.set(fid, {
          claim,
          factId: fid,
          status: String(status ?? "current"),
          tx: txRec.tx,
        });
      }
    }
  }
  const newFacts = [...newById.values()];
  const needsRefresh = needsFactRefresh(
    invalidated.length > 0,
    newFacts.length > 0,
    options.cooldownElapsedMs ?? 0,
    options.cooldownMs ?? 14_400_000,
    options.isManual === true
  );
  return {
    currentRevision: database.revision,
    facts_since_written: newFacts,
    invalidated_facts: invalidated,
    needs_refresh: needsRefresh,
    sinceRevision,
  };
};

/** Parses untyped MCP tool arguments for `lion_facts_since_written` into typed options. */
export const parseFactsSinceWrittenArgs = (
  args: Readonly<Record<string, unknown>>
): ParsedFactsSinceWrittenArgs => {
  const branch = args.branch;
  const citedRaw = args.citedFactIds;
  const elapsed = args.cooldownElapsedMs;
  const cooldown = args.cooldownMs;
  const manual = args.isManual;
  const since = args.sinceRevision;
  return {
    ...(typeof branch === "string" ? { branch } : {}),
    citedFactIds: Array.isArray(citedRaw) ? citedRaw.map((v) => String(v)) : [],
    ...(typeof elapsed === "number" && Number.isFinite(elapsed)
      ? { cooldownElapsedMs: elapsed }
      : {}),
    ...(typeof cooldown === "number" && Number.isFinite(cooldown)
      ? { cooldownMs: cooldown }
      : {}),
    ...(typeof manual === "boolean" ? { isManual: manual } : {}),
    sinceRevision:
      typeof since === "number" && Number.isFinite(since) ? since : 0,
  };
};

/** Builds a single atomic Lion `begin` transaction staging schema (if missing), document, chunks, facts (`current`), witnesses, quotes, traits, and supersession edges. */
export const buildAtomicIngestCommitProgram = (
  database: LogicDatabase,
  doc: IngestDocumentRecord,
  chunks: readonly PassageChunk[],
  facts: readonly CitedFactRecord[],
  supersedes: readonly SupersedeEdgeInput[] = []
): readonly unknown[] => {
  const forms = ["begin"] as unknown[];
  if (!database.relations.has("cited_fact")) {
    for (const form of buildCitationSchemaProgram().slice(1)) {
      forms.push(form);
    }
  }
  const existingOwners = new Map<string, string>();
  const existingFactTable = database.facts.get("cited_fact");
  if (existingFactTable !== undefined) {
    for (const row of existingFactTable.values()) {
      const fid = row[0];
      const owner = row[5];
      if (typeof fid === "string" && typeof owner === "string") {
        existingOwners.set(fid, owner);
      }
    }
  }
  const witnessTable = database.facts.get("fact_witness");
  let nextOrder = witnessTable === undefined ? 1 : witnessTable.size + 1;
  forms.push([
    "fact",
    [
      "cited_document",
      doc.documentId,
      doc.uri,
      doc.contentHash,
      doc.sourceDatetime ?? "",
      doc.keepDocumentText,
      doc.text ?? "",
    ],
  ]);
  for (const ch of chunks) {
    forms.push([
      "fact",
      [
        "cited_chunk",
        doc.documentId,
        ch.chunkIndex,
        JSON.stringify(ch.ownedIndices),
        ch.situation ?? "",
        doc.keepDocumentText ? ch.text : "",
      ],
    ]);
  }
  for (const f of facts) {
    const ownerDoc = existingOwners.get(f.factId) ?? doc.documentId;
    forms.push([
      "fact",
      [
        "cited_fact",
        f.factId,
        f.claim,
        f.entity ?? "",
        f.slot ?? "",
        f.value ?? "",
        ownerDoc,
        "current",
      ],
    ]);
    forms.push(["fact", ["fact_witness", f.factId, doc.documentId, nextOrder]]);
    nextOrder += 1;
    for (const q of f.quotes) {
      forms.push([
        "fact",
        [
          "fact_quote",
          f.factId,
          q.documentId,
          q.passageIndex,
          q.startOffset,
          q.endOffset,
          q.textHash,
          q.speaker ?? "",
          q.saidAt ?? "",
          q.text ?? "",
        ],
      ]);
    }
    for (const trait of f.traits) {
      forms.push(["fact", ["fact_trait", f.factId, trait]]);
    }
  }
  for (const edge of supersedes) {
    forms.push([
      "fact",
      [
        "fact_supersedes",
        edge.newerFactId,
        edge.olderFactId,
        edge.kind ?? "supersedes",
      ],
    ]);
  }
  return forms;
};

/** Pure order-independent multi-witness ownership transfer and supersession cascade reconciliation for `withdrawDocument` and `retractUndo`. */
export const collectReconciledFactUpdates = (
  database: LogicDatabase,
  removedWitnessDocId: string | undefined,
  newlyRetractedFactId: string | undefined
): ReconciledFactUpdates => {
  const retractedSet = new Set<string>();
  const retractedTable = database.facts.get("fact_retracted");
  if (retractedTable !== undefined) {
    for (const r of retractedTable.values()) {
      const rfid = r[0];
      if (typeof rfid === "string") {
        retractedSet.add(rfid);
      }
    }
  }
  if (newlyRetractedFactId !== undefined) {
    retractedSet.add(newlyRetractedFactId);
  }
  const remainingWitnesses = new Map<
    string,
    { readonly docId: string; readonly order: number }[]
  >();
  const witnessTable = database.facts.get("fact_witness");
  if (witnessTable !== undefined) {
    for (const w of witnessTable.values()) {
      const wfid = w[0];
      const wdid = w[1];
      const word = w[2];
      if (
        !(typeof wfid === "string" && typeof wdid === "string") ||
        wdid === removedWitnessDocId
      ) {
        continue;
      }
      const wlist =
        remainingWitnesses.get(wfid) ??
        ([] as { readonly docId: string; readonly order: number }[]);
      wlist.push({
        docId: wdid,
        order: typeof word === "number" && Number.isFinite(word) ? word : 0,
      });
      remainingWitnesses.set(wfid, wlist);
    }
  }
  const liveSuperseded = new Set<string>();
  const supTable = database.facts.get("fact_supersedes");
  if (supTable !== undefined) {
    for (const s of supTable.values()) {
      const newer = s[0];
      const older = s[1];
      if (!(typeof newer === "string" && typeof older === "string")) {
        continue;
      }
      const nw = remainingWitnesses.get(newer);
      const wCount = nw === undefined ? 0 : nw.length;
      if (factStands(wCount, retractedSet.has(newer))) {
        liveSuperseded.add(older);
      }
    }
  }
  const forms = [] as unknown[];
  const replacedFacts = [] as string[];
  const restoredFacts = [] as string[];
  const transferredOwners = {} as Record<string, string>;
  const factTable = database.facts.get("cited_fact");
  if (factTable !== undefined) {
    for (const row of factTable.values()) {
      const fid = row[0];
      const prevOwner = row[5];
      const prevStatus = row[6];
      if (!(typeof fid === "string" && typeof prevOwner === "string")) {
        continue;
      }
      const wArr =
        remainingWitnesses.get(fid) ??
        ([] as { readonly docId: string; readonly order: number }[]);
      const sorted = [...wArr].sort((a, b) => a.order - b.order);
      const firstW = sorted[0];
      const nextOwner = firstW === undefined ? prevOwner : firstW.docId;
      const nextStatus = retractedSet.has(fid)
        ? "retracted"
        : sorted.length === 0
          ? "replaced"
          : liveSuperseded.has(fid)
            ? "superseded"
            : "current";
      if (nextOwner !== prevOwner) {
        transferredOwners[fid] = nextOwner;
      }
      if (nextStatus === "replaced" && prevStatus !== "replaced") {
        replacedFacts.push(fid);
      }
      if (nextStatus === "current" && prevStatus !== "current") {
        restoredFacts.push(fid);
      }
      if (nextStatus !== prevStatus || nextOwner !== prevOwner) {
        forms.push([
          "fact",
          [
            "cited_fact",
            fid,
            row[1],
            row[2],
            row[3],
            row[4],
            nextOwner,
            nextStatus,
          ],
        ]);
      }
    }
  }
  return { forms, replacedFacts, restoredFacts, transferredOwners };
};

/** Builds the atomic `begin` transaction withdrawing a document's witnesses, quotes, document row, and chunks while reconciling multi-witness ownership and supersession restoration. */
export const buildWithdrawDocumentCommitProgram = (
  database: LogicDatabase,
  documentId: string
): ReconciledFactUpdates => {
  const forms = ["begin"] as unknown[];
  const wTable = database.facts.get("fact_witness");
  if (wTable !== undefined) {
    for (const w of wTable.values()) {
      if (w[1] === documentId) {
        forms.push(["retract", ["fact_witness", ...w]]);
      }
    }
  }
  const qTable = database.facts.get("fact_quote");
  if (qTable !== undefined) {
    for (const q of qTable.values()) {
      if (q[1] === documentId) {
        forms.push(["retract", ["fact_quote", ...q]]);
      }
    }
  }
  const dTable = database.facts.get("cited_document");
  if (dTable !== undefined) {
    for (const d of dTable.values()) {
      if (d[0] === documentId) {
        forms.push(["retract", ["cited_document", ...d]]);
      }
    }
  }
  const cTable = database.facts.get("cited_chunk");
  if (cTable !== undefined) {
    for (const ch of cTable.values()) {
      if (ch[0] === documentId) {
        forms.push(["retract", ["cited_chunk", ...ch]]);
      }
    }
  }
  const rec = collectReconciledFactUpdates(database, documentId, undefined);
  for (const f of rec.forms) {
    forms.push(f);
  }
  return {
    forms,
    replacedFacts: rec.replacedFacts,
    restoredFacts: rec.restoredFacts,
    transferredOwners: rec.transferredOwners,
  };
};

/** Builds the persisted `IngestDocumentRecord`, stripping raw text when `keepDocumentText` is false while preserving offsets and SHA-256 hashes. */
export const buildDocumentRecord = (
  input: ProseDocumentInput,
  contentHash: string,
  passages: readonly Passage[],
  passageHashes: ReadonlyMap<number, string>,
  keepDocumentText: boolean
): IngestDocumentRecord => {
  return {
    contentHash,
    documentId: input.documentId,
    keepDocumentText,
    ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
    passages: passages.map((p) => ({
      endOffset: p.endOffset,
      index: p.index,
      ...(p.saidAt === undefined ? {} : { saidAt: p.saidAt }),
      ...(p.speaker === undefined ? {} : { speaker: p.speaker }),
      startOffset: p.startOffset,
      textHash: passageHashes.get(p.index) ?? "",
    })),
    ...(input.sourceDatetime === undefined
      ? {}
      : { sourceDatetime: input.sourceDatetime }),
    text: keepDocumentText ? input.text : null,
    uri: input.uri,
  };
};

/** Builds a staged (`pending`) `CitedFactRecord` from a verified candidate, code-attached quotes, and content-derived factId. */
export const buildStagedFactRecord = (
  candidate: ExtractedCandidate,
  factId: string,
  documentId: string,
  quotes: readonly AttachedQuote[],
  scores: DecisionScores | undefined
): CitedFactRecord => {
  return {
    claim: candidate.claim.trim(),
    documentId,
    ...(candidate.entity === undefined ? {} : { entity: candidate.entity }),
    factId,
    quotes,
    ...(scores === undefined ? {} : { scores }),
    ...(candidate.slot === undefined ? {} : { slot: candidate.slot }),
    status: "pending" as const,
    traits: [...(candidate.traits ?? [])],
    ...(candidate.value === undefined ? {} : { value: candidate.value }),
    witnesses: [documentId],
  };
};

/** Builds one `HydratedQuoteResult` given an `AttachedQuote` and optional hash-verified verbatim text. */
export const makeHydratedQuote = (
  q: AttachedQuote,
  verifiedText: string | null
): HydratedQuoteResult => {
  return {
    documentId: q.documentId,
    endOffset: q.endOffset,
    hashMismatch: verifiedText === null,
    passageIndex: q.passageIndex,
    startOffset: q.startOffset,
    text: verifiedText,
    textHash: q.textHash,
    uri: q.uri,
  };
};

/** Produces hash-mismatch null-text hydration results preserving offsets when source text is missing or changed. */
export const makeMismatchHydratedQuotes = (
  quotes: readonly AttachedQuote[]
): readonly HydratedQuoteResult[] => {
  return quotes.map((q) => ({
    documentId: q.documentId,
    endOffset: q.endOffset,
    hashMismatch: true,
    passageIndex: q.passageIndex,
    startOffset: q.startOffset,
    text: null,
    textHash: q.textHash,
    uri: q.uri,
  }));
};
