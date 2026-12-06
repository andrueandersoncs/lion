// Generated from specs/metrics/vocabulary.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Extracts distinct error message literals and language vocabulary counts from @lionlang/core, and provides project-scoped settled vocabulary lexicons with rejected-name identifier/prose checking and recency-decayed token-budgeted injection.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createSourceFile, forEachChild, isIdentifier, isNoSubstitutionTemplateLiteral, isStringLiteral, isTemplateExpression, type Node, ScriptTarget } from "typescript";
import type { Lion } from "./lion.ts";
import type { Source } from "./sources.ts";
import { canLiftLexiconRejection, clampLexiconBudget, compareLexiconPriority, estimateLexiconTokens, fitsLexiconBudget, LEXICON_CHARS_PER_TOKEN, LEXICON_MAX_TOKENS, type LexiconRenderTier, nextDegradedLexiconTier, shouldSilenceToolDefault } from "./vocabulary-kernel.ts";

export interface Vocabulary {
  /** Error classes the evaluator exports. */
  readonly errors: number;
  /** Special forms; undefined for a version that does not list them. */
  readonly forms: number | undefined;
  /** Functions of the standard library. */
  readonly functions: number;
  /**
   * Distinct messages the evaluator can answer a program with instead of a
   * value. Nearly every one states a rule the program broke, so the count
   * follows how many rules there are to break.
   */
  readonly messages: number;
}

export interface LexiconTerm {
  readonly name: string;
  readonly definition: string;
  readonly rejected?: readonly string[] | undefined;
  readonly protected?: boolean | undefined;
  readonly lastNamedAt?: number | undefined;
  readonly source?: "project" | "tool" | undefined;
}

export interface LexiconRejectionLift {
  readonly rejected: string;
  readonly decision: string;
  readonly reason?: string | undefined;
}

export interface ProjectLexicon {
  readonly terms: readonly LexiconTerm[];
  readonly toolDefaults?: readonly LexiconTerm[] | undefined;
  readonly silencedToolDefaults?: readonly string[] | undefined;
  readonly liftedRejections?: readonly LexiconRejectionLift[] | undefined;
  readonly includeToolDefaults?: boolean | undefined;
}

export interface MergedLexiconResult {
  readonly terms: readonly LexiconTerm[];
  readonly silencedToolDefaults: readonly string[];
  readonly activeLifts: ReadonlyMap<string, string>;
  readonly ignoredUncitedLifts: readonly string[];
}

export interface RejectedNameHit {
  readonly term: string;
  readonly preferred: string;
  readonly kind: "identifier" | "prose";
  readonly path: string;
  readonly line: number;
  readonly excerpt: string;
}

export interface RejectedNameCheckResult {
  readonly hits: readonly RejectedNameHit[];
  readonly ignoredUncitedLifts: readonly string[];
  readonly checkedSources: number;
}

export interface CompactLexiconRender {
  readonly text: string;
  readonly tokens: number;
  readonly maxTokens: number;
  readonly fullNames: readonly string[];
  readonly nameOnlyNames: readonly string[];
  readonly droppedNames: readonly string[];
  readonly silencedToolCount: number;
}

const MESSAGE_WORDS = 4;

const WHITESPACE = /\s+/;

const CODE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"] as const;

const isMessage = (text: string): boolean =>
  ((text.trim()).split(WHITESPACE)).length >= MESSAGE_WORDS;

const literalText = (node: Node): string | undefined => {
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return isTemplateExpression(node) ? ([node.head.text, ...(node.templateSpans.map(((span) => span.literal.text)))]).join("…") : undefined;
};

const collect = (node: Node, found: Set<string>): void => {
  const text = literalText(node);
  if ((text !== undefined) && isMessage(text)) {
    {
      found.add(text);
    }
  }
  forEachChild(node, ((child) => collect(child, found)));
};

export const messagesIn = (sources: readonly Source[]): string[] => {
  const found = new Set<string>();
  for (const source of sources) {
    collect(createSourceFile(source.path, source.text, ScriptTarget.Latest, true), found);
  }
  return ([...(found)]).sort();
};

export const vocabularyOf = (lion: Lion, sources: readonly Source[]): Vocabulary =>
  ({ "errors": lion.errors.length, "forms": lion.forms?.length, "functions": ((Object.values(lion.stdlib)).filter(((value) => (typeof value) === "function"))).length, "messages": (messagesIn(sources)).length });

const normalizeLexiconKey = (raw: string): string =>
  (raw.trim()).toLowerCase();

const isCodeSourcePath = (filePath: string): boolean => {
  const lower = filePath.toLowerCase();
  return CODE_EXTENSIONS.some(((ext) => lower.endsWith(ext)));
};

const isAsciiAlphaNumCode = (code: number): boolean =>
  ((code >= 48) && (code <= 57)) || ((code >= 65) && (code <= 90)) || ((code >= 97) && (code <= 122));

/** Splits camelCase, PascalCase, snake_case, and kebab-case identifiers into lowercase word segments. */
export const splitIdentifierSegments = (ident: string): readonly string[] => {
  const spaced = (ident.replace(/([a-z0-9])([A-Z])/g, "$1 $2")).replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  const parts = (spaced.toLowerCase()).split(/[^a-z0-9]+/);
  return parts.filter(((p) => p.length > 0));
};

const lineContainsPhrase = (lowerLine: string, lowerPhrase: string): boolean => {
  if (lowerPhrase.length === 0) {
    return false;
  }
  let pos = lowerLine.indexOf(lowerPhrase);
  while (pos >= 0) {
    {
      const beforeOk = (pos === 0) || !(isAsciiAlphaNumCode(lowerLine.charCodeAt((pos - 1))));
      const endPos = pos + lowerPhrase.length;
      const afterOk = (endPos === lowerLine.length) || !(isAsciiAlphaNumCode(lowerLine.charCodeAt(endPos)));
      if (beforeOk && afterOk) {
        return true;
      }
      pos = lowerLine.indexOf(lowerPhrase, (pos + 1));
    }
  }
  return false;
};

const identifierMatchesRejected = (ident: string, rejectedKey: string, rejectedSegments: readonly string[]): boolean => {
  if (normalizeLexiconKey(ident) === rejectedKey) {
    return true;
  }
  const segs = splitIdentifierSegments(ident);
  const wantLen = rejectedSegments.length;
  if ((wantLen === 0) || (segs.length < wantLen)) {
    return false;
  }
  const limit = (segs.length - wantLen) + 1;
  for (let i = 0; i < limit; i += 1) {
    {
      let matched = true;
      for (let j = 0; j < wantLen; j += 1) {
        if (segs[(i + j)] !== rejectedSegments[j]) {
          {
            matched = false;
            break;
          }
        }
      }
      if (matched) {
        return true;
      }
    }
  }
  return false;
};

/** Merges project-scoped terms with optional tool defaults so project terms silence tool defaults and only cited decision lifts take effect. */
export const mergeProjectLexicon = (lexicon: ProjectLexicon): MergedLexiconResult => {
  const mergedTerms = [] as LexiconTerm[];
  const projectKeys = new Set<string>();
  for (const term of lexicon.terms) {
    {
      const key = normalizeLexiconKey(term.name);
      if (key.length === 0) {
        continue;
      }
      projectKeys.add(key);
      mergedTerms.push({ "definition": term.definition, "lastNamedAt": (term.lastNamedAt ?? 0), "name": term.name, "protected": (term.protected === true), "rejected": term.rejected, "source": "project" });
    }
  }
  const silencedSet = new Set<string>();
  for (const name of lexicon.silencedToolDefaults ?? []) {
    silencedSet.add(normalizeLexiconKey(name));
  }
  const hasProjectTerms = mergedTerms.length > 0;
  const includeToolDefaults = lexicon.includeToolDefaults === true;
  const silencedToolDefaults = [] as string[];
  for (const toolTerm of lexicon.toolDefaults ?? []) {
    {
      const key = normalizeLexiconKey(toolTerm.name);
      if (key.length === 0) {
        continue;
      }
      if (shouldSilenceToolDefault(projectKeys.has(key), silencedSet.has(key), hasProjectTerms, includeToolDefaults)) {
        {
          silencedToolDefaults.push(toolTerm.name);
          continue;
        }
      }
      mergedTerms.push({ "definition": toolTerm.definition, "lastNamedAt": (toolTerm.lastNamedAt ?? 0), "name": toolTerm.name, "protected": (toolTerm.protected === true), "rejected": toolTerm.rejected, "source": "tool" });
    }
  }
  const activeLifts = new Map<string, string>();
  const ignoredUncitedLifts = [] as string[];
  for (const lift of lexicon.liftedRejections ?? []) {
    {
      const key = normalizeLexiconKey(lift.rejected);
      if (key.length === 0) {
        continue;
      }
      const citation = ((lift.decision ?? "")).trim();
      if (canLiftLexiconRejection((citation.length > 0))) {
        {
          activeLifts.set(key, citation);
        }
      } else {
        {
          ignoredUncitedLifts.push(lift.rejected);
        }
      }
    }
  }
  mergedTerms.sort(((a, b) => compareLexiconPriority((a.protected === true), (a.lastNamedAt ?? 0), (b.protected === true), (b.lastNamedAt ?? 0)) || a.name.localeCompare(b.name)));
  silencedToolDefaults.sort();
  ignoredUncitedLifts.sort();
  return { activeLifts, ignoredUncitedLifts, silencedToolDefaults, "terms": mergedTerms };
};

/** Checks both code identifiers (camelCase/PascalCase/snake_case/kebab-case) and prose/comments/JSON/markdown records against active project-scoped rejected names, honoring only lifts backed by a cited decision. */
export const checkRejectedNames = (lexicon: ProjectLexicon, sources: readonly Source[]): RejectedNameCheckResult => {
  const merged = mergeProjectLexicon(lexicon);
  const rules = [] as { readonly raw: string; readonly key: string; readonly segments: readonly string[]; readonly preferred: string }[];
  const seenRule = new Set<string>();
  for (const term of merged.terms) {
    for (const rej of term.rejected ?? []) {
      {
        const key = normalizeLexiconKey(rej);
        if ((key.length === 0) || merged.activeLifts.has(key) || seenRule.has(key)) {
          continue;
        }
        seenRule.add(key);
        rules.push({ key, "preferred": term.name, "raw": rej, "segments": splitIdentifierSegments(rej) });
      }
    }
  }
  const hits = [] as RejectedNameHit[];
  const dedup = new Set<string>();
  const pushHit = (hit: RejectedNameHit) => {
  const sig = `${hit.path}:${hit.line}:${hit.kind}:${normalizeLexiconKey(hit.term)}`;
  if (!(dedup.has(sig))) {
    {
      dedup.add(sig);
      hits.push(hit);
    }
  }
};
  for (const source of sources) {
    {
      const lines = source.text.split(/\r?\n/);
      if (isCodeSourcePath(source.path)) {
        {
          const sf = createSourceFile(source.path, source.text, ScriptTarget.Latest, true);
          const visit = (node: Node) => {
  if (isIdentifier(node)) {
    {
      const ident = node.text;
      const lineNum = (sf.getLineAndCharacterOfPosition(node.getStart(sf))).line + 1;
      const excerpt = ((lines[(lineNum - 1)] ?? "")).trim();
      for (const rule of rules) {
        if (identifierMatchesRejected(ident, rule.key, rule.segments)) {
          pushHit({ excerpt, "kind": "identifier", "line": lineNum, "path": source.path, "preferred": rule.preferred, "term": rule.raw });
        }
      }
    }
  }
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    {
      const lowerLit = node.text.toLowerCase();
      const lineNum = (sf.getLineAndCharacterOfPosition(node.getStart(sf))).line + 1;
      const excerpt = ((lines[(lineNum - 1)] ?? "")).trim();
      for (const rule of rules) {
        if (lineContainsPhrase(lowerLit, rule.key)) {
          pushHit({ excerpt, "kind": "prose", "line": lineNum, "path": source.path, "preferred": rule.preferred, "term": rule.raw });
        }
      }
    }
  }
  forEachChild(node, visit);
};
          visit(sf);
          for (let idx = 0; idx < lines.length; idx += 1) {
            {
              const rawLine = lines[idx] ?? "";
              const trimmed = rawLine.trim();
              if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) {
                {
                  const lowerLine = trimmed.toLowerCase();
                  for (const rule of rules) {
                    if (lineContainsPhrase(lowerLine, rule.key)) {
                      pushHit({ "excerpt": trimmed, "kind": "prose", "line": (idx + 1), "path": source.path, "preferred": rule.preferred, "term": rule.raw });
                    }
                  }
                }
              }
            }
          }
        }
      } else {
        {
          for (let idx = 0; idx < lines.length; idx += 1) {
            {
              const trimmed = ((lines[idx] ?? "")).trim();
              if (trimmed.length === 0) {
                continue;
              }
              const lowerLine = trimmed.toLowerCase();
              for (const rule of rules) {
                if (lineContainsPhrase(lowerLine, rule.key)) {
                  pushHit({ "excerpt": trimmed, "kind": "prose", "line": (idx + 1), "path": source.path, "preferred": rule.preferred, "term": rule.raw });
                }
              }
            }
          }
        }
      }
    }
  }
  hits.sort(((a, b) => a.path.localeCompare(b.path) || (a.line - b.line) || a.kind.localeCompare(b.kind) || a.term.localeCompare(b.term)));
  return { "checkedSources": sources.length, hits, "ignoredUncitedLifts": merged.ignoredUncitedLifts };
};

const formatLexiconEntry = (term: LexiconTerm, tier: LexiconRenderTier): string => {
  if (tier === "dropped") {
    return "";
  }
  if (tier === "name") {
    return `- ${term.name}`;
  }
  const rejectedList = term.rejected ?? [];
  const avoidSuffix = rejectedList.length > 0 ? ` (avoid: ${rejectedList.join(", ")})` : "";
  return `- ${term.name}: ${term.definition.trim()}${avoidSuffix}`;
};

/** Renders the merged project lexicon protected-first then most-recently-named, gracefully degrading least-recently-named entries one concept at a time (full -> name -> dropped) so output tokens never exceed maxTokens (capped at 2000), even when no project layer is present. */
export const renderCompactWithin = (lexicon: ProjectLexicon, maxTokens: number = LEXICON_MAX_TOKENS): CompactLexiconRender => {
  const budget = clampLexiconBudget(maxTokens);
  const merged = mergeProjectLexicon(lexicon);
  const terms = merged.terms;
  const tiers = terms.map(((_t) => "full" as LexiconRenderTier));
  const buildText = () => {
  const lines = [] as string[];
  for (let i = 0; i < terms.length; i += 1) {
    {
      const t = terms[i];
      const tr = tiers[i];
      if ((t === undefined) || (tr === undefined)) {
        continue;
      }
      const line = formatLexiconEntry(t, tr);
      if (line.length > 0) {
        lines.push(line);
      }
    }
  }
  return lines.join("\n");
};
  let text = buildText();
  let tokens = estimateLexiconTokens(text.length);
  while (!(fitsLexiconBudget(tokens, budget))) {
    {
      let degraded = false;
      const passes = [{ "prot": false, "want": "full" }, { "prot": false, "want": "name" }, { "prot": true, "want": "full" }, { "prot": true, "want": "name" }] as readonly { readonly prot: boolean; readonly want: LexiconRenderTier }[];
      for (const pass of passes) {
        {
          if (degraded) {
            break;
          }
          let idx = terms.length - 1;
          while (idx >= 0) {
            {
              const term = terms[idx];
              const curTier = tiers[idx];
              if ((term === undefined) || (curTier === undefined)) {
                {
                  idx -= 1;
                  continue;
                }
              }
              const isProt = term.protected === true;
              if ((isProt === pass.prot) && (curTier === pass.want)) {
                {
                  tiers[idx] = nextDegradedLexiconTier(curTier);
                  degraded = true;
                  break;
                }
              }
              idx -= 1;
            }
          }
        }
      }
      if (!(degraded)) {
        break;
      }
      text = buildText();
      tokens = estimateLexiconTokens(text.length);
    }
  }
  if (!(fitsLexiconBudget(tokens, budget))) {
    {
      const maxChars = budget * LEXICON_CHARS_PER_TOKEN;
      text = text.slice(0, maxChars);
      tokens = estimateLexiconTokens(text.length);
    }
  }
  const fullNames = [] as string[];
  const nameOnlyNames = [] as string[];
  const droppedNames = [] as string[];
  for (let i = 0; i < terms.length; i += 1) {
    {
      const term = terms[i];
      const tier = tiers[i];
      if ((term === undefined) || (tier === undefined)) {
        continue;
      }
      const termName = term.name;
      if (tier === "full") {
        fullNames.push(termName);
      } else if (tier === "name") {
        nameOnlyNames.push(termName);
      } else {
        droppedNames.push(termName);
      }
    }
  }
  return { droppedNames, fullNames, "maxTokens": budget, nameOnlyNames, "silencedToolCount": merged.silencedToolDefaults.length, text, tokens };
};

/** Loads .lion/lexicon.json from a repository root if present, returning an empty project lexicon when absent or unreadable. */
export const loadProjectLexicon = (repoRoot: string): ProjectLexicon => {
  const lexPath = join(resolve(repoRoot), ".lion", "lexicon.json");
  if (!(existsSync(lexPath))) {
    return { "terms": [] };
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(lexPath, "utf8")) as Partial<ProjectLexicon>;
      const terms = Array.isArray(parsed.terms) ? parsed.terms : [];
      return { "includeToolDefaults": parsed.includeToolDefaults, "liftedRejections": parsed.liftedRejections, "silencedToolDefaults": parsed.silencedToolDefaults, terms, "toolDefaults": parsed.toolDefaults };
    }
  } catch (err) {
    return { "terms": [] };
  }
};
