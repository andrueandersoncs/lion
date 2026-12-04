// Generated from specs/history/probe-hints.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Canonical Lion probe builtin cheatsheet, dialect alias suggestions, and actionable failure diagnostics for history plan probes.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { Probe } from "./probes.ts";

/** Canonical probe builtins printed by `history new-note` and on unbound-name probe errors. */
export const PROBE_BUILTIN_CHEATSHEET = "Probe builtins: [\"begin\", [\"define\", name, val], body] (no \"let\"), [\"cond\", [test, then], [\"else\", fallback]] (no \"if\"), object/get (no \"record/get\"), repo/exports, repo/read, repo/read-closure, repo/json, repo/files, repo/includes-normalized?, [\"repo/includes-tokens?\", text, [\"quote\", [\"tok1\", \"tok2\"]]], string/includes, string/indexOf, string/split, array/at, array/includes?, array/length, number/greaterThan, number/lessThan, value/equals?, variadic [\"and\", ...] / [\"or\", ...] (boolean/and & boolean/or are binary), boolean/not";

/** Common Scheme/kebab-case/dialect probe operator mistakes mapped to canonical Lion stdlib names. */
export const PROBE_ALIAS_SUGGESTIONS: Readonly<Record<string, string>> = { "<": "number/lessThan", "<=": "number/lessThanOrEqualTo", ">": "number/greaterThan", ">=": "number/greaterThanOrEqualTo", "array/contains": "array/includes?", "array/get": "array/at", "if": "cond", "let": "begin + define", "number/<": "number/lessThan", "number/<=": "number/lessThanOrEqualTo", "number/>": "number/greaterThan", "number/>=": "number/greaterThanOrEqualTo", "number/greater-than": "number/greaterThan", "number/less-than": "number/lessThan", "object/has": "object/has?", "record/get": "object/get", "record/has?": "object/has?", "record/keys": "object/keys", "repo/list": "repo/files", "string/contains": "string/includes", "string/ends-with": "string/endsWith", "string/index-of": "string/indexOf", "string/starts-with": "string/startsWith", "value/equals": "value/equals?" };

const isRecordValue = (value: unknown): value is Record<string, unknown> =>
  ((typeof value) === "object") && (value !== null) && !(Array.isArray(value));

const containsProbeFormHead = (expr: unknown, head: string): boolean => {
  if (Array.isArray(expr)) {
    return (expr[0] === head) || expr.some(((item) => containsProbeFormHead(item, head)));
  }
  if (isRecordValue(expr)) {
    return (Object.values(expr)).some(((item) => containsProbeFormHead(item, head)));
  }
  return false;
};

const firstAliasInValues = (values: readonly unknown[]): readonly [mistake: string, replacement: string] | undefined => {
  for (const value of values) {
    {
      const nested = findProbeAliasMistake(value);
      if (nested !== undefined) {
        return nested;
      }
    }
  }
  return undefined;
};

export const findProbeAliasMistake = (expr: unknown): readonly [mistake: string, replacement: string] | undefined => {
  if (Array.isArray(expr)) {
    {
      const head = expr[0];
      if ((expr.length === 0) || (head === "quote")) {
        return undefined;
      }
      const replacement = ((typeof head) === "string") && Object.hasOwn(PROBE_ALIAS_SUGGESTIONS, head) ? PROBE_ALIAS_SUGGESTIONS[head] : undefined;
      return replacement === undefined ? firstAliasInValues(expr.slice(1)) : ([(head as string), replacement] as readonly [string, string]);
    }
  }
  return isRecordValue(expr) ? firstAliasInValues(Object.values(expr)) : undefined;
};

/** Formats an actionable diagnostic hint for a pending plan probe (binary boolean arity, quoted token lists, Scheme/dialect aliases, builtin cheatsheet, or literal string/includes). */
export const probeFailureHint = (probe: Probe, actual: string, observedLine: string | undefined = undefined): string | undefined => {
  if ((actual === "error") && (observedLine !== undefined) && (observedLine.length > 0)) {
    {
      if (observedLine.includes("\"boolean/and\" takes 2 arguments") || observedLine.includes("\"boolean/or\" takes 2 arguments")) {
        return `${observedLine} — boolean/and and boolean/or are binary; use variadic special form ["and", ...] or ["or", ...]`;
      }
      if (observedLine.includes("\"repo/includes-tokens?\" takes a list of strings")) {
        return `${observedLine} — pass a quoted string list as arg 2, e.g. ["repo/includes-tokens?", text, ["quote", ["export", "const", "name"]]]`;
      }
      if (observedLine.includes("takes a string as argument")) {
        return `${observedLine} — wrap string literals that match a stdlib/repo binding (such as object/get or repo/read) in ["quote", "..."]`;
      }
      const alias = findProbeAliasMistake(probe.program);
      if (alias !== undefined) {
        return `${observedLine} — did you mean "${alias[1]}" instead of "${alias[0]}"?`;
      }
      if (observedLine.includes("is not a call") || observedLine.includes("Nothing is bound to")) {
        return `${observedLine} — ${PROBE_BUILTIN_CHEATSHEET}`;
      }
      return observedLine;
    }
  }
  if (containsProbeFormHead(probe.program, "repo/read") && containsProbeFormHead(probe.program, "string/matches?")) {
    return "prefer [\"string/includes\", text, literal] for literal substring checks on files (string/matches? uses regex syntax)";
  }
  return undefined;
};
