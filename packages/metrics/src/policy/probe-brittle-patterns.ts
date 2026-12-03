// Generated from specs/metrics/policy-probe-brittle-patterns.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension banning negated string/includes and repo/includes-normalized? checks with undelimited trailing numeric literals in history/research/probes/*.json (which false-positive on longer numbers like runs: 30).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface BrittleProbeFinding {
  readonly at: string;
  readonly needle: string;
  readonly op: string;
}

export interface ProbeBrittlePatternRecord {
  readonly detail: string;
  readonly probeRef: string;
}

const UNDELIMITED_TRAILING_NUMBER_RE: RegExp = /(?:[:=(,[\s]|=>)\d+(?:_\d+)*$/;

const SUBSTRING_OPS: ReadonlySet<string> = new Set(["string/includes", "repo/includes-normalized?"]);

const NEGATION_OPS: ReadonlySet<string> = new Set(["not", "boolean/not"]);

const EQUALITY_OPS: ReadonlySet<string> = new Set(["=", "boolean/equal?", "value/equals?", "value/equal?"]);

/** Returns true iff a substring needle ends with a bare numeric literal after a separator (e.g. "runs: 3", "= 10") with no closing boundary. */
export const isUndelimitedTrailingNumber = (needle: string): boolean =>
  UNDELIMITED_TRAILING_NUMBER_RE.test(needle);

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

/** Scans history/research/probes/*.json for negated undelimited numeric substring checks. */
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
          const findings = findBrittleProbePatterns(rec.program);
          if (findings.length === 0) {
            continue;
          }
          const ref = `${rel}#${probeNameOf(rec, i)}`;
          for (const hit of findings) {
            {
              records.push({ "detail": `${hit.at}: ${hit.op} ${JSON.stringify(hit.needle)}`, "probeRef": ref });
            }
          }
        }
      }
    }
  }
  return records;
};

export const collectProbeBrittlePatternAtoms = (repoRoot: string): readonly unknown[] =>
  (collectProbeBrittlePatterns(repoRoot)).map(((rec) => ["probe_brittle_pattern", ["quote", rec.probeRef], ["quote", rec.detail]]));

export const formatProbeBrittlePatternHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "probe-brittle-substring" ? `replace negated string/includes or repo/includes-normalized? with undelimited trailing digits in ${violation.subject} (${violation.detail}) by boundary-delimited string/matches? (e.g. \\\\b) or a closing delimiter` : undefined;

export const probeBrittlePatternsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectProbeBrittlePatternAtoms(repoRoot)), "formatHint": formatProbeBrittlePatternHint, "name": "probe-brittle-patterns" };
