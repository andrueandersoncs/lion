// Generated from specs/agent/grounding.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure post-write sentence-level entailment grounding parser, zero-cost-first tag classifier, and inline markdown annotator for @lionlang/agent.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { groundingMeetsFloor } from "./runtime-kernel.ts";

export interface ParsedCitedSentence {
  readonly citationIds: readonly string[];
  readonly sentence: string;
}

export interface SentenceGroundingRecord {
  readonly citationIds: readonly string[];
  readonly missingCitationIds: readonly string[];
  readonly score?: number;
  readonly sentence: string;
  readonly tag: GroundingTag;
  readonly verifiedByFormalProof: boolean;
}

export interface GroundingAuditResult {
  readonly allGrounded: boolean;
  readonly annotatedMarkdown: string;
  readonly groundedCount: number;
  readonly minGrounding: number;
  readonly records: readonly SentenceGroundingRecord[];
  readonly unscoredCount: number;
  readonly unsupportedCount: number;
}

export type GroundingTag = "grounded" | "unsupported" | "unscored-cap" | "unscored-no-model" | "unscored-uncited";

export const DEFAULT_MIN_GROUNDING: number = 0.7;

const LINE_BREAK_RE: RegExp = /\r?\n/;

const FOOTNOTE_DEF_RE: RegExp = /^\[\^[^\]]+\]:/;

const HEADING_RE: RegExp = /^#{1,6}\s+/;

const CITATION_REF_RE: RegExp = /\[\^([A-Za-z0-9_.:-]+)\]/g;

const SENTENCE_END_RE: RegExp = /([.!?](?:\s*\[\^[A-Za-z0-9_.:-]+\])*)\s+(?=[A-Z0-9"'(])/g;

const isDiagnosticTagId = (id: string): boolean => {
  return (id === "unsupported") || id.startsWith("unscored-");
};

/** Extracts all non-diagnostic inline footnote citation IDs (`[^fact_...]`) from a sentence in order without duplicates. */
export const extractCitationIds = (sentence: string): readonly string[] => {
  const re = new RegExp(CITATION_REF_RE.source, "g");
  const seen = new Set<string>();
  const ids = [] as string[];
  let m = re.exec(sentence);
  while (m !== null) {
    const id = m[1];
    if ((id !== undefined) && !(isDiagnosticTagId(id)) && !(seen.has(id))) {
      {
        seen.add(id);
        ids.push(id);
      }
    }
    m = re.exec(sentence);
  }
  return ids;
};

/** Extracts prose sentences and their inline `[^id]` citations from Markdown, skipping headings, fenced code blocks, and footnote definitions. */
export const splitCitedSentences = (markdown: string): readonly ParsedCitedSentence[] => {
  const out = [] as ParsedCitedSentence[];
  const lines = markdown.split(LINE_BREAK_RE);
  let inFence = false;
  let inFrontmatter = false;
  let i = 0;
  while (i < lines.length) {
    const idx = i;
    i += 1;
    const rawLine = lines[idx] ?? "";
    const trimmed = rawLine.trim();
    if ((idx === 0) && (trimmed === "---")) {
      {
        inFrontmatter = true;
        continue;
      }
    }
    if (inFrontmatter) {
      {
        if (trimmed === "---") {
          inFrontmatter = false;
        }
        continue;
      }
    }
    if (trimmed.startsWith("```")) {
      {
        inFence = !(inFence);
        continue;
      }
    }
    if (inFence || (trimmed.length === 0) || HEADING_RE.test(trimmed) || FOOTNOTE_DEF_RE.test(trimmed)) {
      continue;
    }
    const re = new RegExp(SENTENCE_END_RE.source, "g");
    let cursor = 0;
    let sm = re.exec(trimmed);
    while (sm !== null) {
      const tailLen = ((sm[1] ?? "")).length;
      const cut = sm.index + tailLen;
      const s = (trimmed.slice(cursor, cut)).trim();
      if (s.length > 0) {
        out.push({ "citationIds": extractCitationIds(s), "sentence": s });
      }
      cursor = sm.index + sm[0].length;
      sm = re.exec(trimmed);
    }
    const rest = (trimmed.slice(cursor)).trim();
    if (rest.length > 0) {
      out.push({ "citationIds": extractCitationIds(rest), "sentence": rest });
    }
  }
  return out;
};

/** Zero-cost-first grounding tag classifier: checks missing citations and formal proof/verbatim verification before falling back to explicit unscored-* tags or verified groundingMeetsFloor. */
export const classifySentenceTag = (hasCitations: boolean, hasMissingCitation: boolean, formallyVerified: boolean, budgetExceeded: boolean, hasScorer: boolean, score: number | undefined, minGrounding: number, requireCitations = false): GroundingTag => {
  if (!(hasCitations)) {
    return requireCitations ? "unsupported" : "unscored-uncited";
  }
  if (hasMissingCitation) {
    return "unsupported";
  }
  if (formallyVerified) {
    return "grounded";
  }
  if (budgetExceeded) {
    return "unscored-cap";
  }
  if (!(hasScorer) || (score === undefined)) {
    return "unscored-no-model";
  }
  return groundingMeetsFloor(score, minGrounding) ? "grounded" : "unsupported";
};

/** Appends explicit inline `[^unsupported]` / `[^unscored-*]` tags to flagged sentences in `markdown` without double-tagging. */
export const annotateGroundedMarkdown = (markdown: string, records: readonly SentenceGroundingRecord[]): string => {
  let output = markdown;
  for (const rec of records) {
    if (rec.tag === "grounded") {
      continue;
    }
    const marker = `[^${rec.tag}]`;
    const annotated = `${rec.sentence} ${marker}`;
    if (rec.sentence.includes(marker) || output.includes(annotated)) {
      continue;
    }
    output = output.replace(rec.sentence, annotated);
  }
  return output;
};

/** Strips inline `[^id]` footnote markers and collapses whitespace for verbatim quote comparison and entailment scoring. */
export const stripCitationMarkers = (text: string): string => {
  const noCite = text.replace(/\[\^[A-Za-z0-9_.:-]+\]/g, "");
  return (noCite.replace(/\s+/g, " ")).trim();
};

/** Aggregates sentence grounding records and produces the annotated markdown summary. */
export const summarizeGroundingAudit = (markdown: string, records: readonly SentenceGroundingRecord[], minGrounding: number): GroundingAuditResult => {
  let groundedCount = 0;
  let unsupportedCount = 0;
  for (const r of records) {
    if (r.tag === "grounded") {
      groundedCount += 1;
    }
    if (r.tag === "unsupported") {
      unsupportedCount += 1;
    }
  }
  const unscoredCount = (records.length - groundedCount) - unsupportedCount;
  return { "allGrounded": ((unsupportedCount === 0) && (unscoredCount === 0)), "annotatedMarkdown": annotateGroundedMarkdown(markdown, records), groundedCount, minGrounding, records, unscoredCount, unsupportedCount };
};
