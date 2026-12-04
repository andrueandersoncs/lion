// Generated from specs/metrics/policy-probe-brittle-patterns.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension banning negated string/includes and repo/includes-normalized? checks with undelimited trailing numeric literals AND bare unquoted canonical Lion stdlib/repo/special-form bindings passed as string needles in history/research/probes/*.json.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stdlib } from "@lionlang/core/modules";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface BrittleProbeFinding {
  readonly at: string;
  readonly needle: string;
  readonly op: string;
}

export interface ProbeBrittlePatternRecord {
  readonly detail: string;
  readonly kind: "brittle-numeric" | "hardcoded-catalog-count" | "unquoted-binding";
  readonly probeRef: string;
}

const UNDELIMITED_TRAILING_NUMBER_RE: RegExp = /(?:[:=(,[\s]|=>)\d+(?:_\d+)*$/;

const HARDCODED_CATALOG_COUNT_RE: RegExp = /^(?:<span>\d+\s+Apps<\/span>|Explore\s+(?:all\s+)?\d+\s+(?:interactive|live)(?:\s+Lion\s+apps)?)$/i;

const SUBSTRING_OPS: ReadonlySet<string> = new Set(["string/includes", "repo/includes-normalized?"]);

const STRING_NEEDLE_OPS: ReadonlySet<string> = new Set(["string/includes", "string/startsWith", "string/endsWith", "string/indexOf", "string/split", "string/matches?", "repo/includes-normalized?"]);

export const CANONICAL_PROBE_BINDINGS: ReadonlySet<string> = new Set([...(Object.keys(stdlib)), "and", "or", "not", "cond", "begin", "define", "lambda", "let", "let*", "quote", "match", "set!", "delay", "eval", "fact", "rule", "relation", "query", "find", "why", "assuming", "excise", "retract", "exists", "forall", "in", "=", "repo/exports", "repo/files", "repo/json", "repo/read", "repo/read-closure", "repo/includes-normalized?", "repo/includes-tokens?", "repo/run"]);

const NEGATION_OPS: ReadonlySet<string> = new Set(["not", "boolean/not"]);

const EQUALITY_OPS: ReadonlySet<string> = new Set(["=", "boolean/equal?", "value/equals?", "value/equal?"]);

/** Returns true iff a substring needle ends with a bare numeric literal after a separator (e.g. "runs: 3", "= 10") with no closing boundary. */
export const isUndelimitedTrailingNumber = (needle: string): boolean =>
  UNDELIMITED_TRAILING_NUMBER_RE.test(needle);

/** Returns true iff a substring needle hardcodes a site gallery/app count literal (e.g. "<span>7 Apps</span>" or "Explore 19 interactive Lion apps"). */
export const isHardcodedCatalogCountNeedle = (needle: string): boolean =>
  HARDCODED_CATALOG_COUNT_RE.test(needle);

const scanHardcodedCatalogCountExpr = (expr: unknown, negated: boolean, pointer: string, findings: BrittleProbeFinding[]): void => {
  if (!(Array.isArray(expr)) || (expr.length === 0)) {
    return;
  }
  const head = expr[0];
  if (head === "quote") {
    return;
  }
  if (((typeof head) === "string") && NEGATION_OPS.has(head)) {
    {
      for (let i = 1; i < expr.length; i += 1) {
        {
          scanHardcodedCatalogCountExpr(expr[i], !(negated), `${pointer}/${i}`, findings);
        }
      }
      return;
    }
  }
  if (!(negated) && ((typeof head) === "string") && SUBSTRING_OPS.has(head) && (expr.length >= 3)) {
    {
      const needle = extractStaticNeedle(expr[2]);
      if ((needle !== undefined) && isHardcodedCatalogCountNeedle(needle)) {
        findings.push({ "at": (pointer === "" ? "/" : pointer), needle, "op": head });
      }
    }
  }
  const startIdx = (typeof head) === "string" ? 1 : 0;
  for (let i = startIdx; i < expr.length; i += 1) {
    {
      scanHardcodedCatalogCountExpr(expr[i], negated, `${pointer}/${i}`, findings);
    }
  }
};

/** Finds positive substring checks asserting hardcoded site gallery/app count literals in a probe AST. */
export const findHardcodedCatalogCountNeedles = (program: unknown): readonly BrittleProbeFinding[] => {
  const findings = [] as BrittleProbeFinding[];
  scanHardcodedCatalogCountExpr(program, false, "", findings);
  return findings;
};

const extractStaticNeedle = (node: unknown): string | undefined => {
  if ((typeof node) === "string") {
    return node;
  }
  if (Array.isArray(node) && (node.length === 2) && (node[0] === "quote") && ((typeof node[1]) === "string")) {
    return node[1] as string;
  }
  return undefined;
};

const scanBrittleExpr = (expr: unknown, negated: boolean, pointer: string, findings: BrittleProbeFinding[]): void => {
  if (!(Array.isArray(expr)) || (expr.length === 0)) {
    return;
  }
  const head = expr[0];
  if (head === "quote") {
    return;
  }
  if (((typeof head) === "string") && NEGATION_OPS.has(head)) {
    {
      for (let i = 1; i < expr.length; i += 1) {
        {
          scanBrittleExpr(expr[i], !(negated), `${pointer}/${i}`, findings);
        }
      }
      return;
    }
  }
  if (((typeof head) === "string") && EQUALITY_OPS.has(head) && (expr.length === 3)) {
    {
      if (expr[1] === false) {
        {
          scanBrittleExpr(expr[2], !(negated), `${pointer}/2`, findings);
          return;
        }
      }
      if (expr[2] === false) {
        {
          scanBrittleExpr(expr[1], !(negated), `${pointer}/1`, findings);
          return;
        }
      }
    }
  }
  if (negated && ((typeof head) === "string") && SUBSTRING_OPS.has(head) && (expr.length >= 3)) {
    {
      const needle = extractStaticNeedle(expr[2]);
      if ((needle !== undefined) && isUndelimitedTrailingNumber(needle)) {
        findings.push({ "at": (pointer === "" ? "/" : pointer), needle, "op": head });
      }
    }
  }
  const startIdx = (typeof head) === "string" ? 1 : 0;
  for (let i = startIdx; i < expr.length; i += 1) {
    {
      scanBrittleExpr(expr[i], negated, `${pointer}/${i}`, findings);
    }
  }
};

/** Finds every negated string/includes or repo/includes-normalized? call whose needle ends with an undelimited numeric literal. */
export const findBrittleProbePatterns = (program: unknown): readonly BrittleProbeFinding[] => {
  const findings = [] as BrittleProbeFinding[];
  scanBrittleExpr(program, false, "", findings);
  return findings.sort(((a, b) => a.at.localeCompare(b.at)));
};

const withBoundParamNames = (bound: ReadonlySet<string>, params: unknown): Set<string> => {
  const next = new Set<string>(bound);
  if ((typeof params) === "string") {
    {
      next.add(params);
      return next;
    }
  }
  if (Array.isArray(params)) {
    for (const p of params) {
      {
        if ((typeof p) === "string") {
          next.add(p);
        }
      }
    }
  }
  return next;
};

const scanUnquotedBindingNeedles = (expr: unknown, bound: ReadonlySet<string>, pointer: string, findings: BrittleProbeFinding[]): void => {
  if (!(Array.isArray(expr)) || (expr.length === 0)) {
    return;
  }
  const head = expr[0];
  if (head === "quote") {
    return;
  }
  if ((head === "define") && (expr.length >= 3)) {
    {
      const target = expr[1];
      const inner = Array.isArray(target) ? withBoundParamNames(bound, target.slice(1)) : bound;
      for (let i = 2; i < expr.length; i += 1) {
        {
          scanUnquotedBindingNeedles(expr[i], inner, `${pointer}/${i}`, findings);
        }
      }
      return;
    }
  }
  if (head === "begin") {
    {
      const next = new Set<string>(bound);
      for (let i = 1; i < expr.length; i += 1) {
        {
          const item = expr[i];
          scanUnquotedBindingNeedles(item, next, `${pointer}/${i}`, findings);
          if (Array.isArray(item) && (item[0] === "define")) {
            {
              const t = item[1];
              if ((typeof t) === "string") {
                next.add(t);
              }
              if (Array.isArray(t) && ((typeof t[0]) === "string")) {
                next.add((t[0] as string));
              }
            }
          }
        }
      }
      return;
    }
  }
  if ((head === "lambda") && (expr.length >= 3)) {
    {
      const inner = withBoundParamNames(bound, expr[1]);
      for (let i = 2; i < expr.length; i += 1) {
        {
          scanUnquotedBindingNeedles(expr[i], inner, `${pointer}/${i}`, findings);
        }
      }
      return;
    }
  }
  if (((head === "let") || (head === "let*")) && (expr.length >= 3) && Array.isArray(expr[1])) {
    {
      const sequential = head === "let*";
      const next = new Set<string>(bound);
      const bindings = expr[1] as readonly unknown[];
      for (let b = 0; b < bindings.length; b += 1) {
        {
          const pair = bindings[b];
          if (Array.isArray(pair) && (pair.length >= 2)) {
            {
              scanUnquotedBindingNeedles(pair[1], (sequential ? next : bound), `${pointer}/1/${b}/1`, findings);
              if ((typeof pair[0]) === "string") {
                next.add((pair[0] as string));
              }
            }
          }
        }
      }
      for (let i = 2; i < expr.length; i += 1) {
        {
          scanUnquotedBindingNeedles(expr[i], next, `${pointer}/${i}`, findings);
        }
      }
      return;
    }
  }
  if (((typeof head) === "string") && STRING_NEEDLE_OPS.has(head) && (expr.length >= 3)) {
    {
      const rawNeedle = expr[2];
      if (((typeof rawNeedle) === "string") && !(bound.has(rawNeedle)) && CANONICAL_PROBE_BINDINGS.has(rawNeedle)) {
        findings.push({ "at": (pointer === "" ? "/" : pointer), "needle": rawNeedle, "op": head });
      }
    }
  }
  const startIdx = (typeof head) === "string" ? 1 : 0;
  for (let i = startIdx; i < expr.length; i += 1) {
    {
      scanUnquotedBindingNeedles(expr[i], bound, `${pointer}/${i}`, findings);
    }
  }
};

/** Finds every unquoted canonical Lion stdlib, repo/*, or special-form binding name passed as a string needle argument when not lexically shadowed. */
export const findUnquotedBindingNeedles = (program: unknown): readonly BrittleProbeFinding[] => {
  const findings = [] as BrittleProbeFinding[];
  scanUnquotedBindingNeedles(program, new Set<string>(), "", findings);
  return findings.sort(((a, b) => a.at.localeCompare(b.at)));
};

const probeNameOf = (entry: Record<string, unknown>, idx: number): string => {
  const caseName = entry.case;
  if (((typeof caseName) === "string") && (caseName.length > 0)) {
    return caseName;
  }
  const featureName = entry.feature;
  if (((typeof featureName) === "string") && (featureName.length > 0)) {
    return featureName;
  }
  return `#${idx}`;
};

/** Scans history/research/probes/*.json for negated undelimited numeric substring checks and unquoted canonical binding string needles. */
export const collectProbeBrittlePatterns = (repoRoot: string): readonly ProbeBrittlePatternRecord[] => {
  const probesDir = join(repoRoot, "history/research/probes");
  if (!(existsSync(probesDir))) {
    return [];
  }
  const files = ((readdirSync(probesDir)).filter(((f) => f.endsWith(".json")))).sort();
  const records = [] as ProbeBrittlePatternRecord[];
  for (const file of files) {
    {
      const rel = `history/research/probes/${file}`;
      let parsed = undefined as unknown;
      try {
        parsed = JSON.parse(readFileSync(join(probesDir, file), "utf8"));
      } catch (err) {
        {
          continue;
        }
      }
      if (!(Array.isArray(parsed))) {
        continue;
      }
      for (let i = 0; i < parsed.length; i += 1) {
        {
          const entry = parsed[i];
          if (((typeof entry) !== "object") || (entry === null) || Array.isArray(entry)) {
            continue;
          }
          const rec = entry as Record<string, unknown>;
          const ref = `${rel}#${probeNameOf(rec, i)}`;
          const numericHits = findBrittleProbePatterns(rec.program);
          for (const hit of numericHits) {
            {
              records.push({ "detail": `${hit.at}: ${hit.op} ${JSON.stringify(hit.needle)}`, "kind": "brittle-numeric", "probeRef": ref });
            }
          }
          const bindingHits = findUnquotedBindingNeedles(rec.program);
          for (const hit of bindingHits) {
            {
              records.push({ "detail": `${hit.at}: ${hit.op} ${JSON.stringify(hit.needle)}`, "kind": "unquoted-binding", "probeRef": ref });
            }
          }
          const catalogCountHits = findHardcodedCatalogCountNeedles(rec.program);
          for (const hit of catalogCountHits) {
            {
              records.push({ "detail": `${hit.at}: ${hit.op} ${JSON.stringify(hit.needle)}`, "kind": "hardcoded-catalog-count", "probeRef": ref });
            }
          }
        }
      }
    }
  }
  return records;
};

export const collectProbeBrittlePatternAtoms = (repoRoot: string): readonly unknown[] =>
  (collectProbeBrittlePatterns(repoRoot)).map(((rec) => [(rec.kind === "unquoted-binding" ? "probe_unquoted_binding_needle" : (rec.kind === "hardcoded-catalog-count" ? "probe_hardcoded_catalog_count" : "probe_brittle_pattern")), ["quote", rec.probeRef], ["quote", rec.detail]]));

export const formatProbeBrittlePatternHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "probe-brittle-substring") {
    return `replace negated string/includes or repo/includes-normalized? with undelimited trailing digits in ${violation.subject} (${violation.detail}) by boundary-delimited string/matches? (e.g. \\\\b) or a closing delimiter`;
  }
  if (violation.kind === "probe-unquoted-binding-needle") {
    return `wrap the bare Lion binding needle in ["quote", ...] in ${violation.subject} (${violation.detail}) so it evaluates as a string literal rather than a bound function or special form`;
  }
  if (violation.kind === "probe-hardcoded-catalog-count") {
    return `derive the gallery app count dynamically from specs/site-runtime/site-catalog.lion.json in ${violation.subject} (${violation.detail}) instead of hardcoding a positive count substring`;
  }
  return undefined;
};

export const probeBrittlePatternsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectProbeBrittlePatternAtoms(repoRoot)), "formatHint": formatProbeBrittlePatternHint, "name": "probe-brittle-patterns" };
