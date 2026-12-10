/**
 * Pure post-write sentence-level entailment grounding parser, zero-cost-first tag classifier, and inline markdown annotator for @lionlang/agent.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import type { JournaledDatabase } from "@lionlang/core/logic/journal";
import { safeStdlib } from "@lionlang/core/modules";
import { normalizeText } from "@lionlang/core/modules/string";
import { Effect } from "effect";
import { groundingMeetsFloor } from "./runtime-kernel.ts";

export interface GroundingAuditOptions {
  readonly budgetExceeded?: boolean;
  readonly evidenceByFactId?: ReadonlyMap<string, readonly string[]>;
  readonly minGrounding?: number;
  readonly requireCitations?: boolean;
  readonly scorer?: (
    sentence: string,
    quotes: readonly string[]
  ) => Effect.Effect<number, Error> | Promise<number> | number;
}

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

export type GroundingTag =
  | "grounded"
  | "unsupported"
  | "unscored-cap"
  | "unscored-no-model"
  | "unscored-uncited";

export const DEFAULT_MIN_GROUNDING: number = 0.7;

const LINE_BREAK_RE: RegExp = /\r?\n/;

const FOOTNOTE_DEF_RE: RegExp = /^\[\^[^\]]+\]:/;

const HEADING_RE: RegExp = /^#{1,6}\s+/;

const CITATION_REF_RE: RegExp = /\[\^([A-Za-z0-9_.:-]+)\]/g;

const SENTENCE_END_RE: RegExp =
  /([.!?](?:\s*\[\^[A-Za-z0-9_.:-]+\])*)\s+(?=[A-Z0-9"'(])/g;

const isDiagnosticTagId = (id: string): boolean => {
  return id === "unsupported" || id.startsWith("unscored-");
};

/** Extracts all non-diagnostic inline footnote citation IDs (`[^fact_...]`) from a sentence in order without duplicates. */
export const extractCitationIds = (sentence: string): readonly string[] => {
  const re = new RegExp(CITATION_REF_RE.source, "g");
  const seen = new Set<string>();
  const ids = [] as string[];
  let m = re.exec(sentence);
  while (m !== null) {
    const id = m[1];
    if (id !== undefined && !isDiagnosticTagId(id) && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
    m = re.exec(sentence);
  }
  return ids;
};

/** Extracts prose sentences and their inline `[^id]` citations from Markdown, skipping headings, fenced code blocks, and footnote definitions. */
export const splitCitedSentences = (
  markdown: string
): readonly ParsedCitedSentence[] => {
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
    if (idx === 0 && trimmed === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (trimmed === "---") {
        inFrontmatter = false;
      }
      continue;
    }
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (
      inFence ||
      trimmed.length === 0 ||
      HEADING_RE.test(trimmed) ||
      FOOTNOTE_DEF_RE.test(trimmed)
    ) {
      continue;
    }
    const re = new RegExp(SENTENCE_END_RE.source, "g");
    let cursor = 0;
    let sm = re.exec(trimmed);
    while (sm !== null) {
      const tailLen = (sm[1] ?? "").length;
      const cut = sm.index + tailLen;
      const s = trimmed.slice(cursor, cut).trim();
      if (s.length > 0) {
        out.push({ citationIds: extractCitationIds(s), sentence: s });
      }
      cursor = sm.index + sm[0].length;
      sm = re.exec(trimmed);
    }
    const rest = trimmed.slice(cursor).trim();
    if (rest.length > 0) {
      out.push({ citationIds: extractCitationIds(rest), sentence: rest });
    }
  }
  return out;
};

/** Zero-cost-first grounding tag classifier: checks missing citations and formal proof/verbatim verification before falling back to explicit unscored-* tags or verified groundingMeetsFloor. */
export const classifySentenceTag = (
  hasCitations: boolean,
  hasMissingCitation: boolean,
  formallyVerified: boolean,
  budgetExceeded: boolean,
  hasScorer: boolean,
  score: number | undefined,
  minGrounding: number,
  requireCitations = false
): GroundingTag => {
  if (!hasCitations) {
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
  if (!hasScorer || score === undefined) {
    return "unscored-no-model";
  }
  return groundingMeetsFloor(score, minGrounding) ? "grounded" : "unsupported";
};

/** Appends explicit inline `[^unsupported]` / `[^unscored-*]` tags to flagged sentences in `markdown` without double-tagging. */
export const annotateGroundedMarkdown = (
  markdown: string,
  records: readonly SentenceGroundingRecord[]
): string => {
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

/** Applies canonical NFKC + typographic quote/dash/ellipsis + whitespace normalization shared with @lionlang/core/modules/string. */
export const normalizeGroundingQuote = (text: string): string =>
  normalizeText(text);

/** Strips inline `[^id]` footnote markers and applies canonical typographic quote/dash/ellipsis and whitespace normalization for verbatim quote comparison and entailment scoring. */
export const stripCitationMarkers = (text: string): string => {
  const noCite = text.replace(/\[\^[A-Za-z0-9_.:-]+\]/g, "");
  return normalizeText(noCite);
};

/** Aggregates sentence grounding records and produces the annotated markdown summary. */
export const summarizeGroundingAudit = (
  markdown: string,
  records: readonly SentenceGroundingRecord[],
  minGrounding: number
): GroundingAuditResult => {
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
  const unscoredCount = records.length - groundedCount - unsupportedCount;
  return {
    allGrounded: unsupportedCount === 0 && unscoredCount === 0,
    annotatedMarkdown: annotateGroundedMarkdown(markdown, records),
    groundedCount,
    minGrounding,
    records,
    unscoredCount,
    unsupportedCount,
  };
};

/** Collects standing facts (verifying why proofs via proof/valid?) and verbatim fact_quote text from journal. */
const collectStandingEvidenceFromJournal = (
  journal: JournaledDatabase
): {
  readonly evidence: Map<string, string[]>;
  readonly formallyVerifiedIds: Set<string>;
} => {
  const db = journal.database;
  const evidence = new Map<string, string[]>();
  const formallyVerifiedIds = new Set<string>();
  const standingRows = Effect.runSync(
    Effect.orElseSucceed(
      run(
        [
          "find",
          ["array/make", "?f", "?c", "?e", "?s", "?v"],
          ["standing_fact", "?f", "?c", "?e", "?s", "?v"],
        ] as never,
        safeStdlib as never,
        { database: db, permissions: { readOnly: true } }
      ),
      () => [] as unknown[]
    )
  ) as readonly (readonly unknown[])[];
  for (const row of standingRows) {
    const fid = row[0];
    const claim = row[1];
    if (!(typeof fid === "string" && typeof claim === "string")) {
      continue;
    }
    const proofValid = Effect.runSync(
      Effect.orElseSucceed(
        run(
          [
            "begin",
            [
              "define",
              "w",
              ["why", ["standing_fact", fid, claim, row[2], row[3], row[4]]],
            ],
            ["proof/valid?", "w"],
          ] as never,
          safeStdlib as never,
          { database: db, permissions: { readOnly: true } }
        ),
        () => false
      )
    );
    if (proofValid === true) {
      formallyVerifiedIds.add(fid);
    }
    evidence.set(fid, [claim]);
  }
  const quoteRel = db.facts.get("fact_quote");
  if (quoteRel !== undefined) {
    for (const q of quoteRel.values()) {
      const fid = q[0];
      const txt = q[8];
      if (
        typeof fid === "string" &&
        typeof txt === "string" &&
        txt.length > 0
      ) {
        const list = evidence.get(fid);
        if (list !== undefined) {
          list.push(txt);
        }
      }
    }
  }
  return { evidence, formallyVerifiedIds };
};

/** Normalizes sync, Promise, or Effect sentence entailment scorer outputs into Effect<number, Error>. */
const evaluateSentenceScore = (
  scorer: NonNullable<GroundingAuditOptions["scorer"]>,
  sentence: string,
  quotes: readonly string[]
): Effect.Effect<number, Error> => {
  const out = scorer(sentence, quotes);
  if (Effect.isEffect(out)) {
    return out;
  }
  if (out instanceof Promise) {
    return Effect.tryPromise({
      catch: (e) => (e instanceof Error ? e : new Error(String(e))),
      try: () => out,
    });
  }
  return Effect.succeed(out);
};

/** Post-write sentence-level entailment grounding audit: runs zero-cost Lion why + proof/valid? + verbatim quote verification first, then optional scorer against minGrounding, tagging failures with [^unsupported] or [^unscored-*]. */
export const auditSentenceGrounding = (
  journal: JournaledDatabase,
  markdown: string,
  options: GroundingAuditOptions = {}
): Effect.Effect<GroundingAuditResult, Error> =>
  Effect.gen(function* () {
    const minGrounding = options.minGrounding ?? DEFAULT_MIN_GROUNDING;
    const collected = collectStandingEvidenceFromJournal(journal);
    const evidence = collected.evidence;
    const formallyVerifiedIds = collected.formallyVerifiedIds;
    if (options.evidenceByFactId !== undefined) {
      for (const [fid, quotes] of options.evidenceByFactId as ReadonlyMap<
        string,
        readonly string[]
      >) {
        evidence.set(fid, [...(evidence.get(fid) ?? []), ...quotes]);
      }
    }
    const records = [] as SentenceGroundingRecord[];
    for (const item of splitCitedSentences(markdown)) {
      const missingCitationIds = item.citationIds.filter(
        (id: string) => !evidence.has(id)
      );
      const quotes = item.citationIds.flatMap(
        (id: string) => evidence.get(id) ?? []
      );
      const plain = stripCitationMarkers(item.sentence);
      const formallyVerified =
        item.citationIds.length > 0 &&
        missingCitationIds.length === 0 &&
        quotes.some((q: string) => stripCitationMarkers(q) === plain) &&
        item.citationIds.every(
          (id: string) =>
            formallyVerifiedIds.has(id) ||
            (options.evidenceByFactId?.has(id) ?? false)
        );
      let score = undefined as number | undefined;
      if (
        item.citationIds.length > 0 &&
        missingCitationIds.length === 0 &&
        !formallyVerified &&
        options.budgetExceeded !== true &&
        options.scorer !== undefined
      ) {
        score = yield* evaluateSentenceScore(
          options.scorer as NonNullable<GroundingAuditOptions["scorer"]>,
          plain,
          quotes
        );
      }
      const tag = classifySentenceTag(
        item.citationIds.length > 0,
        missingCitationIds.length > 0,
        formallyVerified,
        options.budgetExceeded === true,
        options.scorer !== undefined,
        score,
        minGrounding,
        options.requireCitations === true
      );
      records.push({
        citationIds: item.citationIds,
        missingCitationIds,
        ...(score === undefined ? {} : { score }),
        sentence: item.sentence,
        tag,
        verifiedByFormalProof: formallyVerified,
      } as SentenceGroundingRecord);
    }
    return summarizeGroundingAudit(markdown, records, minGrounding);
  });
